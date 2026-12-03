import React from 'react';
import { ArrowRight, Plus, Trash2 } from 'lucide-react';
import { btnSecondaryClass, inputClass } from './UiPrimitives.tsx';

export interface DagNode {
  id: string;
  agentId: number;
}

export interface DagEdge {
  from: string;
  to: string;
  condition?: string;
}

export interface DagConfigValue {
  nodes: DagNode[];
  edges: DagEdge[];
}

interface DagEditorProps {
  agents: Array<{ id: number; name: string }>;
  value: DagConfigValue;
  onChange: (next: DagConfigValue) => void;
}

export function DagEditor({ agents, value, onChange }: DagEditorProps) {
  const addNode = () => {
    if (agents.length === 0) return;
    const nextIdx = value.nodes.length + 1;
    onChange({
      ...value,
      nodes: [...value.nodes, { id: `step_${nextIdx}`, agentId: agents[0].id }],
    });
  };

  const removeNode = (idx: number) => {
    const targetId = value.nodes[idx]?.id;
    onChange({
      nodes: value.nodes.filter((_, i) => i !== idx),
      edges: value.edges.filter((e) => e.from !== targetId && e.to !== targetId),
    });
  };

  const addEdge = () => {
    if (value.nodes.length < 2) return;
    onChange({
      ...value,
      edges: [
        ...value.edges,
        { from: value.nodes[0].id, to: value.nodes[1].id, condition: 'default' },
      ],
    });
  };

  const agentName = (id: number) => agents.find((a) => a.id === id)?.name || `Agent #${id}`;

  return (
    <div className="space-y-6 p-5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-base font-semibold">Workflow Nodes</h3>
            <p className="text-xs text-[var(--text-muted)]">Define named execution nodes bound to team agents.</p>
          </div>
          <button type="button" onClick={addNode} className={btnSecondaryClass}>
            <Plus className="w-4 h-4" />
            <span>Add Node</span>
          </button>
        </div>

        {value.nodes.length === 0 ? (
          <p className="text-sm text-[var(--text-muted)] py-3">No nodes yet. Add at least one node to build a custom DAG.</p>
        ) : (
          <div className="space-y-2">
            {value.nodes.map((node, idx) => (
              <div
                key={idx}
                className="grid grid-cols-1 md:grid-cols-[1fr_1fr_auto] gap-3 items-center p-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)]"
              >
                <input
                  type="text"
                  value={node.id}
                  onChange={(e) => {
                    const oldId = node.id;
                    const newId = e.target.value;
                    onChange({
                      nodes: value.nodes.map((n, i) => (i === idx ? { ...n, id: newId } : n)),
                      edges: value.edges.map((ed) => ({
                        ...ed,
                        from: ed.from === oldId ? newId : ed.from,
                        to: ed.to === oldId ? newId : ed.to,
                      })),
                    });
                  }}
                  placeholder="Node ID (e.g., research)"
                  className={`${inputClass} font-mono`}
                />
                <select
                  value={node.agentId}
                  onChange={(e) => {
                    const nextAgent = Number(e.target.value);
                    onChange({
                      ...value,
                      nodes: value.nodes.map((n, i) => (i === idx ? { ...n, agentId: nextAgent } : n)),
                    });
                  }}
                  className={inputClass}
                >
                  {agents.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => removeNode(idx)}
                  className="p-2 text-[var(--text-muted)] hover:text-red-500 cursor-pointer"
                  aria-label="Remove node"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="pt-4 border-t border-[var(--border-hairline)] space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-base font-semibold">Conditional Edges</h3>
            <p className="text-xs text-[var(--text-muted)]">
              Route between nodes when output matches a condition keyword, or use "default".
            </p>
          </div>
          <button
            type="button"
            onClick={addEdge}
            disabled={value.nodes.length < 2}
            className={btnSecondaryClass}
          >
            <Plus className="w-4 h-4" />
            <span>Add Edge</span>
          </button>
        </div>

        {value.edges.length > 0 && (
          <div className="space-y-2">
            {value.edges.map((edge, idx) => (
              <div
                key={idx}
                className="grid grid-cols-1 md:grid-cols-[1fr_auto_1fr_1fr_auto] gap-2 items-center p-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)]"
              >
                <select
                  value={edge.from}
                  onChange={(e) =>
                    onChange({
                      ...value,
                      edges: value.edges.map((ed, i) => (i === idx ? { ...ed, from: e.target.value } : ed)),
                    })
                  }
                  className={`${inputClass} font-mono`}
                >
                  {value.nodes.map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.id} ({agentName(n.agentId)})
                    </option>
                  ))}
                </select>
                <ArrowRight className="w-4 h-4 text-[var(--text-muted)] mx-auto" />
                <select
                  value={edge.to}
                  onChange={(e) =>
                    onChange({
                      ...value,
                      edges: value.edges.map((ed, i) => (i === idx ? { ...ed, to: e.target.value } : ed)),
                    })
                  }
                  className={`${inputClass} font-mono`}
                >
                  {value.nodes.map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.id} ({agentName(n.agentId)})
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={edge.condition ?? 'default'}
                  onChange={(e) =>
                    onChange({
                      ...value,
                      edges: value.edges.map((ed, i) => (i === idx ? { ...ed, condition: e.target.value } : ed)),
                    })
                  }
                  placeholder="Condition or default"
                  className={`${inputClass} font-mono`}
                />
                <button
                  type="button"
                  onClick={() =>
                    onChange({
                      ...value,
                      edges: value.edges.filter((_, i) => i !== idx),
                    })
                  }
                  className="p-2 text-[var(--text-muted)] hover:text-red-500 cursor-pointer"
                  aria-label="Remove edge"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
