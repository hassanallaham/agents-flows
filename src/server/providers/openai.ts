import crypto from 'node:crypto';
import {
  inferModelCapabilities,
  type BaseLlmAdapter,
  type ChatRequest,
  type DiscoveredModel,
  type LlmStreamEvent,
  type ProviderConfig,
  type ToolCallPayload,
} from './types.ts';

export class OpenAiCompatibleAdapter implements BaseLlmAdapter {
  async listModels(provider: ProviderConfig): Promise<DiscoveredModel[]> {
    const base = provider.base_url.replace(/\/+$/, '');
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (provider.api_key) {
      headers.Authorization = `Bearer ${provider.api_key}`;
    }

    const res = await fetch(`${base}/models`, { headers });
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`Provider ${provider.name} model fetch failed (${res.status}): ${txt}`);
    }
    const data = (await res.json()) as { data?: Array<{ id: string }> };
    const list = Array.isArray(data.data) ? data.data : [];
    return list.map((m) => ({
      name: m.id,
      ...inferModelCapabilities(m.id),
      description: null,
    }));
  }

  async *streamChat(request: ChatRequest, signal: AbortSignal): AsyncIterable<LlmStreamEvent> {
    const base = request.provider.base_url.replace(/\/+$/, '');
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (request.provider.api_key) {
      headers.Authorization = `Bearer ${request.provider.api_key}`;
    }

    const messages: Array<Record<string, unknown>> = [];
    if (request.systemPrompt) {
      messages.push({ role: 'system', content: request.systemPrompt });
    }
    for (const msg of request.messages) {
      if (msg.role === 'assistant' && msg.tool_calls && msg.tool_calls.length > 0) {
        messages.push({
          role: 'assistant',
          content: msg.content || null,
          tool_calls: msg.tool_calls.map((tc) => ({
            id: tc.id,
            type: 'function',
            function: { name: tc.name, arguments: JSON.stringify(tc.arguments) },
          })),
        });
      } else if (msg.role === 'tool') {
        messages.push({
          role: 'tool',
          tool_call_id: msg.tool_call_id,
          content: msg.content ?? '',
        });
      } else {
        messages.push({ role: msg.role, content: msg.content ?? '' });
      }
    }

    const body: Record<string, unknown> = {
      model: request.model.name,
      messages,
      stream: true,
      stream_options: { include_usage: true },
      temperature: request.params.temperature,
    };
    if (request.params.max_tokens !== null) body.max_tokens = request.params.max_tokens;
    if (request.params.top_p !== null) body.top_p = request.params.top_p;
    if (request.params.presence_penalty !== null) body.presence_penalty = request.params.presence_penalty;

    if (request.model.trained_tool_calling && request.tools.length > 0) {
      body.tools = request.tools.map((t) => ({
        type: 'function',
        function: {
          name: t.name,
          description: t.description,
          parameters: t.parameters,
        },
      }));
    }

    if (request.params.output_type === 'json') {
      if (request.params.output_schema) {
        try {
          const parsed = JSON.parse(request.params.output_schema);
          body.response_format = {
            type: 'json_schema',
            json_schema: { name: 'agent_output', schema: parsed, strict: false },
          };
        } catch {
          body.response_format = { type: 'json_object' };
        }
      } else {
        body.response_format = { type: 'json_object' };
      }
    }

    const res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal,
    });

    if (!res.ok || !res.body) {
      const txt = await res.text();
      throw new Error(`OpenAI-compatible error (${res.status}): ${txt}`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const toolAcc = new Map<number, { id: string; name: string; args: string }>();

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (payload === '[DONE]') continue;

        let parsed: Record<string, any>;
        try {
          parsed = JSON.parse(payload);
        } catch {
          continue;
        }

        if (parsed.usage) {
          yield {
            type: 'usage',
            promptTokens: Number(parsed.usage.prompt_tokens || 0),
            completionTokens: Number(parsed.usage.completion_tokens || 0),
          };
        }

        const delta = parsed.choices?.[0]?.delta;
        if (!delta) continue;

        const reasoningChunk = delta.reasoning_content || delta.reasoning;
        if (typeof reasoningChunk === 'string' && reasoningChunk.length > 0) {
          yield { type: 'reasoning_delta', delta: reasoningChunk };
        }

        if (typeof delta.content === 'string' && delta.content.length > 0) {
          yield { type: 'content_delta', delta: delta.content };
        }

        if (Array.isArray(delta.tool_calls)) {
          for (const tc of delta.tool_calls) {
            const idx = Number(tc.index ?? 0);
            const cur = toolAcc.get(idx) ?? {
              id: tc.id || `call_${crypto.randomUUID().slice(0, 8)}`,
              name: '',
              args: '',
            };
            if (tc.id) cur.id = tc.id;
            if (tc.function?.name) cur.name += tc.function.name;
            if (tc.function?.arguments) cur.args += tc.function.arguments;
            toolAcc.set(idx, cur);
          }
        }
      }
    }

    if (toolAcc.size > 0) {
      const toolCalls: ToolCallPayload[] = [...toolAcc.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([, tc]) => {
          let parsedArgs: Record<string, unknown> = {};
          try {
            parsedArgs = tc.args ? JSON.parse(tc.args) : {};
          } catch {
            parsedArgs = { _raw: tc.args };
          }
          return { id: tc.id, name: tc.name, arguments: parsedArgs };
        });
      yield { type: 'tool_calls', toolCalls };
    }

    yield { type: 'done' };
  }

  async embed(provider: ProviderConfig, model: { name: string }, texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return [];
    const base = provider.base_url.replace(/\/+$/, '');
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (provider.api_key) {
      headers.Authorization = `Bearer ${provider.api_key}`;
    }
    const res = await fetch(`${base}/embeddings`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ model: model.name, input: texts }),
    });
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`OpenAI-compatible embeddings error (${res.status}): ${txt}`);
    }
    const data = (await res.json()) as { data?: Array<{ index: number; embedding: number[] }> };
    const items = (data.data || []).sort((a, b) => a.index - b.index);
    return items.map((i) => i.embedding);
  }

  async rerank(
    provider: ProviderConfig,
    model: { name: string },
    query: string,
    documents: string[],
  ): Promise<Array<{ index: number; score: number }>> {
    if (documents.length === 0) return [];
    const base = provider.base_url.replace(/\/+$/, '');
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (provider.api_key) {
      headers.Authorization = `Bearer ${provider.api_key}`;
    }
    const res = await fetch(`${base}/rerank`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ model: model.name, query, documents, top_n: documents.length }),
    });
    if (res.ok) {
      const data = (await res.json()) as { results?: Array<{ index: number; relevance_score?: number; score?: number }> };
      if (Array.isArray(data.results)) {
        return data.results
          .map((r) => ({ index: r.index, score: Number(r.relevance_score ?? r.score ?? 0) }))
          .sort((a, b) => b.score - a.score);
      }
    }
    // Fallback token scoring if endpoint doesn't expose /rerank
    const qTerms = query.toLowerCase().split(/\s+/).filter(Boolean);
    return documents
      .map((doc, index) => {
        const lower = doc.toLowerCase();
        const matches = qTerms.filter((t) => lower.includes(t)).length;
        return { index, score: qTerms.length > 0 ? matches / qTerms.length : 0 };
      })
      .sort((a, b) => b.score - a.score);
  }
}
