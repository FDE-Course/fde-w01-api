import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ChatController } from './chat.controller';
import { ChatService } from './chat.service';

/**
 * Chat feature module. Imports AuthModule to use its exported guards.
 * LLM_PROVIDER needs no import — LlmModule is @Global().
 */
@Module({
  imports: [AuthModule],
  controllers: [ChatController],
  providers: [ChatService],
})
export class ChatModule {}
