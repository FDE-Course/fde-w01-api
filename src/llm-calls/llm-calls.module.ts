import { Global, Module } from '@nestjs/common';
import { LlmCallLog } from './llm-call-log';

/** @Global: every feature that calls an LLM (chat, conversations, extract) logs through it. */
@Global()
@Module({ providers: [LlmCallLog], exports: [LlmCallLog] })
export class LlmCallsModule {}
