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

export class AnthropicAdapter implements BaseLlmAdapter {
  async listModels(provider: ProviderConfig): Promise<DiscoveredModel[]> {
    const base = provider.base_url.replace(/\/+$/, '');
    const headers: Record<string, string> = {
      'anthropic-version': '2023-06-01',
    };
    if (provider.api_key) {
      headers['x-api-key'] = provider.api_key;
    }

    const res = await fetch(`${base}/models`, { headers });
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`Anthropic model fetch failed (${res.status}): ${txt}`);
    }
    const data = (await res.json()) as { data?: Array<{ id: string; display_name?: string }> };
    const list = Array.isArray(data.data) ? data.data : [];
    return list.map((m) => ({
      name: m.id,
      ...inferModelCapabilities(m.id),
      description: m.display_name || null,
    }));
  }

  async *streamChat(request: ChatRequest, signal: AbortSignal): AsyncIterable<LlmStreamEvent> {
    const base = request.provider.base_url.replace(/\/+$/, '');
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'anthropic-version': '2023-06-01',
    };
    if (request.provider.api_key) {
      headers['x-api-key'] = request.provider.api_key;
    }

    const messages: Array<Record<string, unknown>> = [];
    for (const msg of request.messages) {
      if (msg.role === 'assistant') {
        const blocks: Array<Record<string, unknown>> = [];
        if (msg.content) blocks.push({ type: 'text', text: msg.content });
        if (msg.tool_calls) {
          for (const tc of msg.tool_calls) {
            blocks.push({ type: 'tool_use', id: tc.id, name: tc.name, input: tc.arguments });
          }
        }
        messages.push({ role: 'assistant', content: blocks.length ? blocks : msg.content || '' });
      } else if (msg.role === 'tool') {
        const block = {
          type: 'tool_result',
          tool_use_id: msg.tool_call_id,
          content: msg.content ?? '',
        };
        const prev = messages[messages.length - 1];
        if (prev && prev.role === 'user' && Array.isArray(prev.content)) {
          (prev.content as Array<unknown>).push(block);
        } else {
          messages.push({ role: 'user', content: [block] });
        }
      } else if (msg.role === 'user') {
        messages.push({ role: 'user', content: msg.content ?? '' });
      }
    }

    const body: Record<string, unknown> = {
      model: request.model.name,
      max_tokens: request.params.max_tokens ?? 4096,
      messages,
      stream: true,
      temperature: request.params.temperature,
    };

    if (request.systemPrompt) {
      body.system = request.systemPrompt;
    }
    if (request.params.top_k !== null) {
      body.top_k = request.params.top_k;
    }

    if (request.model.trained_tool_calling && request.tools.length > 0) {
      body.tools = request.tools.map((t) => ({
        name: t.name,
        description: t.description,
        input_schema: t.parameters,
      }));
    }

    const res = await fetch(`${base}/messages`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal,
    });

    if (!res.ok || !res.body) {
      const txt = await res.text();
      throw new Error(`Anthropic API error (${res.status}): ${txt}`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const toolAcc = new Map<number, { id: string; name: string; json: string }>();
    let promptTokens = 0;
    let completionTokens = 0;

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
        let parsed: Record<string, any>;
        try {
          parsed = JSON.parse(payload);
        } catch {
          continue;
        }

        if (parsed.type === 'message_start' && parsed.message?.usage) {
          promptTokens = Number(parsed.message.usage.input_tokens || 0);
        } else if (parsed.type === 'content_block_start') {
          if (parsed.content_block?.type === 'tool_use') {
            toolAcc.set(Number(parsed.index ?? 0), {
              id: parsed.content_block.id || `call_${crypto.randomUUID().slice(0, 8)}`,
              name: parsed.content_block.name || '',
              json: '',
            });
          }
        } else if (parsed.type === 'content_block_delta') {
          const delta = parsed.delta;
          if (delta?.type === 'thinking_delta' && delta.thinking) {
            yield { type: 'reasoning_delta', delta: delta.thinking };
          } else if (delta?.type === 'text_delta' && delta.text) {
            yield { type: 'content_delta', delta: delta.text };
          } else if (delta?.type === 'input_json_delta' && delta.partial_json) {
            const idx = Number(parsed.index ?? 0);
            const cur = toolAcc.get(idx);
            if (cur) cur.json += delta.partial_json;
          }
        } else if (parsed.type === 'message_delta' && parsed.usage) {
          completionTokens = Number(parsed.usage.output_tokens || 0);
        }
      }
    }

    if (toolAcc.size > 0) {
      const toolCalls: ToolCallPayload[] = [...toolAcc.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([, tc]) => {
          let parsedArgs: Record<string, unknown> = {};
          try {
            parsedArgs = tc.json ? JSON.parse(tc.json) : {};
          } catch {
            parsedArgs = { _raw: tc.json };
          }
          return { id: tc.id, name: tc.name, arguments: parsedArgs };
        });
      yield { type: 'tool_calls', toolCalls };
    }

    if (promptTokens > 0 || completionTokens > 0) {
      yield { type: 'usage', promptTokens, completionTokens };
    }
    yield { type: 'done' };
  }
}
