import { Global, Module } from '@nestjs/common';
import { PromptRegistry } from './prompt-registry';

/** @Global: any feature may use a prompt from prompts/. */
@Global()
@Module({ providers: [PromptRegistry], exports: [PromptRegistry] })
export class PromptsModule {}
