import { Global, Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env, LlmProviderName } from '../config/env.schema';
import { AnthropicProvider } from './anthropic.provider';
import { FallbackLlmProvider } from './fallback-llm';
import { LlmCache } from './llm-cache';
import {
  LLM_ADAPTER,
  LLM_FALLBACK,
  LLM_PROVIDER,
  type LlmProvider,
} from './llm-provider.interface';
import { MockProvider } from './mock.provider';
import { OpenAiCompatibleProvider } from './openai-compatible.provider';
import { ResilientLlmProvider } from './resilient-llm';

type Config = ConfigService<Env, true>;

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

export interface ProviderSettings {
  name: LlmProviderName;
  model: string;
  apiKey: string;
  timeoutMs: number;
  baseURL?: string;
  mockFailMode?: Env['MOCK_FAIL_MODE'];
}

/** The factory function. Plain function = trivially unit-testable. Builds primary AND fallback. */
export function createLlmProvider(settings: ProviderSettings): LlmProvider {
  const { name, model, apiKey, timeoutMs } = settings;
  switch (name) {
    case 'mock':
      return new MockProvider(undefined, settings.mockFailMode);
    case 'anthropic':
      return new AnthropicProvider({ model, apiKey, timeoutMs });
    case 'openai':
    case 'groq':
    case 'gemini':
    case 'openrouter': {
      const baseURL = settings.baseURL ?? PROVIDER_BASE_URLS[name];
      return new OpenAiCompatibleProvider({ name, model, apiKey, baseURL, timeoutMs });
    }
  }
}

const resilient = (adapter: LlmProvider, config: Config) =>
  new ResilientLlmProvider(adapter, {
    timeoutMs: config.get('LLM_TIMEOUT_MS', { infer: true }),
    maxRetries: config.get('LLM_MAX_RETRIES', { infer: true }),
    retryBaseMs: config.get('LLM_RETRY_BASE_MS', { infer: true }),
  });

/**
 * DI TEACHING MOMENT — FACTORY PROVIDERS, chained.
 * `provide`    = the token consumers ask for.
 * `useFactory` = code Nest runs ONCE at startup to build the value.
 * `inject`     = what Nest passes into the factory.
 *
 *   LLM_ADAPTER  = the raw adapter picked from env (Adapter + Factory)
 *   LLM_FALLBACK = a second, resilient provider from LLM_FALLBACK_*, or null
 *   LLM_PROVIDER = LLM_ADAPTER wrapped by ResilientLlmProvider (Decorator),
 *                  and by FallbackLlmProvider when there is a fallback
 *
 * Switch provider by editing .env — zero code changes in ChatService.
 * @Global() so any module can inject LLM_PROVIDER without importing LlmModule.
 */
@Global()
@Module({
  providers: [
    {
      provide: LLM_ADAPTER,
      useFactory: (config: Config): LlmProvider => {
        // env.schema.ts guarantees model + key exist whenever the provider isn't 'mock'.
        const provider = createLlmProvider({
          name: config.get('LLM_PROVIDER', { infer: true }),
          model: config.get('LLM_MODEL', { infer: true }) ?? '',
          apiKey: config.get('LLM_API_KEY', { infer: true }) ?? '',
          baseURL: config.get('LLM_BASE_URL', { infer: true }),
          timeoutMs: config.get('LLM_TIMEOUT_MS', { infer: true }),
          mockFailMode: config.get('MOCK_FAIL_MODE', { infer: true }),
        });
        new Logger('LlmModule').log(`Using ${provider.name} (${provider.model})`);
        return provider;
      },
      inject: [ConfigService],
    },
    {
      provide: LLM_FALLBACK,
      useFactory: (config: Config): LlmProvider | null => {
        const name = config.get('LLM_FALLBACK_PROVIDER', { infer: true });
        if (!name) return null;
        const provider = createLlmProvider({
          name,
          model: config.get('LLM_FALLBACK_MODEL', { infer: true }) ?? '',
          apiKey: config.get('LLM_FALLBACK_API_KEY', { infer: true }) ?? '',
          timeoutMs: config.get('LLM_TIMEOUT_MS', { infer: true }),
        });
        new Logger('LlmModule').log(`Fallback: ${provider.name} (${provider.model})`);
        return resilient(provider, config);
      },
      inject: [ConfigService],
    },
    {
      provide: LLM_PROVIDER,
      useFactory: (adapter: LlmProvider, fallback: LlmProvider | null, config: Config) => {
        const primary = resilient(adapter, config);
        return fallback ? new FallbackLlmProvider(primary, fallback) : primary;
      },
      inject: [LLM_ADAPTER, LLM_FALLBACK, ConfigService],
    },
    LlmCache, // response cache (Redis), shared by chat + extract
  ],
  exports: [LLM_PROVIDER, LLM_FALLBACK, LlmCache],
})
export class LlmModule {}
