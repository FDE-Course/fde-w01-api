import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CompletionService } from '../chat/completion.service';
import { buildContext } from '../chat/history';
import type { StreamOutcome } from '../chat/sse-stream';
import { newId } from '../common/ids';
import { LLM_PROVIDER, type ChatMessage, type LlmProvider } from '../llm/llm-provider.interface';
import type { Env } from '../config/env.schema';
import { ConversationsRepository } from './conversations.repository';
import type { ConversationChatDto, ListConversationsDto } from './dto/conversation.dto';

const toConversation = (c: { id: string; title: string | null; created_at: Date }) => ({
  id: c.id,
  title: c.title,
  createdAt: c.created_at,
});

/** Multi-turn chat: the conversation's history lives in Postgres. */
@Injectable()
export class ConversationsService {
  constructor(
    private readonly repo: ConversationsRepository,
    private readonly completion: CompletionService,
    private readonly config: ConfigService<Env, true>,
    @Inject(LLM_PROVIDER) private readonly llm: LlmProvider,
  ) {}

  async create(userId: string, title?: string) {
    return toConversation(await this.repo.create(userId, title));
  }

  async list(userId: string, { cursor, limit }: ListConversationsDto) {
    const rows = await this.repo.listForUser(userId, limit, cursor);
    const hasMore = rows.length > limit;
    const items = rows.slice(0, limit).map(toConversation);
    return { items, nextCursor: hasMore ? items[items.length - 1].id : null };
  }

  async messages(userId: string, conversationId: string) {
    await this.findOwnedOrThrow(userId, conversationId);
    const rows = await this.repo.listMessages(conversationId);
    return {
      items: rows.map((m) => ({
        id: m.id,
        role: m.role,
        content: m.content,
        createdAt: m.created_at,
      })),
    };
  }

  /** One turn: save user msg → load history → call LLM → save assistant msg. */
  async chat(userId: string, conversationId: string, dto: ConversationChatDto) {
    const { userMessageId, messages } = await this.startTurn(userId, conversationId, dto.content);
    const result = await this.completion.complete({
      messages,
      temperature: dto.temperature,
      maxTokens: dto.maxTokens,
      userId,
      conversationId,
    });
    const saved = await this.repo.addMessage(conversationId, 'assistant', result.content);
    const body = {
      messageId: saved.id,
      userMessageId,
      content: result.content,
      usage: result.usage,
      costUsd: result.costUsd,
      latencyMs: result.latencyMs,
    };
    return { body, cached: result.cached };
  }

  /** Shared by chat and stream: persist the user's message and build the LLM context. */
  async startTurn(userId: string, conversationId: string, content: string) {
    await this.findOwnedOrThrow(userId, conversationId);
    const userMessage = await this.repo.addMessage(conversationId, 'user', content);
    const limit = this.config.get('HISTORY_MAX_MESSAGES', { infer: true });
    const history = await this.repo.recentMessages(conversationId, limit, userMessage.id);
    return { userMessageId: userMessage.id, messages: buildContext(history, content) };
  }

  // ── streaming: the controller pipes the tokens; we prepare and persist ──

  streamMeta(conversationId: string, userMessageId: string) {
    const { name: provider, model } = this.llm;
    return { id: `chat_${newId()}`, conversationId, userMessageId, provider, model };
  }

  openStream(messages: ChatMessage[], dto: ConversationChatDto, signal: AbortSignal) {
    const { temperature, maxTokens } = dto;
    return this.llm.stream({
      messages,
      temperature,
      maxTokens,
      signal,
    });
  }

  /**
   * Persist the assistant message ONCE, at the end (not per token: one write
   * instead of hundreds). If the user pressed Stop we keep what they saw,
   * marked `[stopped]`, so the history matches their screen. On an upstream
   * error nothing is saved — the client shows the error and can retry.
   */
  async finishStream(userId: string, conversationId: string, request: unknown, o: StreamOutcome) {
    if (o.status === 'ok') await this.repo.addMessage(conversationId, 'assistant', o.text);
    if (o.status === 'aborted') {
      const partial = `${o.text} [stopped]`.trim();
      await this.repo.addMessage(conversationId, 'assistant', partial);
    }
    await this.completion.recordStream({ request, userId, conversationId }, o);
  }

  /**
   * 404, not 403, for someone else's conversation: a 403 would CONFIRM that
   * the id exists — an information leak (ids become enumerable).
   */
  private async findOwnedOrThrow(userId: string, conversationId: string) {
    const conversation = await this.repo.findOwned(conversationId, userId);
    if (!conversation) {
      throw new NotFoundException({
        error: 'not_found',
        error_description: 'Conversation not found',
      });
    }
    return conversation;
  }
}
