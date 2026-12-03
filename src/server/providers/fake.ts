import crypto from 'node:crypto';
import type {
  BaseLlmAdapter,
  ChatRequest,
  DiscoveredModel,
  LlmStreamEvent,
  ProviderConfig,
  ToolCallPayload,
} from './types.ts';

export interface FakeScriptStep {
  reasoning?: string;
  content?: string;
  toolCalls?: Array<{ id?: string; name: string; arguments: Record<string, unknown> }>;
  promptTokens?: number;
  completionTokens?: number;
  delayMs?: number;
}

export type FakeResponseHandler = (request: ChatRequest) => FakeScriptStep | Promise<FakeScriptStep>;

const scriptedQueue: FakeScriptStep[] = [];
let customHandler: FakeResponseHandler | null = null;

export function enqueueFakeResponses(...steps: FakeScriptStep[]): void {
  scriptedQueue.push(...steps);
}

export function clearFakeResponses(): void {
  scriptedQueue.length = 0;
  customHandler = null;
}

export function setFakeResponseHandler(handler: FakeResponseHandler | null): void {
  customHandler = handler;
}

function buildJsonFromSchema(schemaText: string | null, prompt: string): string {
  if (!schemaText) {
    return JSON.stringify({ response: prompt });
  }
  try {
    const schema = JSON.parse(schemaText) as {
      type?: string;
      properties?: Record<string, { type?: string }>;
    };
    if (schema.type === 'object' && schema.properties) {
      const obj: Record<string, unknown> = {};
      for (const [key, prop] of Object.entries(schema.properties)) {
        if (prop.type === 'number' || prop.type === 'integer') obj[key] = 42;
        else if (prop.type === 'boolean') obj[key] = true;
        else if (prop.type === 'array') obj[key] = ['item'];
        else if (prop.type === 'object') obj[key] = {};
        else obj[key] = `Simulated ${key}`;
      }
      return JSON.stringify(obj);
    }
  } catch {
    // Fallback below
  }
  return JSON.stringify({ ok: true, result: 'Simulated structured output' });
}

function parseSlashToolDirective(text: string): ToolCallPayload | null {
  // Allows manual UI testing with Fake LLM: `/tool:calculate {"expression":"12 * 7"}`
  const match = text.trim().match(/^\/tool:([a-zA-Z0-9_:-]+)(?:\s+([\s\S]+))?$/);
  if (!match) return null;
  const name = match[1];
  let args: Record<string, unknown> = {};
  if (match[2]) {
    try {
      args = JSON.parse(match[2]) as Record<string, unknown>;
    } catch {
      args = { raw: match[2] };
    }
  }
  return {
    id: `fake_call_${crypto.randomUUID().slice(0, 8)}`,
    name,
    arguments: args,
  };
}

export function deterministicHashEmbedding(text: string, dims = 64): number[] {
  const vec = new Float64Array(dims);
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  for (const tok of tokens) {
    // Unigram + bigram projection for deterministic semantic similarity
    const hash = crypto.createHash('sha256').update(tok).digest();
    for (let i = 0; i < 4; i++) {
      const idx = hash.readUInt16BE(i * 2) % dims;
      const sign = hash[8 + i] % 2 === 0 ? 1 : -1;
      vec[idx] += sign * (1 + Math.min(tok.length, 10) * 0.05);
    }
    if (tok.length >= 3) {
      for (let c = 0; c <= tok.length - 3; c++) {
        const tri = tok.slice(c, c + 3);
        const h2 = crypto.createHash('md5').update(tri).digest();
        const idx = h2.readUInt16BE(0) % dims;
        vec[idx] += (h2[2] % 2 === 0 ? 1 : -1) * 0.35;
      }
    }
  }
  let norm = 0;
  for (let i = 0; i < dims; i++) norm += vec[i] * vec[i];
  const denom = Math.sqrt(norm) || 1;
  return Array.from(vec, (v) => Number((v / denom).toFixed(6)));
}

export class FakeLlmAdapter implements BaseLlmAdapter {
  async listModels(_provider: ProviderConfig): Promise<DiscoveredModel[]> {
    return [
      {
        name: 'fake-llm',
        type: 'llm',
        context_size: 128000,
        is_reasoner: true,
        has_vision_capability: false,
        trained_tool_calling: true,
        description: 'Built-in deterministic scriptable Fake LLM for development and tests',
      },
      {
        name: 'fake-llm-fast',
        type: 'llm',
        context_size: 32768,
        is_reasoner: false,
        has_vision_capability: false,
        trained_tool_calling: true,
        description: 'Fast non-reasoning Fake LLM variant',
      },
      {
        name: 'fake-embedder',
        type: 'embedder',
        context_size: 8192,
        is_reasoner: false,
        has_vision_capability: false,
        trained_tool_calling: false,
        dimensions: 64,
        description: 'Built-in deterministic 64-dim vector embedder for offline RAG and tests',
      },
      {
        name: 'fake-reranker',
        type: 'reranker',
        context_size: 8192,
        is_reasoner: false,
        has_vision_capability: false,
        trained_tool_calling: false,
        description: 'Built-in deterministic lexical-overlap reranker for development and tests',
      },
    ];
  }

