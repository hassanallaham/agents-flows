import dagre from '@dagrejs/dagre';
import type { Edge, Node } from '@xyflow/react';
import { isStructuralEdge } from './graphRules.ts';

const NODE_DIMENSIONS: Record<string, { width: number; height: number }> = {
  start: { width: 200, height: 84 },
  agent: { width: 260, height: 126 },
  team: { width: 270, height: 126 },
  if_else: { width: 240, height: 136 },
  knowledge_retriever: { width: 245, height: 112 },
  provider: { width: 210, height: 88 },
  model: { width: 215, height: 92 },
  tool: { width: 200, height: 82 },
  memory: { width: 225, height: 102 },
};

export function autoLayoutGraph(nodes: Node[], edges: Edge[]): Node[] {
  const g = new dagre.graphlib.Graph();
  g.setDefaultEdgeLabel(() => ({}));
  g.setGraph({ rankdir: 'LR', nodesep: 65, ranksep: 115, marginx: 40, marginy: 40 });

  for (const node of nodes) {
    const dim = NODE_DIMENSIONS[node.type || 'agent'] || { width: 240, height: 110 };
    g.setNode(node.id, dim);
  }

  // Feed execution edges left-to-right; structural edges subtly guide placement too
  for (const edge of edges) {
    const structural = isStructuralEdge(edge);
    g.setEdge(edge.source, edge.target, { weight: structural ? 1 : 3 });
  }

  dagre.layout(g);

  return nodes.map((node) => {
    const pos = g.node(node.id);
    const dim = NODE_DIMENSIONS[node.type || 'agent'] || { width: 240, height: 110 };
    if (!pos) return node;
    return {
      ...node,
      position: {
        x: Math.round(pos.x - dim.width / 2),
        y: Math.round(pos.y - dim.height / 2),
      },
    };
  });
}
