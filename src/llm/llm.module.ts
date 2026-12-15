import { Global, Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env, LlmProviderName } from '../config/env.schema';
import { AnthropicProvider } from './anthropic.provider';
import { LLM_PROVIDER, type LlmProvider } from './llm-provider.interface';
import { MockProvider } from './mock.provider';
import { OpenAiCompatibleProvider } from './openai-compatible.provider';

/**
 * ┌──────────────────────── WHICH DESIGN PATTERN IS THIS? ────────────────────────┐
 * │ BOTH, at two different levels:                                                │
 * │                                                                               │
 * │ 1. ADAPTER (structural) — HOW each vendor fits our app.                       │
 * │    OpenAiCompatibleProvider / AnthropicProvider / MockProvider each wrap a    │
 * │    different API and expose the SAME LlmProvider interface.                   │
 * │                                                                               │
 * │ 2. FACTORY (creational) — WHICH adapter gets built.                           │
 * │    The `useFactory` below reads env and constructs exactly one adapter.       │
 * │                                                                               │
 * │ Bonus: ChatService only knows the interface, and the implementation can be    │
 * │ swapped by config — that's the STRATEGY pattern, delivered by DI.             │
 * └───────────────────────────────────────────────────────────────────────────────┘
 */

// Default base URLs for the OpenAI-compatible vendors. LLM_BASE_URL overrides.
export const PROVIDER_BASE_URLS: Record<'openai' | 'groq' | 'gemini' | 'openrouter', string> = {
  openai: 'https://api.openai.com/v1',
  groq: 'https://api.groq.com/openai/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta/openai/',
  openrouter: 'https://openrouter.ai/api/v1',
};

/** The factory function. Plain function = trivially unit-testable. */
export function createLlmProvider(config: ConfigService<Env, true>): LlmProvider {
  const name: LlmProviderName = config.get('LLM_PROVIDER', { infer: true });
  // env.schema.ts guarantees model + key exist whenever name !== 'mock'.
  const model = config.get('LLM_MODEL', { infer: true }) ?? '';
  const apiKey = config.get('LLM_API_KEY', { infer: true }) ?? '';
  const timeoutMs = config.get('LLM_TIMEOUT_MS', { infer: true });

  switch (name) {
    case 'mock':
      return new MockProvider();
    case 'anthropic':
      return new AnthropicProvider({ model, apiKey, timeoutMs });
    case 'openai':
    case 'groq':
    case 'gemini':
    case 'openrouter': {
      const baseURL = config.get('LLM_BASE_URL', { infer: true }) ?? PROVIDER_BASE_URLS[name];
      return new OpenAiCompatibleProvider({ name, model, apiKey, baseURL, timeoutMs });
    }
  }
}

/**
 * DI TEACHING MOMENT — a FACTORY PROVIDER.
 * `provide`    = the token consumers ask for (LLM_PROVIDER).
 * `useFactory` = code Nest runs ONCE at startup to build the value.
 * `inject`     = what Nest passes into the factory (here: ConfigService).
 * Switch provider by editing .env — zero code changes in ChatService.
 *
 * @Global() so any module can inject LLM_PROVIDER without importing LlmModule.
 */
@Global()
@Module({
  providers: [
    {
      provide: LLM_PROVIDER,
      useFactory: (config: ConfigService<Env, true>): LlmProvider => {
        const provider = createLlmProvider(config);
        new Logger('LlmModule').log(`Using ${provider.name} (${provider.model})`);
        return provider;
      },
      inject: [ConfigService],
    },
  ],
  exports: [LLM_PROVIDER],
})
export class LlmModule {}
