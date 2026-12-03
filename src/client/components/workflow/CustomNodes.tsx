import React, { useMemo } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import {
  AlertTriangle,
  Bot,
  Brain,
  Check,
  Cpu,
  Database,
  GitBranch,
  Layers,
  Play,
  Server,
  Wrench,
  X,
} from 'lucide-react';
import { apiRequest } from '../../api.ts';
import { useWorkflowStore } from '../../store/workflowStore.ts';

function useNodeRuntimeStyle(nodeId: string, selected?: boolean) {
  const isActive = useWorkflowStore((s) => Boolean(s.activeNodeIds[nodeId]));
  const isCompleted = useWorkflowStore((s) => Boolean(s.completedNodeIds[nodeId]));
  const isError = useWorkflowStore((s) => Boolean(s.errorNodeIds[nodeId]));
  const outputPreview = useWorkflowStore((s) => s.nodeOutputs[nodeId]);
  const pendingApprovals = useWorkflowStore((s) => s.pendingApprovals);
  const approvals = useMemo(
    () => pendingApprovals.filter((p) => p.workflowNodeId === nodeId),
    [pendingApprovals, nodeId],
  );
  const activeSessionId = useWorkflowStore((s) => s.activeSessionId);
  const clearPendingApproval = useWorkflowStore((s) => s.clearPendingApproval);

  let borderClass = 'border-[var(--border-hairline)]';
  if (isActive) borderClass = 'border-amber-500 ring-2 ring-amber-500/40';
  else if (isError) borderClass = 'border-red-600 ring-1 ring-red-500/30';
  else if (isCompleted) borderClass = 'border-emerald-600';
  else if (selected) borderClass = 'border-[var(--text-primary)] ring-1 ring-[var(--text-primary)]/40';

  const statusLabel = isActive ? 'Running' : isError ? 'Error' : isCompleted ? 'Done' : null;

  return { borderClass, statusLabel, outputPreview, approvals, activeSessionId, clearPendingApproval };
}

function PortPin({ label, align = 'center' }: { label: string; align?: 'left' | 'right' | 'center' }) {
  return (
    <span
      className={`text-[10px] text-[var(--text-muted)] font-mono whitespace-nowrap ${
        align === 'left' ? 'text-left' : align === 'right' ? 'text-right' : 'text-center'
      }`}
    >
      {label}
    </span>
  );
}

export function StartNode({ id, data, selected }: NodeProps) {
  const rt = useNodeRuntimeStyle(id, selected);
  return (
    <div className={`min-w-[195px] rounded-md bg-[var(--bg-surface)] border ${rt.borderClass} px-3.5 py-2.5 shadow-sm`}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Play className="w-3.5 h-3.5 text-[var(--text-primary)] shrink-0" />
          <span className="text-sm font-semibold">{String(data?.label || 'Start Trigger')}</span>
        </div>
        {rt.statusLabel && <span className="text-[11px] font-mono text-[var(--text-muted)]">{rt.statusLabel}</span>}
      </div>
      <div className="mt-1 text-xs text-[var(--text-muted)] truncate max-w-[175px]">
        {data?.defaultPrompt ? String(data.defaultPrompt) : 'Receives session prompt'}
      </div>
      <div className="mt-2 flex justify-end">
        <PortPin label="Out: User Input →" align="right" />
      </div>
      <Handle
        id="exec_out"
        type="source"
        position={Position.Right}
        title="Out: User Input (connect to Agent, Team, Retriever, or If-Else)"
        className="!w-3 !h-3 !bg-[var(--text-primary)] !border-2 !border-[var(--bg-surface)]"
      />
    </div>
  );
}

export function ProviderNode({ id, data, selected }: NodeProps) {
  const rt = useNodeRuntimeStyle(id, selected);
  const provider = useWorkflowStore((s) => s.catalog.providers.find((p) => p.id === Number(data?.providerId)));
  return (
    <div className={`min-w-[205px] rounded-md bg-[var(--bg-surface)] border ${rt.borderClass} px-3.5 py-2.5`}>
      <div className="flex items-center gap-2">
        <Server className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
        <span className="text-sm font-semibold truncate">{provider?.name || String(data?.label || 'Provider')}</span>
      </div>
      <div className="mt-1 text-xs text-[var(--text-muted)] font-mono truncate">
        {provider?.compatible_with || String(data?.compatibleWith || 'openai')}
      </div>
      <div className="mt-2 flex justify-center">
        <PortPin label="↓ Out: Models" />
      </div>
      <Handle
        id="struct_out"
        type="source"
        position={Position.Bottom}
        title="Out: Models (1:N to LLM, Embedder, or Ranker Model)"
        className="!w-2.5 !h-2.5 !bg-[var(--text-muted)] !border-2 !border-[var(--bg-surface)]"
      />
    </div>
  );
}

