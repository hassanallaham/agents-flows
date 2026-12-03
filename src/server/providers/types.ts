export type CompatibleWith = 'openai' | 'anthropic' | 'google' | 'ollama' | 'fake';

export interface ProviderConfig {
  id: number;
  name: string;
  base_url: string;
  api_key: string | null;
  compatible_with: CompatibleWith;
}

export interface ModelConfig {
  id: number;
  provider: number;
  type: 'llm' | 'embedder' | 'reranker';
  name: string;
  context_size: number;
  is_reasoner: boolean | number;
  has_vision_capability: boolean | number;
  trained_tool_calling: boolean | number;
  dimensions?: number | null;
  description: string | null;
}

export interface AgentSamplingParams {
  temperature: number;
  max_tokens: number | null;
  top_p: number | null;
  top_k: number | null;
  min_p: number | null;
  repeat_penalty: number | null;
  presence_penalty: number | null;
  output_type: 'text' | 'json';
  output_schema: string | null;
}

export interface ToolCallPayload {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface LlmChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: ToolCallPayload[];
  tool_call_id?: string;
  name?: string;
}

export interface LlmToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ChatRequest {
  provider: ProviderConfig;
  model: ModelConfig;
  systemPrompt: string;
  messages: LlmChatMessage[];
  tools: LlmToolDefinition[];
  params: AgentSamplingParams;
}

export type LlmStreamEvent =
  | { type: 'reasoning_delta'; delta: string }
  | { type: 'content_delta'; delta: string }
  | { type: 'tool_calls'; toolCalls: ToolCallPayload[] }
  | { type: 'usage'; promptTokens: number; completionTokens: number }
  | { type: 'done' };

export interface DiscoveredModel {
  name: string;
  type: 'llm' | 'embedder' | 'reranker';
  context_size: number;
  is_reasoner: boolean;
  has_vision_capability: boolean;
  trained_tool_calling: boolean;
  dimensions?: number | null;
  description: string | null;
}

export interface RerankResult {
  index: number;
  score: number;
}

export interface BaseLlmAdapter {
  listModels(provider: ProviderConfig): Promise<DiscoveredModel[]>;
  streamChat(request: ChatRequest, signal: AbortSignal): AsyncIterable<LlmStreamEvent>;
  embed?(provider: ProviderConfig, model: ModelConfig, texts: string[]): Promise<number[][]>;
  rerank?(provider: ProviderConfig, model: ModelConfig, query: string, documents: string[]): Promise<RerankResult[]>;
}

export function inferModelCapabilities(name: string): Omit<DiscoveredModel, 'name' | 'description'> {
  const lower = name.toLowerCase();
  const isEmbedder = lower.includes('embed') || lower.includes('bge-') || lower.includes('nomic-embed') || lower.includes('e5-');
  const isReranker = lower.includes('rerank') || lower.includes('bge-reranker');
  const type: 'llm' | 'embedder' | 'reranker' = isEmbedder ? 'embedder' : isReranker ? 'reranker' : 'llm';

  const isReasoner =
    lower.includes('reason') ||
    lower.includes('thinking') ||
    lower.includes('r1') ||
    lower.includes('o1') ||
    lower.includes('o3') ||
    lower.includes('o4') ||
    lower.includes('claude-3-7') ||
    lower.includes('claude-4') ||
    lower.includes('gemini-2.5') ||
    lower.includes('gemini-3') ||
    lower.includes('gemini-4') ||
    lower.includes('qwq');

  const hasVision =
    lower.includes('vision') ||
    lower.includes('4o') ||
    lower.includes('gpt-4.1') ||
    lower.includes('gpt-5') ||
    lower.includes('claude-3') ||
    lower.includes('claude-4') ||
    lower.includes('gemini') ||
    lower.includes('llava') ||
    lower.includes('vl');

  let contextSize = 8192;
  if (lower.includes('gemini')) contextSize = 1000000;
  else if (lower.includes('claude')) contextSize = 200000;
  else if (lower.includes('gpt-4o') || lower.includes('gpt-4.1') || lower.includes('o1') || lower.includes('o3')) contextSize = 128000;

  return {
    type,
    context_size: contextSize,
    is_reasoner: type === 'llm' ? isReasoner : false,
    has_vision_capability: type === 'llm' ? hasVision : false,
    trained_tool_calling: type === 'llm',
  };
}
