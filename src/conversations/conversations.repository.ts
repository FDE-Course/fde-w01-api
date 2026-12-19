import { Injectable } from '@nestjs/common';
import { newId } from '../common/ids';
import { PrismaService } from '../db/prisma.service';
import type { ChatMessage, ChatRole } from '../llm/llm-provider.interface';

/** All conversation/message SQL lives here, behind intention-revealing methods. */
@Injectable()
export class ConversationsRepository {
  constructor(private readonly prisma: PrismaService) {}

  create(userId: string, title?: string) {
    return this.prisma.conversations.create({ data: { id: newId(), user_id: userId, title } });
  }

  /**
   * CURSOR pagination, newest first. "Give me 20 conversations with id < cursor."
   * Unlike OFFSET, a cursor stays correct when new rows are inserted while the
   * client pages, and the index (user_id, ...) makes every page equally fast.
   * ULIDs sort by time, so `id desc` == newest first.
   */
  listForUser(userId: string, limit: number, cursor?: string) {
    return this.prisma.conversations.findMany({
      where: { user_id: userId, ...(cursor ? { id: { lt: cursor } } : {}) },
      orderBy: { id: 'desc' },
      take: limit + 1, // fetch ONE extra row to know whether another page exists
    });
  }

  /** Ownership is part of the WHERE clause: another user's id simply isn't found. */
  findOwned(id: string, userId: string) {
    return this.prisma.conversations.findFirst({ where: { id, user_id: userId } });
  }

  listMessages(conversationId: string) {
    return this.prisma.messages.findMany({
      where: { conversation_id: conversationId },
      orderBy: { id: 'asc' },
    });
  }

  /** The last `limit` messages BEFORE `beforeId`, returned oldest first. */
  async recentMessages(conversationId: string, limit: number, beforeId: string) {
    const rows = await this.prisma.messages.findMany({
      where: { conversation_id: conversationId, id: { lt: beforeId } },
      orderBy: { id: 'desc' }, // newest N ...
      take: limit,
    });
    // ... then flip to chronological order for the LLM.
    return rows
      .reverse()
      .map((m): ChatMessage => ({ role: m.role as ChatRole, content: m.content }));
  }

  addMessage(conversationId: string, role: ChatRole, content: string) {
    return this.prisma.messages.create({
      data: { id: newId(), conversation_id: conversationId, role, content },
    });
  }
}