export function ModelNode({ id, data, selected }: NodeProps) {
  const rt = useNodeRuntimeStyle(id, selected);
  const model = useWorkflowStore((s) => s.catalog.models.find((m) => m.id === Number(data?.modelId)));
  const modelType = model?.type || String(data?.modelType || 'llm');
  const layerMode = useWorkflowStore((s) => s.layerMode);
  if (layerMode === 'execution') return null;

  return (
    <div className={`min-w-[215px] rounded-md bg-[var(--bg-surface)] border ${rt.borderClass} px-3.5 py-2.5`}>
      <Handle
        id="in_provider"
        type="target"
        position={Position.Top}
        title="In: Provider [1]"
        className="!w-2.5 !h-2.5 !bg-[var(--text-muted)] !border-2 !border-[var(--bg-surface)]"
      />
      <div className="text-[10px] font-mono text-[var(--text-muted)] text-center mb-1">↑ In: Provider [1]</div>
      <div className="flex items-center gap-2">
        <Cpu className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
        <span className="text-sm font-semibold truncate">{model?.name || String(data?.label || 'Model')}</span>
      </div>
      <div className="mt-1 text-xs text-[var(--text-muted)] font-mono tabular-nums">
        {modelType} · {(model?.context_size || 8192).toLocaleString()} ctx
      </div>
      <div className="mt-1.5 text-[10px] font-mono text-[var(--text-muted)] text-center">
        ↓ {modelType === 'llm' ? 'To Agent LLM' : modelType === 'embedder' ? 'To Embedder Port' : 'To Ranker Port'}
      </div>
      <Handle
        id="struct_out"
        type="source"
        position={Position.Bottom}
        title={`Out: ${modelType} model`}
        className="!w-2.5 !h-2.5 !bg-[var(--text-muted)] !border-2 !border-[var(--bg-surface)]"
      />
    </div>
  );
}

export function ToolNode({ id, data, selected }: NodeProps) {
  const rt = useNodeRuntimeStyle(id, selected);
  const tool = useWorkflowStore((s) => s.catalog.tools.find((t) => t.id === Number(data?.toolId)));
  const layerMode = useWorkflowStore((s) => s.layerMode);
  if (layerMode === 'execution') return null;

  return (
    <div className={`min-w-[195px] rounded-md bg-[var(--bg-surface)] border ${rt.borderClass} px-3 py-2`}>
      <div className="flex items-center gap-2">
        <Wrench className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
        <span className="text-sm font-semibold font-mono truncate">{tool?.name || String(data?.label || 'Tool')}</span>
      </div>
      <div className="mt-1 text-xs text-[var(--text-muted)] truncate">
        {tool?.require_approval ? 'Approval required' : 'Auto-execute'} · {tool?.is_enabled === 0 ? 'Disabled' : 'Enabled'}
      </div>
      <div className="mt-1.5 text-[10px] font-mono text-[var(--text-muted)] text-center">↓ Out: Assigned Tool</div>
      <Handle
        id="struct_out"
        type="source"
        position={Position.Bottom}
        title="Out: Assigned Tool (connect to Agent Tools port)"
        className="!w-2.5 !h-2.5 !bg-[var(--text-muted)] !border-2 !border-[var(--bg-surface)]"
      />
    </div>
  );
}

