import { Module } from '@nestjs/common';

/**
 * Chat feature module — empty at the start of class.
 * We will add: ChatService (talks to the injected LlmProvider) and
 * ChatController (POST /chat and POST /chat/stream).
 */
@Module({})
export class ChatModule {}
