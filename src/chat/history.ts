import type { ChatMessage } from '../llm/llm-provider.interface';
import { SYSTEM_PROMPT } from './system-prompt';

/**
 * Builds what we send to the LLM for one conversation turn:
 *
 *   [ system prompt, ...last N stored messages (oldest first), new user message ]
 *
 * LLMs are STATELESS — the model remembers nothing between calls. "Memory" is
 * simply us re-sending the history every time (and paying for those tokens).
 *
 * This is the simplest possible context window: a fixed number of messages.
 * Token-budget trimming and summarisation come in Week 2.
 */
export function buildContext(history: ChatMessage[], newUserMessage: string): ChatMessage[] {
  return [
    { role: 'system', content: SYSTEM_PROMPT },
    ...history,
    { role: 'user', content: newUserMessage },
  ];
}