export function MemoryNode({ id, data, selected }: NodeProps) {
  const rt = useNodeRuntimeStyle(id, selected);
  const memCfg = useWorkflowStore((s) => s.catalog.memories.find((m) => m.agent === Number(data?.agentId)));
  const layerMode = useWorkflowStore((s) => s.layerMode);
  if (layerMode === 'execution') return null;

  return (
    <div className={`min-w-[225px] rounded-md bg-[var(--bg-surface)] border ${rt.borderClass} px-3.5 py-2.5`}>
      <Handle
        id="struct_out"
        type="source"
        position={Position.Top}
        title="Out: Agent Memory (connect to Agent In: Memory [1])"
        className="!w-2.5 !h-2.5 !bg-[var(--text-muted)] !border-2 !border-[var(--bg-surface)]"
      />
      <div className="text-[10px] font-mono text-[var(--text-muted)] text-center mb-1">↑ Out: Agent Memory [1:1]</div>
      <div className="flex items-center gap-2">
        <Brain className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
        <span className="text-sm font-semibold truncate">{memCfg?.name || String(data?.label || 'Memory Store')}</span>
      </div>
      <div className="mt-1 text-xs text-[var(--text-muted)] font-mono tabular-nums">
        {memCfg?.mode || 'hybrid'} · top {memCfg?.top_k || 5}
      </div>
      <div className="mt-2 pt-1.5 border-t border-[var(--border-hairline)] flex justify-between text-[10px] font-mono text-[var(--text-muted)]">
        <span>↓ Embedder</span>
        <span>↓ Ranker</span>
      </div>
      <Handle
        id="in_embedder"
        type="target"
        position={Position.Bottom}
        style={{ left: '28%' }}
        title="In: Embedder [1]"
        className="!w-2.5 !h-2.5 !bg-[var(--text-muted)] !border-2 !border-[var(--bg-surface)]"
      />
      <Handle
        id="in_reranker"
        type="target"
        position={Position.Bottom}
        style={{ left: '72%' }}
        title="In: Ranker [0..1]"
        className="!w-2.5 !h-2.5 !bg-[var(--text-muted)] !border-2 !border-[var(--bg-surface)]"
      />
    </div>
  );
}

export function KnowledgeRetrieverNode({ id, data, selected }: NodeProps) {
  const rt = useNodeRuntimeStyle(id, selected);
  const layerMode = useWorkflowStore((s) => s.layerMode);
  const models = useWorkflowStore((s) => s.catalog.models);
  const edges = useWorkflowStore((s) => s.edges);

  const embEdge = edges.find((e) => e.target === id && e.targetHandle === 'in_embedder');
  const rerEdge = edges.find((e) => e.target === id && e.targetHandle === 'in_reranker');
  const embModel = models.find((m) => m.id === Number(data?.embedderId));
  const rerModel = models.find((m) => m.id === Number(data?.rerankerId));

  return (
    <div className={`min-w-[245px] rounded-md bg-[var(--bg-surface)] border ${rt.borderClass} px-3.5 py-2.5`}>
      <Handle
        id="exec_in"
        type="target"
        position={Position.Left}
        title="In: Query Payload"
        className="!w-3 !h-3 !bg-[var(--text-primary)] !border-2 !border-[var(--bg-surface)]"
      />
      <Handle
        id="exec_out"
        type="source"
        position={Position.Right}
        title="Out: Retrieved Context Chunks"
        className="!w-3 !h-3 !bg-[var(--text-primary)] !border-2 !border-[var(--bg-surface)]"
      />

      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Database className="w-3.5 h-3.5 text-[var(--text-primary)] shrink-0" />
          <span className="text-sm font-semibold truncate">{String(data?.label || 'Knowledge Retriever')}</span>
        </div>
        {rt.statusLabel && <span className="text-[11px] font-mono text-[var(--text-muted)]">{rt.statusLabel}</span>}
      </div>
      <div className="mt-1 text-xs text-[var(--text-muted)] font-mono tabular-nums">
        {String(data?.searchMode || 'hybrid')} · top {Number(data?.topK || 5)}
        {embModel ? ` · ${embModel.name}` : embEdge ? ' · Embedder wired' : ''}
        {rerModel ? ` · ${rerModel.name}` : rerEdge ? ' · Ranker wired' : ''}
      </div>

      {layerMode !== 'execution' && (
        <>
          <div className="mt-2 pt-1.5 border-t border-[var(--border-hairline)] flex justify-between text-[10px] font-mono text-[var(--text-muted)]">
            <span>↓ Embedder [1]</span>
            <span>↓ Ranker [0..1]</span>
          </div>
          <Handle
            id="in_embedder"
            type="target"
            position={Position.Bottom}
            style={{ left: '28%' }}
            title="In: Embedder [1]"
            className="!w-2.5 !h-2.5 !bg-[var(--text-muted)] !border-2 !border-[var(--bg-surface)]"
          />
          <Handle
            id="in_reranker"
            type="target"
            position={Position.Bottom}
            style={{ left: '72%' }}
            title="In: Ranker [0..1]"
            className="!w-2.5 !h-2.5 !bg-[var(--text-muted)] !border-2 !border-[var(--bg-surface)]"
          />
        </>
      )}
    </div>
  );
}

