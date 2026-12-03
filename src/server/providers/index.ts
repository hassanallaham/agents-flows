import { AnthropicAdapter } from './anthropic.ts';
import { FakeLlmAdapter } from './fake.ts';
import { GoogleGeminiAdapter } from './google.ts';
import { OllamaAdapter } from './ollama.ts';
import { OpenAiCompatibleAdapter } from './openai.ts';
import type { BaseLlmAdapter, CompatibleWith } from './types.ts';

const adapters: Record<CompatibleWith, BaseLlmAdapter> = {
  openai: new OpenAiCompatibleAdapter(),
  anthropic: new AnthropicAdapter(),
  google: new GoogleGeminiAdapter(),
  ollama: new OllamaAdapter(),
  fake: new FakeLlmAdapter(),
};

export function getLlmAdapter(compatibleWith: CompatibleWith): BaseLlmAdapter {
  const adapter = adapters[compatibleWith];
  if (!adapter) {
    throw new Error(`Unsupported provider protocol: ${compatibleWith}`);
  }
  return adapter;
}
