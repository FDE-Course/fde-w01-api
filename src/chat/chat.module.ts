import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ChatController } from './chat.controller';
import { ChatService } from './chat.service';
import { CompletionService } from './completion.service';

/**
 * Chat feature module. Imports AuthModule to use its exported guards.
 * LLM_PROVIDER and LlmCallLog need no import — their modules are @Global().
 * Exports CompletionService so ConversationsModule reuses the same LLM path.
 */
@Module({
  imports: [AuthModule],
  controllers: [ChatController],
  providers: [ChatService, CompletionService],
  exports: [CompletionService],
})
export class ChatModule {}