export function AgentNode({ id, data, selected }: NodeProps) {
  const rt = useNodeRuntimeStyle(id, selected);
  const layerMode = useWorkflowStore((s) => s.layerMode);
  const agents = useWorkflowStore((s) => s.catalog.agents);
  const models = useWorkflowStore((s) => s.catalog.models);
  const edges = useWorkflowStore((s) => s.edges);
  const nodes = useWorkflowStore((s) => s.nodes);

  const agent = agents.find((a) => a.id === Number(data?.agentId));
  const modelEdge = edges.find((e) => e.target === id && e.targetHandle === 'in_model');
  const wiredModelNode = modelEdge ? nodes.find((n) => n.id === modelEdge.source) : null;
  const overrideModelId = data?.overridesEnabled ? (data?.overrides as Record<string, any> | undefined)?.model_id : null;
  const effectiveModelId = overrideModelId ?? (wiredModelNode?.data as any)?.modelId ?? agent?.model ?? null;
  const modelObj = models.find((m) => m.id === Number(effectiveModelId));
  const isUnconfigured = !effectiveModelId;

  const toolEdgeCount = edges.filter((e) => e.target === id && e.targetHandle === 'in_tools').length;
  const hasMemoryEdge = edges.some((e) => e.target === id && e.targetHandle === 'in_memory');

  return (
    <div
      className={`min-w-[260px] max-w-[300px] rounded-md bg-[var(--bg-surface)] border ${
        isUnconfigured ? 'border-amber-600' : rt.borderClass
      } px-3.5 py-2.5`}
    >
      {/* Execution Flow Ports */}
      <Handle
        id="exec_in"
        type="target"
        position={Position.Left}
        title="In: Execution Payload"
        className="!w-3 !h-3 !bg-[var(--text-primary)] !border-2 !border-[var(--bg-surface)]"
      />
      <Handle
        id="exec_out"
        type="source"
        position={Position.Right}
        title="Out: Agent Response"
        className="!w-3 !h-3 !bg-[var(--text-primary)] !border-2 !border-[var(--bg-surface)]"
      />

      {/* Team structural connection ports on Top */}
      {layerMode !== 'execution' && (
        <>
          <div className="flex justify-between text-[10px] font-mono text-[var(--text-muted)] mb-1">
            <span>↑ In: Entry</span>
            <span>Out: Team ↑</span>
          </div>
          <Handle
            id="in_entry_agent"
            type="target"
            position={Position.Top}
            style={{ left: '25%' }}
            title="In: Team Starting Agent"
            className="!w-2.5 !h-2.5 !bg-[var(--text-muted)] !border-2 !border-[var(--bg-surface)]"
          />
          <Handle
            id="struct_out"
            type="source"
            position={Position.Top}
            style={{ left: '75%' }}
            title="Out: Team Membership (connect to Team In: Agents)"
            className="!w-2.5 !h-2.5 !bg-[var(--text-muted)] !border-2 !border-[var(--bg-surface)]"
          />
        </>
      )}

      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Bot className="w-4 h-4 text-[var(--text-primary)] shrink-0" />
          <span className="text-sm font-semibold truncate">{agent?.name || String(data?.label || 'Agent')}</span>
        </div>
        {rt.statusLabel && <span className="text-[11px] font-mono text-[var(--text-muted)] shrink-0">{rt.statusLabel}</span>}
      </div>

      <div className="mt-1 text-xs text-[var(--text-muted)] truncate">
        {modelObj ? modelObj.name : 'No LLM model'}
        {data?.overridesEnabled ? ' · Overrides active' : ''}
        {toolEdgeCount > 0 ? ` · ${toolEdgeCount} tools` : ''}
        {hasMemoryEdge ? ' · Memory' : ''}
      </div>

      {isUnconfigured && (
        <div className="mt-2 flex items-center gap-1.5 px-2 py-1 rounded border border-amber-600/70 bg-amber-950/20 text-amber-400 text-[11px] font-semibold">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span>Unconfigured: needs LLM model</span>
        </div>
      )}

      {rt.outputPreview && (
        <div className="mt-2 text-[11px] text-[var(--text-muted)] border-t border-[var(--border-hairline)] pt-1.5 line-clamp-2">
          {rt.outputPreview}
        </div>
      )}

      {/* Inline Human-in-the-Loop Approval directly on the paused Agent Node */}
      {rt.approvals.map((ap) => (
        <div key={ap.messageId} className="mt-2 p-2 rounded border border-amber-600/70 bg-[var(--bg-canvas)] space-y-1.5">
          <div className="text-[11px] font-semibold font-mono">Approve {ap.toolName}?</div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={async (e) => {
                e.stopPropagation();
                if (!rt.activeSessionId) return;
                await apiRequest(`/api/sessions/${rt.activeSessionId}/messages/${ap.messageId}/approve`, {
                  method: 'POST',
                  body: JSON.stringify({ approved: true }),
                });
                rt.clearPendingApproval(ap.messageId);
              }}
              className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1 text-[11px] font-semibold rounded bg-[var(--accent-bg)] text-[var(--accent-fg)] cursor-pointer"
            >
              <Check className="w-3 h-3" />
              <span>Approve</span>
            </button>
            <button
              type="button"
              onClick={async (e) => {
                e.stopPropagation();
                if (!rt.activeSessionId) return;
                await apiRequest(`/api/sessions/${rt.activeSessionId}/messages/${ap.messageId}/approve`, {
                  method: 'POST',
                  body: JSON.stringify({ approved: false }),
                });
                rt.clearPendingApproval(ap.messageId);
              }}
              className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1 text-[11px] rounded border border-red-700/60 text-red-400 cursor-pointer"
            >
              <X className="w-3 h-3" />
              <span>Reject</span>
            </button>
          </div>
        </div>
      ))}

      {/* Bottom Structural Sub-Ports */}
      {layerMode !== 'execution' && (
        <>
          <div className="mt-2 pt-1.5 border-t border-[var(--border-hairline)] flex justify-between text-[10px] font-mono text-[var(--text-muted)]">
            <span>↓ LLM [1]</span>
            <span>↓ Tools [*]</span>
            <span>↓ Memory [1]</span>
          </div>
          <Handle
            id="in_model"
            type="target"
            position={Position.Bottom}
            style={{ left: '20%' }}
            title="In: LLM Model [1]"
            className="!w-2.5 !h-2.5 !bg-[var(--text-muted)] !border-2 !border-[var(--bg-surface)]"
          />
          <Handle
            id="in_tools"
            type="target"
            position={Position.Bottom}
            style={{ left: '50%' }}
            title="In: Tools [Many]"
            className="!w-2.5 !h-2.5 !bg-[var(--text-muted)] !border-2 !border-[var(--bg-surface)]"
          />
          <Handle
            id="in_memory"
            type="target"
            position={Position.Bottom}
            style={{ left: '82%' }}
            title="In: Memory Store [1]"
            className="!w-2.5 !h-2.5 !bg-[var(--text-muted)] !border-2 !border-[var(--bg-surface)]"
          />
        </>
      )}
    </div>
  );
}

