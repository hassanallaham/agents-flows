import type { Connection, Edge, Node } from '@xyflow/react';

export type LayerMode = 'all' | 'architecture' | 'execution';

export const STRUCTURAL_NODE_TYPES = new Set(['provider', 'model', 'tool', 'memory']);
export const EXECUTION_NODE_TYPES = new Set(['start', 'agent', 'team', 'if_else', 'knowledge_retriever']);

export function isStructuralEdge(edge: Pick<Edge, 'sourceHandle' | 'targetHandle' | 'data'>): boolean {
  if ((edge.data as any)?.edgeKind === 'structural') return true;
  if ((edge.data as any)?.edgeKind === 'execution') return false;
  if (edge.sourceHandle === 'struct_out' || edge.sourceHandle === 'struct_out_entry') return true;
  if (
    edge.targetHandle &&
    ['in_provider', 'in_model', 'in_tools', 'in_memory', 'in_embedder', 'in_reranker', 'in_agents', 'in_entry_agent'].includes(
      edge.targetHandle,
    )
  ) {
    return true;
  }
  return false;
}

export function validateCanvasConnection(
  conn: Pick<Connection, 'source' | 'target' | 'sourceHandle' | 'targetHandle'>,
  nodes: Node[],
  edges: Edge[],
): { valid: boolean; reason?: string; edgeKind?: 'structural' | 'execution' } {
  if (!conn.source || !conn.target) {
    return { valid: false, reason: 'Missing source or target node.' };
  }
  if (conn.source === conn.target) {
    return { valid: false, reason: 'Self-connections are not allowed; use a 2-node loop instead.' };
  }

  const src = nodes.find((n) => n.id === conn.source);
  const tgt = nodes.find((n) => n.id === conn.target);
  if (!src || !tgt) return { valid: false, reason: 'Source or target node not found.' };

  const sh = conn.sourceHandle || '';
  const th = conn.targetHandle || '';

  // Structural Top/Bottom sub-ports
  if (th === 'in_provider') {
    if (src.type !== 'provider' || tgt.type !== 'model') {
      return { valid: false, reason: 'Only a Provider can connect to a Model provider port.' };
    }
    const hasProvider = edges.some((e) => e.target === tgt.id && e.targetHandle === 'in_provider');
    if (hasProvider) {
      return { valid: false, reason: 'Every Model belongs to exactly 1 Provider.' };
    }
    return { valid: true, edgeKind: 'structural' };
  }

  if (th === 'in_model') {
    if (src.type !== 'model' || tgt.type !== 'agent') {
      return { valid: false, reason: 'Only an LLM Model can connect to an Agent model port.' };
    }
    if ((src.data as any)?.modelType !== 'llm') {
      return { valid: false, reason: `Agent requires an LLM model (got ${(src.data as any)?.modelType || 'unknown'}).` };
    }
    const hasModel = edges.some((e) => e.target === tgt.id && e.targetHandle === 'in_model');
    if (hasModel) {
      return { valid: false, reason: 'Each Agent uses 1 LLM Model. Remove the existing edge first.' };
    }
    return { valid: true, edgeKind: 'structural' };
  }

  if (th === 'in_tools') {
    if (src.type !== 'tool' || tgt.type !== 'agent') {
      return { valid: false, reason: 'Only a Tool can connect to an Agent Tools port.' };
    }
    const duplicate = edges.some(
      (e) => e.source === src.id && e.target === tgt.id && e.targetHandle === 'in_tools',
    );
    if (duplicate) {
      return { valid: false, reason: 'This tool is already connected to this Agent.' };
    }
    return { valid: true, edgeKind: 'structural' };
  }

  if (th === 'in_memory') {
    if (src.type !== 'memory' || tgt.type !== 'agent') {
      return { valid: false, reason: 'Only a Memory Store can connect to an Agent Memory port.' };
    }
    const hasMemory = edges.some((e) => e.target === tgt.id && e.targetHandle === 'in_memory');
    if (hasMemory) {
      return { valid: false, reason: 'Each Agent can have at most 1 Memory Store.' };
    }
    return { valid: true, edgeKind: 'structural' };
  }

  if (th === 'in_embedder') {
    if (src.type !== 'model' || (tgt.type !== 'memory' && tgt.type !== 'knowledge_retriever')) {
      return { valid: false, reason: 'Embedder connects only to Memory Store or Knowledge Retriever.' };
    }
    if ((src.data as any)?.modelType !== 'embedder') {
      return { valid: false, reason: 'Only models with type = embedder can attach to Embedder ports.' };
    }
    const hasEmb = edges.some((e) => e.target === tgt.id && e.targetHandle === 'in_embedder');
    if (hasEmb) {
      return { valid: false, reason: 'Only 1 Embedder can be attached to this node.' };
    }
    return { valid: true, edgeKind: 'structural' };
  }

  if (th === 'in_reranker') {
    if (src.type !== 'model' || (tgt.type !== 'memory' && tgt.type !== 'knowledge_retriever')) {
      return { valid: false, reason: 'Ranker connects only to Memory Store or Knowledge Retriever.' };
    }
    if ((src.data as any)?.modelType !== 'reranker') {
      return { valid: false, reason: 'Only models with type = reranker can attach to Ranker ports.' };
    }
    const hasRer = edges.some((e) => e.target === tgt.id && e.targetHandle === 'in_reranker');
    if (hasRer) {
      return { valid: false, reason: 'Only 1 Ranker can be attached to this node.' };
    }
    return { valid: true, edgeKind: 'structural' };
  }

  if (th === 'in_agents') {
    if (src.type !== 'agent' || tgt.type !== 'team') {
      return { valid: false, reason: 'Only an Agent can connect to a Team Members port.' };
    }
    const dup = edges.some((e) => e.source === src.id && e.target === tgt.id && e.targetHandle === 'in_agents');
    if (dup) {
      return { valid: false, reason: 'Agent is already a member of this Team.' };
    }
    return { valid: true, edgeKind: 'structural' };
  }

  if (th === 'in_entry_agent' || sh === 'struct_out_entry') {
    if (src.type !== 'team' || tgt.type !== 'agent') {
      return { valid: false, reason: 'Starting Agent edge must connect from Team to Agent.' };
    }
    const hasEntry = edges.some((e) => e.source === src.id && e.targetHandle === 'in_entry_agent');
    if (hasEntry) {
      return { valid: false, reason: 'Each Team has 1 Starting Agent. Remove the existing Starting Agent edge first.' };
    }
    return { valid: true, edgeKind: 'structural' };
  }

  // Runtime Execution Ports (Left/Right)
  if (sh === 'struct_out') {
    return {
      valid: false,
      reason: 'Structural outputs (Provider, Model, Tool, Memory) must connect to structural sub-ports.',
    };
  }

  if (!EXECUTION_NODE_TYPES.has(src.type || '') || !EXECUTION_NODE_TYPES.has(tgt.type || '')) {
    return { valid: false, reason: 'Execution flow edges only connect Start, Agent, Team, Retriever, or If-Else nodes.' };
  }

  if (tgt.type === 'start') {
    return { valid: false, reason: 'Start Trigger cannot receive incoming execution edges.' };
  }

  return { valid: true, edgeKind: 'execution' };
}

export function detectCycleEdgeIds(nodes: Node[], edges: Edge[]): Set<string> {
  const execEdges = edges.filter((e) => !isStructuralEdge(e));
  const adj = new Map<string, Edge[]>();
  for (const e of execEdges) {
    const arr = adj.get(e.source) || [];
    arr.push(e);
    adj.set(e.source, arr);
  }
  const backEdges = new Set<string>();
  const visiting = new Set<string>();
  const visited = new Set<string>();

  const dfs = (id: string) => {
    visiting.add(id);
    for (const edge of adj.get(id) || []) {
      if (visiting.has(edge.target)) {
        backEdges.add(edge.id);
      } else if (!visited.has(edge.target)) {
        dfs(edge.target);
      }
    }
    visiting.delete(id);
    visited.add(id);
  };

  for (const n of nodes) {
    if (!visited.has(n.id) && EXECUTION_NODE_TYPES.has(n.type || '')) {
      dfs(n.id);
    }
  }
  return backEdges;
}
