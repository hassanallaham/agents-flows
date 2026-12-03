import crypto from 'node:crypto';
import { GoogleGenAI, type FunctionDeclaration } from '@google/genai';
import {
  inferModelCapabilities,
  type BaseLlmAdapter,
  type ChatRequest,
  type DiscoveredModel,
  type LlmStreamEvent,
  type ProviderConfig,
  type ToolCallPayload,
} from './types.ts';

function resolveGeminiApiKey(provider: ProviderConfig): string {
  const key = provider.api_key || process.env.GEMINI_API_KEY || '';
  if (!key) {
    throw new Error('Google Gemini API key is not configured on provider or GEMINI_API_KEY environment variable.');
  }
  return key;
}

function sanitizeGeminiSchema(node: unknown): unknown {
  if (Array.isArray(node)) {
    return node.map(sanitizeGeminiSchema);
  }
  if (node && typeof node === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      if (k === '$schema' || k === 'additionalProperties') continue;
      out[k] = sanitizeGeminiSchema(v);
    }
    return out;
  }
  return node;
}

export class GoogleGeminiAdapter implements BaseLlmAdapter {
  async listModels(provider: ProviderConfig): Promise<DiscoveredModel[]> {
    const apiKey = resolveGeminiApiKey(provider);
    const base = provider.base_url.replace(/\/+$/, '');
    const res = await fetch(`${base}/models?key=${encodeURIComponent(apiKey)}`);
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`Google model fetch failed (${res.status}): ${txt}`);
    }
    const data = (await res.json()) as {
      models?: Array<{ name: string; description?: string; inputTokenLimit?: number }>;
    };
    const list = Array.isArray(data.models) ? data.models : [];
    return list.map((m) => {
      const shortName = m.name.replace(/^models\//, '');
      const inferred = inferModelCapabilities(shortName);
      return {
        name: shortName,
        ...inferred,
        context_size: m.inputTokenLimit || inferred.context_size,
        description: m.description || null,
      };
    });
  }

  async *streamChat(request: ChatRequest, signal: AbortSignal): AsyncIterable<LlmStreamEvent> {
    const apiKey = resolveGeminiApiKey(request.provider);
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: { 'User-Agent': 'aistudio-build' },
      },
    });

    const contents: Array<{ role: string; parts: Array<Record<string, unknown>> }> = [];
    for (const msg of request.messages) {
      if (msg.role === 'user') {
        contents.push({ role: 'user', parts: [{ text: msg.content ?? '' }] });
      } else if (msg.role === 'assistant') {
        const parts: Array<Record<string, unknown>> = [];
        if (msg.content) parts.push({ text: msg.content });
        if (msg.tool_calls) {
          for (const tc of msg.tool_calls) {
            parts.push({ functionCall: { name: tc.name, args: tc.arguments } });
          }
        }
        contents.push({ role: 'model', parts: parts.length ? parts : [{ text: '' }] });
      } else if (msg.role === 'tool') {
        const fnRespPart = {
          functionResponse: {
            name: msg.name || 'tool',
            response: { result: msg.content ?? '' },
          },
        };
        const prev = contents[contents.length - 1];
        if (prev && prev.role === 'user' && prev.parts.some((p) => 'functionResponse' in p)) {
          prev.parts.push(fnRespPart);
        } else {
          contents.push({ role: 'user', parts: [fnRespPart] });
        }
      }
    }

    const config: Record<string, unknown> = {
      abortSignal: signal,
      temperature: request.params.temperature,
    };
    if (request.systemPrompt) {
      config.systemInstruction = request.systemPrompt;
    }
    if (request.params.max_tokens !== null) {
      config.maxOutputTokens = request.params.max_tokens;
    }
    if (request.params.top_p !== null) {
      config.topP = request.params.top_p;
    }
    if (request.params.top_k !== null) {
      config.topK = request.params.top_k;
    }
    if (request.params.output_type === 'json') {
      config.responseMimeType = 'application/json';
      if (request.params.output_schema) {
        try {
          config.responseSchema = sanitizeGeminiSchema(JSON.parse(request.params.output_schema));
        } catch {
          // Leave mimeType as json
        }
      }
    }
    if (request.model.trained_tool_calling && request.tools.length > 0) {
      const decls: FunctionDeclaration[] = request.tools.map((t) => ({
        name: t.name,
        description: t.description,
        parameters: sanitizeGeminiSchema(t.parameters) as unknown as FunctionDeclaration['parameters'],
      }));
      config.tools = [{ functionDeclarations: decls }];
    }

    const stream = await ai.models.generateContentStream({
      model: request.model.name,
      contents,
      config,
    });

    const collectedToolCalls: ToolCallPayload[] = [];
    let promptTokens = 0;
    let completionTokens = 0;

    for await (const chunk of stream) {
      if (signal.aborted) break;

      if (chunk.usageMetadata) {
        promptTokens = chunk.usageMetadata.promptTokenCount ?? promptTokens;
        completionTokens = chunk.usageMetadata.candidatesTokenCount ?? completionTokens;
      }

      const parts = chunk.candidates?.[0]?.content?.parts;
      if (Array.isArray(parts)) {
        for (const part of parts as Array<Record<string, any>>) {
          if (part.thought && typeof part.text === 'string') {
            yield { type: 'reasoning_delta', delta: part.text };
          } else if (typeof part.text === 'string' && part.text.length > 0) {
            yield { type: 'content_delta', delta: part.text };
          }
          if (part.functionCall) {
            collectedToolCalls.push({
              id: `gemini_call_${crypto.randomUUID().slice(0, 8)}`,
              name: part.functionCall.name,
              arguments: (part.functionCall.args || {}) as Record<string, unknown>,
            });
          }
        }
      } else if (chunk.text) {
        yield { type: 'content_delta', delta: chunk.text };
      }
    }

    if (collectedToolCalls.length > 0) {
      yield { type: 'tool_calls', toolCalls: collectedToolCalls };
    }
    if (promptTokens > 0 || completionTokens > 0) {
      yield { type: 'usage', promptTokens, completionTokens };
    }
    yield { type: 'done' };
  }

  async embed(provider: ProviderConfig, model: { name: string }, texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return [];
    const apiKey = resolveGeminiApiKey(provider);
    const ai = new GoogleGenAI({ apiKey });
    const vectors: number[][] = [];
    for (const text of texts) {
      const res = await ai.models.embedContent({
        model: model.name,
        contents: text,
      });
      const vals = res.embeddings?.[0]?.values;
      if (!vals || vals.length === 0) {
        throw new Error(`Gemini embedContent returned empty vector for model "${model.name}"`);
      }
      vectors.push(vals);
    }
    return vectors;
  }
}