export function TeamNode({ id, data, selected }: NodeProps) {
  const rt = useNodeRuntimeStyle(id, selected);
  const layerMode = useWorkflowStore((s) => s.layerMode);
  const team = useWorkflowStore((s) => s.catalog.teams.find((t) => t.id === Number(data?.teamId)));

  return (
    <div className={`min-w-[270px] max-w-[310px] rounded-md bg-[var(--bg-surface)] border ${rt.borderClass} px-3.5 py-2.5`}>
      <Handle
        id="exec_in"
        type="target"
        position={Position.Left}
        title="In: Team Input"
        className="!w-3 !h-3 !bg-[var(--text-primary)] !border-2 !border-[var(--bg-surface)]"
      />
      <Handle
        id="exec_out"
        type="source"
        position={Position.Right}
        title="Out: Team Output (according to output_contract)"
        className="!w-3 !h-3 !bg-[var(--text-primary)] !border-2 !border-[var(--bg-surface)]"
      />

      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Layers className="w-4 h-4 text-[var(--text-primary)] shrink-0" />
          <span className="text-sm font-semibold truncate">{team?.name || String(data?.label || 'Agent Team')}</span>
        </div>
        {rt.statusLabel && <span className="text-[11px] font-mono text-[var(--text-muted)] shrink-0">{rt.statusLabel}</span>}
      </div>

      <div className="mt-1 text-xs text-[var(--text-muted)] font-mono tabular-nums">
        {team?.workflow_type || 'orchestrator'} · {team?.output_contract || 'last_message'} · {team?.agent_count ?? 0} agents
      </div>
      {team?.entry_agent_name && (
        <div className="mt-0.5 text-xs text-[var(--text-muted)] truncate">Start: {team.entry_agent_name}</div>
      )}

      {rt.outputPreview && (
        <div className="mt-2 text-[11px] text-[var(--text-muted)] border-t border-[var(--border-hairline)] pt-1.5 line-clamp-2">
          {rt.outputPreview}
        </div>
      )}

      {layerMode !== 'execution' && (
        <>
          <div className="mt-2 pt-1.5 border-t border-[var(--border-hairline)] flex justify-between text-[10px] font-mono text-[var(--text-muted)]">
            <span>↓ In: Agents [*]</span>
            <span>↓ Out: Entry [1]</span>
          </div>
          <Handle
            id="in_agents"
            type="target"
            position={Position.Bottom}
            style={{ left: '28%' }}
            title="In: Agents [Many]"
            className="!w-2.5 !h-2.5 !bg-[var(--text-muted)] !border-2 !border-[var(--bg-surface)]"
          />
          <Handle
            id="struct_out_entry"
            type="source"
            position={Position.Bottom}
            style={{ left: '72%' }}
            title="Out: Starting Agent (connect to Agent Top Entry port)"
            className="!w-2.5 !h-2.5 !bg-[var(--text-muted)] !border-2 !border-[var(--bg-surface)]"
          />
        </>
      )}
    </div>
  );
}

