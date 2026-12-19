import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

export const CreateConversationSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
});
export class CreateConversationDto extends createZodDto(CreateConversationSchema) {}

// Query strings are always strings: z.coerce turns "20" into 20.
export const ListConversationsSchema = z.object({
  cursor: z.string().length(26).optional(), // a ULID: "give me items OLDER than this"
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export class ListConversationsDto extends createZodDto(ListConversationsSchema) {}

// One new user turn. Same limits as the Day 2 /chat body.
export const ConversationChatSchema = z.object({
  content: z.string().min(1).max(8000),
  temperature: z.number().min(0).max(2).default(0.7),
  maxTokens: z.number().int().min(1).max(4096).default(512),
});
export class ConversationChatDto extends createZodDto(ConversationChatSchema) {}
