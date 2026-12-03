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

export class OllamaAdapter implements BaseLlmAdapter {
  async listModels(provider: ProviderConfig): Promise<DiscoveredModel[]> {
    const base = provider.base_url.replace(/\/+$/, '');
    const res = await fetch(`${base}/api/tags`);
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`Ollama model fetch failed (${res.status}): ${txt}`);
    }
    const data = (await res.json()) as { models?: Array<{ name: string }> };
    const list = Array.isArray(data.models) ? data.models : [];
    return list.map((m) => ({
      name: m.name,
      ...inferModelCapabilities(m.name),
      description: null,
    }));
  }

  async *streamChat(request: ChatRequest, signal: AbortSignal): AsyncIterable<LlmStreamEvent> {
    const base = request.provider.base_url.replace(/\/+$/, '');
    const messages: Array<Record<string, unknown>> = [];
    if (request.systemPrompt) {
      messages.push({ role: 'system', content: request.systemPrompt });
    }
    for (const msg of request.messages) {
      if (msg.role === 'assistant' && msg.tool_calls && msg.tool_calls.length > 0) {
        messages.push({
          role: 'assistant',
          content: msg.content || '',
          tool_calls: msg.tool_calls.map((tc) => ({
            function: { name: tc.name, arguments: tc.arguments },
          })),
        });
      } else if (msg.role === 'tool') {
        messages.push({ role: 'tool', tool_name: msg.name || undefined, content: msg.content ?? '' });
      } else {
        messages.push({ role: msg.role, content: msg.content ?? '' });
      }
    }

    const options: Record<string, unknown> = {
      temperature: request.params.temperature,
      num_ctx: request.model.context_size,
    };
    if (request.params.max_tokens !== null) options.num_predict = request.params.max_tokens;
    if (request.params.top_p !== null) options.top_p = request.params.top_p;
    if (request.params.top_k !== null) options.top_k = request.params.top_k;
    if (request.params.min_p !== null) options.min_p = request.params.min_p;
    if (request.params.repeat_penalty !== null) options.repeat_penalty = request.params.repeat_penalty;
    if (request.params.presence_penalty !== null) options.presence_penalty = request.params.presence_penalty;

    const body: Record<string, unknown> = {
      model: request.model.name,
      messages,
      stream: true,
      options,
    };

    if (request.params.output_type === 'json') {
      if (request.params.output_schema) {
        try {
          body.format = JSON.parse(request.params.output_schema);
        } catch {
          body.format = 'json';
        }
      } else {
        body.format = 'json';
      }
    }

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

    const res = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });

    if (!res.ok || !res.body) {
      const txt = await res.text();
      throw new Error(`Ollama API error (${res.status}): ${txt}`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const collectedTools: ToolCallPayload[] = [];

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        let parsed: Record<string, any>;
        try {
          parsed = JSON.parse(trimmed);
        } catch {
          continue;
        }
        if (parsed.message?.thinking) {
          yield { type: 'reasoning_delta', delta: parsed.message.thinking };
        }
        if (parsed.message?.content) {
          yield { type: 'content_delta', delta: parsed.message.content };
        }
        if (Array.isArray(parsed.message?.tool_calls)) {
          for (const tc of parsed.message.tool_calls) {
            let parsedArgs: Record<string, unknown> = {};
            const rawArgs = tc.function?.arguments;
            if (typeof rawArgs === 'string') {
              try {
                parsedArgs = JSON.parse(rawArgs) as Record<string, unknown>;
              } catch {
                parsedArgs = { _raw: rawArgs };
              }
            } else if (rawArgs && typeof rawArgs === 'object') {
              parsedArgs = rawArgs as Record<string, unknown>;
            }
            collectedTools.push({
              id: `ollama_call_${crypto.randomUUID().slice(0, 8)}`,
              name: tc.function?.name || '',
              arguments: parsedArgs,
            });
          }
        }
        if (parsed.done) {
          yield {
            type: 'usage',
            promptTokens: Number(parsed.prompt_eval_count || 0),
            completionTokens: Number(parsed.eval_count || 0),
          };
        }
      }
    }

    if (collectedTools.length > 0) {
      yield { type: 'tool_calls', toolCalls: collectedTools };
    }
    yield { type: 'done' };
  }

  async embed(provider: ProviderConfig, model: { name: string }, texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return [];
    const base = provider.base_url.replace(/\/+$/, '');
    const res = await fetch(`${base}/api/embed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: model.name, input: texts }),
    });
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`Ollama embed error (${res.status}): ${txt}`);
    }
    const data = (await res.json()) as { embeddings?: number[][] };
    return data.embeddings || [];
  }
}