export function IfElseNode({ id, data, selected }: NodeProps) {
  const rt = useNodeRuntimeStyle(id, selected);
  const cases = Array.isArray(data?.cases) ? (data.cases as Array<{ id: string; label?: string; evaluator: string; pattern?: string; value?: unknown }>) : [];
  const totalOut = cases.length + 1;

  return (
    <div
      className={`min-w-[235px] rounded-md bg-[var(--bg-surface)] border ${rt.borderClass} px-3.5 py-2.5`}
      style={{ minHeight: `${Math.max(110, 56 + totalOut * 24)}px` }}
    >
      <Handle
        id="exec_in"
        type="target"
        position={Position.Left}
        title="In: Upstream Payload"
        className="!w-3 !h-3 !bg-[var(--text-primary)] !border-2 !border-[var(--bg-surface)]"
      />

      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <GitBranch className="w-4 h-4 text-[var(--text-primary)] shrink-0" />
          <span className="text-sm font-semibold">{String(data?.label || 'If-Else Branch')}</span>
        </div>
        <span className="text-[11px] font-mono text-[var(--text-muted)] tabular-nums">
          max {Number(data?.maxIterations ?? 3)}x
        </span>
      </div>

      <div className="mt-2 space-y-1.5 pr-4">
        {cases.map((c, idx) => {
          const topPct = Math.round(((idx + 1) / (totalOut + 1)) * 100);
          return (
            <div key={c.id} className="flex items-center justify-between text-xs text-[var(--text-muted)] font-mono">
              <span className="truncate max-w-[175px]">
                {c.label || c.id} ({c.evaluator})
              </span>
              <Handle
                id={c.id}
                type="source"
                position={Position.Right}
                style={{ top: `${topPct}%` }}
                title={`Branch ${c.label || c.id}`}
                className="!w-2.5 !h-2.5 !bg-[var(--text-primary)] !border-2 !border-[var(--bg-surface)]"
              />
            </div>
          );
        })}
        <div className="flex items-center justify-between text-xs text-[var(--text-muted)] font-mono">
          <span>else (fallback)</span>
          <Handle
            id="else"
            type="source"
            position={Position.Right}
            style={{ top: `${Math.round((totalOut / (totalOut + 1)) * 100)}%` }}
            title="Fallback else branch"
            className="!w-2.5 !h-2.5 !bg-[var(--text-muted)] !border-2 !border-[var(--bg-surface)]"
          />
        </div>
      </div>
    </div>
  );
}

export const WORKFLOW_NODE_TYPES = {
  start: StartNode,
  provider: ProviderNode,
  model: ModelNode,
  tool: ToolNode,
  memory: MemoryNode,
  knowledge_retriever: KnowledgeRetrieverNode,
  agent: AgentNode,
  team: TeamNode,
  if_else: IfElseNode,
};