  async embed(_provider: ProviderConfig, model: { dimensions?: number | null }, texts: string[]): Promise<number[][]> {
    const dims = model.dimensions && model.dimensions > 0 ? model.dimensions : 64;
    return texts.map((t) => deterministicHashEmbedding(t, dims));
  }

  async rerank(
    _provider: ProviderConfig,
    _model: unknown,
    query: string,
    documents: string[],
  ): Promise<Array<{ index: number; score: number }>> {
    const qTerms = new Set(
      query
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((t) => t.length > 1),
    );
    return documents
      .map((doc, index) => {
        const lower = doc.toLowerCase();
        const docTerms = new Set(lower.replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean));
        let overlap = 0;
        for (const qt of qTerms) {
          if (docTerms.has(qt)) overlap += 1;
          else if (lower.includes(qt)) overlap += 0.5;
        }
        const exactPhraseBoost = query.trim().length > 3 && lower.includes(query.trim().toLowerCase()) ? 1.5 : 0;
        const score = qTerms.size > 0 ? Math.min(1, (overlap + exactPhraseBoost) / (qTerms.size + 1)) : 0;
        return { index, score: Number(score.toFixed(4)) };
      })
      .sort((a, b) => b.score - a.score);
  }

  async *streamChat(request: ChatRequest, signal: AbortSignal): AsyncIterable<LlmStreamEvent> {
    let step: FakeScriptStep | undefined;

    if (customHandler) {
      step = await customHandler(request);
    } else if (scriptedQueue.length > 0) {
      step = scriptedQueue.shift();
    }

    if (!step) {
      const lastMsg = request.messages[request.messages.length - 1];
      const userPrompt = lastMsg?.content || '';

      if (lastMsg?.role === 'tool') {
        step = {
          reasoning: request.model.is_reasoner
            ? `Reviewing tool output from ${lastMsg.name || 'tool'} and formulating final answer.`
            : undefined,
          content:
            request.params.output_type === 'json'
              ? buildJsonFromSchema(request.params.output_schema, lastMsg.content || '')
              : `Received tool result from ${lastMsg.name || 'tool'}: ${lastMsg.content ?? '(empty)'}`,
        };
      } else {
        const directive = parseSlashToolDirective(userPrompt);
        if (directive) {
          step = {
            reasoning: request.model.is_reasoner
              ? `Executing requested directive tool ${directive.name}.`
              : undefined,
            toolCalls: [directive],
          };
        } else if (request.params.output_type === 'json') {
          step = {
            reasoning: request.model.is_reasoner ? 'Formatting structured JSON output.' : undefined,
            content: buildJsonFromSchema(request.params.output_schema, userPrompt),
          };
        } else {
          const toolCount = request.tools.length;
          step = {
            reasoning: request.model.is_reasoner
              ? `Analyzing prompt under system instructions (${toolCount} tools available).`
              : undefined,
            content: `[Fake LLM] Processed: "${userPrompt.slice(0, 140)}"${
              toolCount > 0 ? ` (${toolCount} tools ready; tip: send /tool:calculate {"expression":"2+2"} to test tool execution)` : ''
            }`,
          };
        }
      }
    }

    const delay = step.delayMs ?? 0;

    if (step.reasoning && request.model.is_reasoner) {
      const chunks = step.reasoning.match(/.{1,24}/g) || [step.reasoning];
      for (const delta of chunks) {
        if (signal.aborted) return;
        if (delay > 0) await new Promise((r) => setTimeout(r, delay));
        yield { type: 'reasoning_delta', delta };
      }
    }

    if (step.content) {
      const chunks = step.content.match(/.{1,24}/g) || [step.content];
      for (const delta of chunks) {
        if (signal.aborted) return;
        if (delay > 0) await new Promise((r) => setTimeout(r, delay));
        yield { type: 'content_delta', delta };
      }
    }

    if (step.toolCalls && step.toolCalls.length > 0) {
      yield {
        type: 'tool_calls',
        toolCalls: step.toolCalls.map((tc) => ({
          id: tc.id || `fake_call_${crypto.randomUUID().slice(0, 8)}`,
          name: tc.name,
          arguments: tc.arguments,
        })),
      };
    }

    yield {
      type: 'usage',
      promptTokens: step.promptTokens ?? Math.max(10, request.systemPrompt.length / 4 | 0),
      completionTokens: step.completionTokens ?? Math.max(5, (step.content?.length ?? 20) / 4 | 0),
    };
    yield { type: 'done' };
  }
}
