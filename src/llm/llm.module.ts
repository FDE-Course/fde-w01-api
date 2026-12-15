import { Global, Module } from '@nestjs/common';
import { LLM_PROVIDER, type LlmProvider } from './llm-provider.interface';
import { MockProvider } from './mock.provider';

/**
 * DI TEACHING MOMENT — a FACTORY provider.
 *
 * `useFactory` lets us run code to decide WHAT to inject. Right now it always
 * returns the mock; in phase `w01d2-providers` it reads LLM_PROVIDER from the
 * env and builds the matching adapter. ChatService never changes.
 *
 * @Global() means any module can inject LLM_PROVIDER without importing LlmModule.
 */
@Global()
@Module({
  providers: [
    {
      provide: LLM_PROVIDER,
      useFactory: (): LlmProvider => new MockProvider(),
    },
  ],
  exports: [LLM_PROVIDER],
})
export class LlmModule {}
