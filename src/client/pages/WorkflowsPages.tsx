import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Background,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Connection,
  type Edge,
  type Node,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Copy,
  Download,
  Edit3,
  GitBranch,
  LayoutGrid,
  MessageSquare,
  Network,
  Plus,
  Redo2,
  Save,
  Trash2,
  Undo2,
  Upload,
} from 'lucide-react';
import { apiRequest, streamWorkflowRun } from '../api.ts';
import { useTheme } from '../context/ThemeContext.tsx';
import { useWorkflowStore } from '../store/workflowStore.ts';
import { WORKFLOW_NODE_TYPES } from '../components/workflow/CustomNodes.tsx';
import { NodePalette, type PaletteDragPayload } from '../components/workflow/NodePalette.tsx';
import { InspectorDrawer } from '../components/workflow/InspectorDrawer.tsx';
import {
  WorkflowTestChatWindow,
  type WorkflowChatMessage,
} from '../components/workflow/WorkflowTestChatWindow.tsx';
import {
  QuickCreateEntityModal,
  ReassignEntryModal,
  type ReassignEntryModalState,
} from '../components/workflow/EdgeGuardModals.tsx';
import { isStructuralEdge, type LayerMode, validateCanvasConnection } from '../workflow/graphRules.ts';
import { autoLayoutGraph } from '../workflow/autoLayout.ts';
import {
  ErrorBanner,
  PageHeader,
  btnDangerClass,
  btnPrimaryClass,
  btnSecondaryClass,
} from '../components/UiPrimitives.tsx';
import { DataTable } from '../components/DataTable.tsx';

class CanvasErrorBoundary extends React.Component<
  { onBack: () => void; children: React.ReactNode },
  { error: string | null }
> {
  constructor(props: { onBack: () => void; children: React.ReactNode }) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(err: Error) {
    return { error: err?.message || 'Canvas rendering error' };
  }

  render() {
    if (this.state.error) {
      return (
        <div className="p-6 rounded-md border border-red-800/60 bg-[var(--bg-surface)] space-y-4">
          <div className="flex items-center gap-2 text-red-400 font-semibold">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>Visual Studio encountered a rendering error: {this.state.error}</span>
          </div>
          <button type="button" onClick={this.props.onBack} className={btnSecondaryClass}>
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Workflows List</span>
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

function createNodeFromPayload(
  payload: PaletteDragPayload,
  position: { x: number; y: number },
  catalog: ReturnType<typeof useWorkflowStore.getState>['catalog'],
): Node {
  const uid = `${payload.nodeType}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  if (payload.nodeType === 'start') {
    return { id: uid, type: 'start', position, data: { label: 'Start Trigger', defaultPrompt: '' } };
  }
  if (payload.nodeType === 'if_else') {
    return {
      id: uid,
      type: 'if_else',
      position,
      data: {
        label: 'If-Else Branch',
        maxIterations: 3,
        cases: [{ id: 'case_1', label: 'Case 1', evaluator: 'keyword', operator: 'contains', pattern: 'APPROVED' }],
      },
    };
  }
  if (payload.nodeType === 'knowledge_retriever') {
    const firstEmb = catalog.models.find((m) => m.type === 'embedder');
    return {
      id: uid,
      type: 'knowledge_retriever',
      position,
      data: {
        label: 'Knowledge Retriever',
        searchMode: 'hybrid',
        topK: 5,
        minScore: 0,
        embedderId: firstEmb?.id ?? null,
        rerankerId: null,
      },
    };
  }
  if (payload.nodeType === 'provider') {
    return {
      id: uid,
      type: 'provider',
      position,
      data: { providerId: payload.entityId, label: payload.label, compatibleWith: payload.extra?.compatibleWith },
    };
  }
  if (payload.nodeType === 'model') {
    return {
      id: uid,
      type: 'model',
      position,
      data: { modelId: payload.entityId, label: payload.label, modelType: payload.extra?.modelType || 'llm' },
    };
  }
  if (payload.nodeType === 'tool') {
    return {
      id: uid,
      type: 'tool',
      position,
      data: { toolId: payload.entityId, label: payload.label },
    };
  }
  if (payload.nodeType === 'memory') {
    return {
      id: uid,
      type: 'memory',
      position,
      data: { agentId: payload.extra?.agentId ?? payload.entityId ?? null, label: payload.label },
    };
  }
  if (payload.nodeType === 'agent') {
    return {
      id: uid,
      type: 'agent',
      position,
      data: { agentId: payload.entityId, label: payload.label, overridesEnabled: false, overrides: {} },
    };
  }
  if (payload.nodeType === 'team') {
    return {
      id: uid,
      type: 'team',
      position,
      data: { teamId: payload.entityId, label: payload.label },
    };
  }
  return { id: uid, type: payload.nodeType, position, data: { label: payload.label } };
}

function buildArchitectureSeedGraph(catalog: ReturnType<typeof useWorkflowStore.getState>['catalog']): {
  nodes: Node[];
  edges: Edge[];
} {
  const nodes: Node[] = [];
  const edges: Edge[] = [];
  const provNodeMap = new Map<number, string>();
  const modelNodeMap = new Map<number, string>();
  const toolNodeMap = new Map<number, string>();
  const agentNodeMap = new Map<number, string>();

  catalog.providers.forEach((p, idx) => {
    const id = `arch_prov_${p.id}`;
    provNodeMap.set(p.id, id);
    nodes.push({
      id,
      type: 'provider',
      position: { x: 60 + idx * 240, y: 40 },
      data: { providerId: p.id, label: p.name, compatibleWith: p.compatible_with },
    });
  });

  catalog.models.forEach((m, idx) => {
    const id = `arch_model_${m.id}`;
    modelNodeMap.set(m.id, id);
    nodes.push({
      id,
      type: 'model',
      position: { x: 60 + idx * 240, y: 180 },
      data: { modelId: m.id, label: m.name, modelType: m.type },
    });
    const pNodeId = provNodeMap.get(m.provider);
    if (pNodeId) {
      edges.push({
        id: `ae_pm_${m.id}`,
        source: pNodeId,
        sourceHandle: 'struct_out',
        target: id,
        targetHandle: 'in_provider',
        data: { edgeKind: 'structural' },
      });
    }
  });

  const nonSysAgents = catalog.agents.filter((a) => !a.is_system).slice(0, 8);
  nonSysAgents.forEach((a, idx) => {
    const id = `arch_agent_${a.id}`;
    agentNodeMap.set(a.id, id);
    nodes.push({
      id,
      type: 'agent',
      position: { x: 60 + idx * 300, y: 360 },
      data: { agentId: a.id, label: a.name, overridesEnabled: false, overrides: {} },
    });
    if (a.model && modelNodeMap.has(a.model)) {
      edges.push({
        id: `ae_ma_${a.id}`,
        source: modelNodeMap.get(a.model)!,
        sourceHandle: 'struct_out',
        target: id,
        targetHandle: 'in_model',
        data: { edgeKind: 'structural' },
      });
    }
    if (a.memory_config) {
      const memId = `arch_mem_${a.id}`;
      nodes.push({
        id: memId,
        type: 'memory',
        position: { x: 60 + idx * 300, y: 570 },
        data: { agentId: a.id, label: a.memory_config.name || `${a.name} Memory` },
      });
      edges.push({
        id: `ae_mema_${a.id}`,
        source: memId,
        sourceHandle: 'struct_out',
        target: id,
        targetHandle: 'in_memory',
        data: { edgeKind: 'structural' },
      });
      if (a.memory_config.embedder_model && modelNodeMap.has(a.memory_config.embedder_model)) {
        edges.push({
          id: `ae_em_${a.id}`,
          source: modelNodeMap.get(a.memory_config.embedder_model)!,
          sourceHandle: 'struct_out',
          target: memId,
          targetHandle: 'in_embedder',
          data: { edgeKind: 'structural' },
        });
      }
      if (a.memory_config.reranker_model && modelNodeMap.has(a.memory_config.reranker_model)) {
        edges.push({
          id: `ae_rm_${a.id}`,
          source: modelNodeMap.get(a.memory_config.reranker_model)!,
          sourceHandle: 'struct_out',
          target: memId,
          targetHandle: 'in_reranker',
          data: { edgeKind: 'structural' },
        });
      }
    }
    for (const tool of a.tools || []) {
      let tid = toolNodeMap.get(tool.id);
      if (!tid) {
        tid = `arch_tool_${tool.id}`;
        toolNodeMap.set(tool.id, tid);
        nodes.push({
          id: tid,
          type: 'tool',
          position: { x: 60 + toolNodeMap.size * 220, y: 730 },
          data: { toolId: tool.id, label: tool.name },
        });
      }
      edges.push({
        id: `ae_ta_${a.id}_${tool.id}`,
        source: tid,
        sourceHandle: 'struct_out',
        target: id,
        targetHandle: 'in_tools',
        data: { edgeKind: 'structural' },
      });
    }
  });

  catalog.teams.slice(0, 6).forEach((t, idx) => {
    const id = `arch_team_${t.id}`;
    nodes.push({
      id,
      type: 'team',
      position: { x: 80 + idx * 320, y: 900 },
      data: { teamId: t.id, label: t.name },
    });
    if (t.entry_agent && agentNodeMap.has(t.entry_agent)) {
      edges.push({
        id: `ae_entry_${t.id}`,
        source: id,
        sourceHandle: 'struct_out_entry',
        target: agentNodeMap.get(t.entry_agent)!,
        targetHandle: 'in_entry_agent',
        data: { edgeKind: 'structural' },
      });
    }
  });

  return { nodes: autoLayoutGraph(nodes, edges), edges };
}

function WorkflowCanvasStudio({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { screenToFlowPosition } = useReactFlow();
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const store = useWorkflowStore();
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [validationResult, setValidationResult] = useState<{
    valid: boolean;
    errors: Array<{ nodeId?: string; message: string }>;
    warnings: Array<{ nodeId?: string; message: string }>;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const [paletteCollapsed, setPaletteCollapsed] = useState(false);
  const [inspectorCollapsed, setInspectorCollapsed] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [chatSessionId, setChatSessionId] = useState<number | null>(null);
  const [chatMessages, setChatMessages] = useState<WorkflowChatMessage[]>([]);
  const [traceSteps, setTraceSteps] = useState<string[]>([]);
  const [activeNodeLabel, setActiveNodeLabel] = useState<string | null>(null);
  const [chatError, setChatError] = useState<string | null>(null);
  const [quickCreateType, setQuickCreateType] = useState<'provider' | 'model' | 'agent' | 'team' | null>(null);
  const [reassignModal, setReassignModal] = useState<ReassignEntryModalState | null>(null);

  const visibleNodes = useMemo(() => {
    if (store.layerMode === 'all') return store.nodes;
    if (store.layerMode === 'execution') {
      return store.nodes.filter((n) => !['provider', 'model', 'tool', 'memory'].includes(n.type || ''));
    }
    return store.nodes.filter((n) => !['start', 'if_else', 'knowledge_retriever'].includes(n.type || ''));
  }, [store.nodes, store.layerMode]);

  const visibleNodeIds = useMemo(() => new Set(visibleNodes.map((n) => n.id)), [visibleNodes]);

  const visibleEdges = useMemo(() => {
    return store.edges
      .filter((e) => visibleNodeIds.has(e.source) && visibleNodeIds.has(e.target))
      .filter((e) => {
        if (store.layerMode === 'all') return true;
        const struct = isStructuralEdge(e);
        return store.layerMode === 'architecture' ? struct : !struct;
      })
      .map((e) => {
        const struct = isStructuralEdge(e);
        const active = Boolean(store.activeEdgeIds[e.id]);
        const isBack = Boolean((e.data as any)?.isLoopBack);
        return {
          ...e,
          animated: active || isBack,
          label: isBack ? `loop ≤ ${(e.data as any)?.maxIterations ?? 3}x` : struct ? undefined : e.sourceHandle && e.sourceHandle !== 'exec_out' ? e.sourceHandle : undefined,
          markerEnd: struct
            ? undefined
            : {
                type: MarkerType.ArrowClosed,
                width: 16,
                height: 16,
              },
          style: {
            strokeDasharray: struct ? '4 4' : isBack ? '6 3' : undefined,
            strokeWidth: active ? 2.5 : struct ? 1.5 : 2,
            stroke: active
              ? '#f59e0b'
              : isBack
                ? '#c084fc'
                : struct
                  ? theme === 'dark'
                    ? '#52525b'
                    : '#a1a1aa'
                  : theme === 'dark'
                    ? '#e5e0d4'
                    : '#18181b',
          },
        };
      });
  }, [store.edges, visibleNodeIds, store.layerMode, store.activeEdgeIds, theme]);

  const syncStructuralBindingOnCreate = useCallback(
    async (conn: Connection) => {
      const src = store.nodes.find((n) => n.id === conn.source);
      const tgt = store.nodes.find((n) => n.id === conn.target);
      if (!src || !tgt) return;

      const th = conn.targetHandle || '';
      try {
        if (th === 'in_provider' && src.data?.providerId && tgt.data?.modelId) {
          await apiRequest('/api/canvas/sync-binding', {
            method: 'POST',
            body: JSON.stringify({
              kind: 'provider_model',
              providerId: Number(src.data.providerId),
              modelId: Number(tgt.data.modelId),
            }),
          });
          await store.loadCatalog();
        } else if (th === 'in_model' && src.data?.modelId && tgt.data?.agentId) {
          await apiRequest('/api/canvas/sync-binding', {
            method: 'POST',
            body: JSON.stringify({
              kind: 'model_agent',
              modelId: Number(src.data.modelId),
              agentId: Number(tgt.data.agentId),
            }),
          });
          await store.loadCatalog();
        } else if (th === 'in_tools' && src.data?.toolId && tgt.data?.agentId) {
          await apiRequest('/api/canvas/sync-binding', {
            method: 'POST',
            body: JSON.stringify({
              kind: 'tool_agent',
              toolId: Number(src.data.toolId),
              agentId: Number(tgt.data.agentId),
            }),
          });
          await store.loadCatalog();
        } else if (th === 'in_memory' && tgt.data?.agentId) {
          const agentId = Number(tgt.data.agentId);
          store.updateNodeData(src.id, { agentId });
          await apiRequest('/api/canvas/sync-binding', {
            method: 'POST',
            body: JSON.stringify({
              kind: 'memory_agent',
              agentId,
              name: String(src.data?.label || 'Semantic Memory Store'),
            }),
          });
          await store.loadCatalog();
        } else if (th === 'in_embedder' && src.data?.modelId) {
          if (tgt.type === 'memory' && tgt.data?.agentId) {
            await apiRequest('/api/canvas/sync-binding', {
              method: 'POST',
              body: JSON.stringify({
                kind: 'embedder_memory',
                embedderId: Number(src.data.modelId),
                agentId: Number(tgt.data.agentId),
              }),
            });
            await store.loadCatalog();
          } else if (tgt.type === 'knowledge_retriever') {
            store.updateNodeData(tgt.id, { embedderId: Number(src.data.modelId) });
          }
        } else if (th === 'in_reranker' && src.data?.modelId) {
          if (tgt.type === 'memory' && tgt.data?.agentId) {
            await apiRequest('/api/canvas/sync-binding', {
              method: 'POST',
              body: JSON.stringify({
                kind: 'reranker_memory',
                rerankerId: Number(src.data.modelId),
                agentId: Number(tgt.data.agentId),
              }),
            });
            await store.loadCatalog();
          } else if (tgt.type === 'knowledge_retriever') {
            store.updateNodeData(tgt.id, { rerankerId: Number(src.data.modelId) });
          }
        } else if (th === 'in_agents' && src.data?.agentId && tgt.data?.teamId) {
          await apiRequest('/api/canvas/sync-binding', {
            method: 'POST',
            body: JSON.stringify({
              kind: 'agent_team',
              agentId: Number(src.data.agentId),
              teamId: Number(tgt.data.teamId),
            }),
          });
          await store.loadCatalog();
        } else if (th === 'in_entry_agent' && src.data?.teamId && tgt.data?.agentId) {
          await apiRequest('/api/canvas/sync-binding', {
            method: 'POST',
            body: JSON.stringify({
              kind: 'entry_agent_team',
              agentId: Number(tgt.data.agentId),
              teamId: Number(src.data.teamId),
            }),
          });
          await store.loadCatalog();
        }
      } catch (err: any) {
        setNotice({ kind: 'err', text: `Sync warning: ${err.message}` });
      }
    },
    [store],
  );

  const handleConnect = useCallback(
    (conn: Connection) => {
      const res = store.onConnect(conn);
      if (!res.ok) {
        setNotice({ kind: 'err', text: res.error || 'Invalid connection' });
        return;
      }
      setNotice(null);
      void syncStructuralBindingOnCreate(conn);
    },
    [store, syncStructuralBindingOnCreate],
  );

  const handleDeleteEdge = useCallback(
    async (edgeId: string) => {
      const edge = store.edges.find((e) => e.id === edgeId);
      if (!edge) return;
      const src = store.nodes.find((n) => n.id === edge.source);
      const tgt = store.nodes.find((n) => n.id === edge.target);

      if (src && tgt && isStructuralEdge(edge)) {
        const th = edge.targetHandle || '';
        try {
          if (th === 'in_model' && tgt.data?.agentId) {
            await apiRequest('/api/canvas/sync-binding', {
              method: 'DELETE',
              body: JSON.stringify({ kind: 'model_agent', modelId: null, agentId: Number(tgt.data.agentId) }),
            });
            await store.loadCatalog();
            setNotice({ kind: 'ok', text: 'Agent LLM unbound (model set to NULL). Agent is marked Unconfigured.' });
          } else if (th === 'in_tools' && src.data?.toolId && tgt.data?.agentId) {
            await apiRequest('/api/canvas/sync-binding', {
              method: 'DELETE',
              body: JSON.stringify({
                kind: 'tool_agent',
                toolId: Number(src.data.toolId),
                agentId: Number(tgt.data.agentId),
              }),
            });
            await store.loadCatalog();
          } else if (th === 'in_memory' && tgt.data?.agentId) {
            await apiRequest('/api/canvas/sync-binding', {
              method: 'DELETE',
              body: JSON.stringify({ kind: 'memory_agent', agentId: Number(tgt.data.agentId) }),
            });
            await store.loadCatalog();
          } else if (th === 'in_embedder' && tgt.type === 'memory' && tgt.data?.agentId) {
            await apiRequest('/api/canvas/sync-binding', {
              method: 'DELETE',
              body: JSON.stringify({ kind: 'embedder_memory', embedderId: null, agentId: Number(tgt.data.agentId) }),
            });
            await store.loadCatalog();
          } else if (th === 'in_reranker' && tgt.type === 'memory' && tgt.data?.agentId) {
            await apiRequest('/api/canvas/sync-binding', {
              method: 'DELETE',
              body: JSON.stringify({ kind: 'reranker_memory', rerankerId: null, agentId: Number(tgt.data.agentId) }),
            });
            await store.loadCatalog();
          } else if (th === 'in_agents' && src.data?.agentId && tgt.data?.teamId) {
            const teamId = Number(tgt.data.teamId);
            const agentId = Number(src.data.agentId);
            const fullTeam = await apiRequest<any>(`/api/teams/${teamId}`);
            if (fullTeam.entry_agent === agentId) {
              const candidates = (fullTeam.agents || [])
                .filter((a: any) => a.id !== agentId)
                .map((a: any) => ({ id: a.id, name: a.name }));
              setReassignModal({
                edgeId,
                teamId,
                teamName: fullTeam.name,
                removingAgentId: agentId,
                removingAgentName: String(src.data?.label || 'Starting Agent'),
                candidates,
              });
              return;
            }
            await apiRequest('/api/canvas/sync-binding', {
              method: 'DELETE',
              body: JSON.stringify({ kind: 'agent_team', agentId, teamId }),
            });
            await store.loadCatalog();
          }
        } catch (err: any) {
          setNotice({ kind: 'err', text: err.message });
          return;
        }
      }
      store.removeEdgeById(edgeId);
    },
    [store],
  );

  const isValidConn = useCallback(
    (conn: Edge | Connection) =>
      validateCanvasConnection(
        {
          source: conn.source,
          target: conn.target,
          sourceHandle: conn.sourceHandle ?? null,
          targetHandle: conn.targetHandle ?? null,
        },
        store.nodes,
        store.edges,
      ).valid,
    [store.nodes, store.edges],
  );

  const onDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      const raw = e.dataTransfer.getData('application/agents-flows-node');
      if (!raw) return;
      try {
        const payload = JSON.parse(raw) as PaletteDragPayload;
        const pos = screenToFlowPosition({ x: e.clientX, y: e.clientY });
        store.addNode(createNodeFromPayload(payload, pos, store.catalog));
      } catch {
        // ignore invalid drag data
      }
    },
    [screenToFlowPosition, store],
  );

  const addNodeAtCenter = useCallback(
    (payload: PaletteDragPayload) => {
      const rect = wrapperRef.current?.getBoundingClientRect();
      const pos = rect
        ? screenToFlowPosition({
            x: rect.left + rect.width * 0.45 + (Math.random() - 0.5) * 80,
            y: rect.top + rect.height * 0.45 + (Math.random() - 0.5) * 80,
          })
        : { x: 240, y: 200 };
      store.addNode(createNodeFromPayload(payload, pos, store.catalog));
    },
    [screenToFlowPosition, store],
  );

  const saveWorkflow = useCallback(
    async (asCopy = false) => {
      setSaving(true);
      setNotice(null);
      try {
        const payload = {
          name: asCopy ? `${store.workflowName} (Copy)` : store.workflowName || 'Untitled Workflow',
          description: store.workflowDescription || null,
          graph_json: JSON.stringify({ nodes: store.nodes, edges: store.edges }),
          is_reusable: store.isReusable,
          is_template: asCopy ? false : store.isTemplate,
        };
        const saved =
          !asCopy && store.workflowId
            ? await apiRequest<any>(`/api/workflows/${store.workflowId}`, {
                method: 'PATCH',
                body: JSON.stringify(payload),
              })
            : await apiRequest<any>('/api/workflows', {
                method: 'POST',
                body: JSON.stringify(payload),
              });
        store.markSaved(saved);
        setNotice({ kind: 'ok', text: `Saved workflow "${saved.name}" (v${saved.version}).` });
        return saved;
      } catch (err: any) {
        setNotice({ kind: 'err', text: err.message });
        return null;
      } finally {
        setSaving(false);
      }
    },
    [store],
  );

  const handleValidate = async () => {
    try {
      const res = await apiRequest<any>('/api/workflows/validate-graph', {
        method: 'POST',
        body: JSON.stringify({ graph: { nodes: store.nodes, edges: store.edges } }),
      });
      setValidationResult(res);
      if (res.valid) {
        setNotice({ kind: 'ok', text: 'Validation passed with no blocking errors.' });
      } else {
        setNotice({ kind: 'err', text: `Validation found ${res.errors.length} error(s).` });
      }
    } catch (err: any) {
      setNotice({ kind: 'err', text: err.message });
    }
  };

  const refreshChatSession = useCallback(async (sid: number) => {
    try {
      const full = await apiRequest<any>(`/api/sessions/${sid}`);
      if (Array.isArray(full?.messages)) {
        setChatMessages(full.messages);
      }
    } catch {
      // keep existing messages if refresh fails
    }
  }, []);

  const handleSendChat = useCallback(
    async (promptText: string) => {
      const promptToRun = promptText.trim();
      if (!promptToRun || store.isRunning) return;

      let wfId = store.workflowId;
      if (!wfId || store.dirty) {
        const saved = await saveWorkflow(false);
        if (!saved) return;
        wfId = saved.id;
      }

      setChatError(null);
      setTraceSteps([]);
      setActiveNodeLabel(null);
      const tempUserId = -Date.now();
      setChatMessages((prev) => [
        ...prev,
        { id: tempUserId, role: 'user', name: 'user', content: promptToRun, status: 'completed' },
      ]);

      store.startRunOverlay(chatSessionId);
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      let boundSid = chatSessionId;

      await streamWorkflowRun(
        wfId!,
        promptToRun,
        {
          onEvent: (event, data) => {
            store.handleSseEvent(event, data);
            if (event === 'session_bound' && data?.sessionId) {
              boundSid = Number(data.sessionId);
              setChatSessionId(boundSid);
            } else if (event === 'node_started') {
              const label = data.label || data.workflowNodeId;
              setActiveNodeLabel(label);
              setTraceSteps((prev) => [...prev, label]);
            } else if (event === 'loop_iteration') {
              setTraceSteps((prev) => [...prev, `Loop ${data.iteration}/${data.maxIterations}`]);
            } else if (event === 'agent_handoff') {
              setActiveNodeLabel(data.toAgent);
              setTraceSteps((prev) => [...prev, data.toAgent]);
            } else if (event === 'tool_call') {
              setTraceSteps((prev) => [...prev, data.toolName]);
            } else if (event === 'reasoning_delta') {
              setActiveNodeLabel(data.agentName);
              setChatMessages((prev) => {
                const exists = prev.find((m) => m.id === data.messageId);
                if (exists) {
                  return prev.map((m) =>
                    m.id === data.messageId ? { ...m, reasoning: (m.reasoning || '') + data.delta } : m,
                  );
                }
                return [
                  ...prev,
                  {
                    id: data.messageId,
                    role: 'assistant',
                    name: data.agentName,
                    content: '',
                    reasoning: data.delta,
                    status: 'streaming',
                  },
                ];
              });
            } else if (event === 'token') {
              setActiveNodeLabel(data.agentName);
              setChatMessages((prev) => {
                const exists = prev.find((m) => m.id === data.messageId);
                if (exists) {
                  return prev.map((m) =>
                    m.id === data.messageId ? { ...m, content: (m.content || '') + data.delta } : m,
                  );
                }
                return [
                  ...prev,
                  {
                    id: data.messageId,
                    role: 'assistant',
                    name: data.agentName,
                    content: data.delta,
                    reasoning: null,
                    status: 'streaming',
                  },
                ];
              });
            } else if (event === 'approval_required') {
              setChatMessages((prev) => {
                const exists = prev.find((m) => m.id === data.messageId);
                const row: WorkflowChatMessage = {
                  id: data.messageId,
                  role: 'tool',
                  name: data.toolName,
                  called_by: data.calledBy,
                  content: JSON.stringify(data.arguments, null, 2),
                  status: 'pending_approval',
                };
                return exists ? prev.map((m) => (m.id === data.messageId ? row : m)) : [...prev, row];
              });
            } else if (event === 'tool_result') {
              setChatMessages((prev) => {
                const exists = prev.find((m) => m.id === data.messageId);
                const row: WorkflowChatMessage = {
                  id: data.messageId,
                  role: 'tool',
                  name: data.toolName,
                  called_by: exists?.called_by || null,
                  content: data.content,
                  approval_note: data.approvalNote,
                  status: data.status,
                };
                return exists ? prev.map((m) => (m.id === data.messageId ? row : m)) : [...prev, row];
              });
            } else if (event === 'error') {
              setChatError(data.message || 'Execution error');
              setNotice({ kind: 'err', text: data.message || 'Workflow execution failed' });
            }
          },
          onError: (err) => {
            setChatError(err.message);
            setNotice({ kind: 'err', text: err.message });
          },
          onClose: () => {
            store.finishRunOverlay();
            setActiveNodeLabel(null);
            if (boundSid) {
              void refreshChatSession(boundSid);
            }
          },
        },
        ctrl.signal,
        chatSessionId ?? undefined,
      );
    },
    [chatSessionId, refreshChatSession, saveWorkflow, store],
  );

  const handleStopChatRun = useCallback(async () => {
    const sid = store.activeSessionId || chatSessionId;
    if (sid) {
      await apiRequest(`/api/sessions/${sid}/stop`, { method: 'POST' });
    }
    abortRef.current?.abort();
    store.finishRunOverlay();
    setActiveNodeLabel(null);
  }, [chatSessionId, store]);

  const handleResetChat = useCallback(() => {
    if (store.isRunning) return;
    setChatSessionId(null);
    setChatMessages([]);
    setTraceSteps([]);
    setActiveNodeLabel(null);
    setChatError(null);
  }, [store.isRunning]);

  const handleExportJson = () => {
    const blob = new Blob(
      [
        JSON.stringify(
          {
            name: store.workflowName,
            description: store.workflowDescription,
            nodes: store.nodes,
            edges: store.edges,
          },
          null,
          2,
        ),
      ],
      { type: 'application/json' },
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(store.workflowName || 'workflow').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (!Array.isArray(parsed.nodes) || !Array.isArray(parsed.edges)) {
        throw new Error('JSON must contain nodes and edges arrays');
      }
      store.loadWorkflow({
        id: null,
        name: parsed.name || 'Imported Workflow',
        description: parsed.description || '',
        is_reusable: 1,
        is_template: 0,
        version: 1,
        graph_json: JSON.stringify({ nodes: parsed.nodes, edges: parsed.edges }),
      });
      setNotice({ kind: 'ok', text: `Imported "${parsed.name || file.name}". Click Save to persist.` });
    } catch (err: any) {
      setNotice({ kind: 'err', text: `Import failed: ${err.message}` });
    } finally {
      e.target.value = '';
    }
  };

  const startNode = store.nodes.find((n) => n.type === 'start');
  const startDefaultPrompt = String((startNode?.data as any)?.defaultPrompt || '').trim();

  return (
    <div className="flex flex-col h-[calc(100vh-32px)] border border-[var(--border-hairline)] rounded-md bg-[var(--bg-surface)] overflow-hidden">
      {/* Studio Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        <div className="flex items-center gap-2.5 min-w-0">
          <button type="button" onClick={onBack} className={btnSecondaryClass}>
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>List</span>
          </button>
          <input
            id="workflow-name-input"
            name="workflowName"
            type="text"
            value={store.workflowName}
            onChange={(e) => store.setMeta({ workflowName: e.target.value })}
            aria-label="Workflow name"
            className="px-2.5 py-1.5 text-sm font-bold rounded bg-[var(--bg-canvas)] border border-[var(--border-hairline)] focus:outline-none w-56"
          />
          <label htmlFor="workflow-reusable-toggle" className="hidden md:flex items-center gap-1.5 text-xs text-[var(--text-muted)] cursor-pointer">
            <input
              id="workflow-reusable-toggle"
              name="workflowReusable"
              type="checkbox"
              checked={store.isReusable}
              onChange={(e) => store.setMeta({ isReusable: e.target.checked })}
            />
            <span>Reusable</span>
          </label>
          <span className="text-xs font-mono text-[var(--text-muted)] tabular-nums">
            v{store.version}
            {store.dirty ? ' · unsaved' : ''}
          </span>
        </div>

        {/* Layer Switcher */}
        <div className="flex items-center gap-1 rounded-md border border-[var(--border-hairline)] p-0.5 bg-[var(--bg-canvas)]">
          {(['all', 'execution', 'architecture'] as LayerMode[]).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => store.setLayerMode(m)}
              className={`px-2.5 py-1 text-xs rounded transition-colors cursor-pointer ${
                store.layerMode === m
                  ? 'bg-[var(--accent-bg)] text-[var(--accent-fg)] font-semibold'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              {m === 'all' ? 'All Layers' : m === 'execution' ? 'Execution Flow' : 'Architecture'}
            </button>
          ))}
        </div>

        {/* Actions */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button type="button" onClick={store.undo} disabled={store.past.length === 0} className={btnSecondaryClass} title="Undo">
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button type="button" onClick={store.redo} disabled={store.future.length === 0} className={btnSecondaryClass} title="Redo">
            <Redo2 className="w-3.5 h-3.5" />
          </button>
          <button type="button" onClick={store.runAutoLayout} className={btnSecondaryClass} title="Auto-layout (dagre)">
            <LayoutGrid className="w-3.5 h-3.5" />
            <span>Auto Layout</span>
          </button>
          <button type="button" onClick={handleValidate} className={btnSecondaryClass}>
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>Validate</span>
          </button>
          <button type="button" onClick={handleExportJson} className={btnSecondaryClass} title="Export JSON">
            <Download className="w-3.5 h-3.5" />
          </button>
          <button type="button" onClick={() => fileInputRef.current?.click()} className={btnSecondaryClass} title="Import JSON">
            <Upload className="w-3.5 h-3.5" />
          </button>
          <input
            id="workflow-import-json"
            name="workflowImportJson"
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            onChange={handleImportJson}
            className="hidden"
          />
          <button type="button" onClick={() => saveWorkflow(true)} disabled={saving} className={btnSecondaryClass}>
            <Copy className="w-3.5 h-3.5" />
            <span>Save Copy</span>
          </button>
          <button type="button" onClick={() => saveWorkflow(false)} disabled={saving} className={btnPrimaryClass}>
            <Save className="w-3.5 h-3.5" />
            <span>{saving ? 'Saving...' : 'Save'}</span>
          </button>
          <button
            type="button"
            onClick={() => setChatOpen((v) => !v)}
            className={`${btnSecondaryClass} ${
              chatOpen ? 'border-[var(--text-primary)] bg-[var(--bg-subtle)]' : ''
            }`}
            title="Open floating test & chat window"
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span>Test Workflow</span>
          </button>
        </div>
      </div>

      {/* Notices & Validation Diagnostics */}
      {(notice || store.runError || (validationResult && !validationResult.valid)) && (
        <div className="px-4 py-2 border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs space-y-1">
          {notice && (
            <div className={notice.kind === 'err' ? 'text-red-400 font-semibold' : 'text-emerald-400 font-semibold'}>
              {notice.text}
            </div>
          )}
          {store.runError && <div className="text-red-400 font-semibold">Run Error: {store.runError}</div>}
          {validationResult?.errors.map((err, i) => (
            <div key={i} className="flex items-center gap-1.5 text-red-400">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span>{err.message}</span>
            </div>
          ))}
        </div>
      )}

      {/* Three-pane Canvas Workspace */}
      <div className="flex-1 flex min-h-0">
        <NodePalette
          collapsed={paletteCollapsed}
          onToggleCollapse={() => setPaletteCollapsed((c) => !c)}
          onQuickCreate={(type) => setQuickCreateType(type as any)}
          onAddNodeFromPalette={addNodeAtCenter}
        />

        <div
          ref={wrapperRef}
          className="flex-1 relative min-w-0 min-h-[460px] h-full"
          style={{ width: '100%', height: '100%' }}
          onDragOver={(e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
          }}
          onDrop={onDrop}
        >
          <ReactFlow
            nodes={visibleNodes}
            edges={visibleEdges}
            nodeTypes={WORKFLOW_NODE_TYPES}
            forceColorMode={theme}
            onNodesChange={store.onNodesChange}
            onEdgesChange={(changes) => {
              const removals = changes.getByType('remove');
              if (removals.length > 0) {
                for (const rem of removals) {
                  void handleDeleteEdge(rem.id);
                }
                return;
              }
              store.onEdgesChange(changes);
            }}
            onConnect={handleConnect}
            isValidConnection={isValidConn}
            onNodeClick={(_, node) => store.selectNode(node.id)}
            onEdgeClick={(_, edge) => store.selectEdge(edge.id)}
            onPaneClick={() => {
              store.selectNode(null);
              store.selectEdge(null);
            }}
            fitView
            deleteKeyCode={['Backspace', 'Delete']}
          >
            <Background gap={20} size={1} />
            <Controls />
            <MiniMap zoomable pannable />
          </ReactFlow>
        </div>

        <InspectorDrawer
          collapsed={inspectorCollapsed}
          onToggleCollapse={() => setInspectorCollapsed((c) => !c)}
          onDeleteEdge={handleDeleteEdge}
        />
      </div>

      <WorkflowTestChatWindow
        open={chatOpen}
        workflowName={store.workflowName}
        defaultPrompt={startDefaultPrompt}
        sessionId={chatSessionId}
        messages={chatMessages}
        traceSteps={traceSteps}
        activeNodeLabel={activeNodeLabel}
        isRunning={store.isRunning}
        error={chatError || store.runError}
        onClose={() => setChatOpen(false)}
        onResetChat={handleResetChat}
        onSendMessage={handleSendChat}
        onStopRun={handleStopChatRun}
        onRefreshSession={refreshChatSession}
      />

      <ReassignEntryModal
        modal={reassignModal}
        onCancel={() => setReassignModal(null)}
        onConfirm={async (newEntryAgentId) => {
          if (!reassignModal) return;
          await apiRequest('/api/canvas/sync-binding', {
            method: 'DELETE',
            body: JSON.stringify({
              kind: 'agent_team',
              agentId: reassignModal.removingAgentId,
              teamId: reassignModal.teamId,
              newEntryAgentId,
            }),
          });
          await store.loadCatalog();
          store.removeEdgeById(reassignModal.edgeId);
          setReassignModal(null);
          setNotice({ kind: 'ok', text: 'Reassigned starting agent and removed membership edge.' });
        }}
      />

      <QuickCreateEntityModal
        entityType={quickCreateType}
        onClose={() => setQuickCreateType(null)}
        onCreated={(nodeType, entity) => {
          addNodeAtCenter({
            nodeType,
            action: 'existing',
            entityId: entity.id,
            label: entity.name,
            extra: { modelType: entity.type, compatibleWith: entity.compatible_with },
          });
        }}
      />
    </div>
  );
}

export function WorkflowsView() {
  const [studioOpen, setStudioOpen] = useState(false);
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [filterKind, setFilterKind] = useState<'all' | 'templates' | 'custom'>('all');

  const loadCatalog = useWorkflowStore((s) => s.loadCatalog);
  const loadWorkflow = useWorkflowStore((s) => s.loadWorkflow);
  const newBlankWorkflow = useWorkflowStore((s) => s.newBlankWorkflow);
  const catalog = useWorkflowStore((s) => s.catalog);

  const loadList = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (search) qs.set('search', search);
      if (filterKind === 'templates') qs.set('is_template', '1');
      if (filterKind === 'custom') qs.set('is_template', '0');
      const [data] = await Promise.all([apiRequest<any[]>(`/api/workflows?${qs.toString()}`), loadCatalog()]);
      setRows(data);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [search, filterKind, loadCatalog]);

  useEffect(() => {
    loadList();
  }, [loadList]);

  const openWorkflowInStudio = async (id: number) => {
    const full = await apiRequest<any>(`/api/workflows/${id}`);
    loadWorkflow(full);
    setStudioOpen(true);
  };

  const openNewBlank = () => {
    newBlankWorkflow();
    setStudioOpen(true);
  };

  const openArchitectureMap = () => {
    const graph = buildArchitectureSeedGraph(catalog);
    loadWorkflow({
      id: null,
      name: 'System Architecture Map',
      description: 'Visual map of providers, models, tools, memories, agents, and teams',
      is_reusable: 1,
      is_template: 0,
      version: 1,
      graph_json: JSON.stringify(graph),
    });
    setStudioOpen(true);
  };

  const handleClone = async (id: number) => {
    await apiRequest(`/api/workflows/${id}/clone`, { method: 'POST', body: JSON.stringify({}) });
    await loadList();
  };

  const handleDelete = async (id: number) => {
    await apiRequest(`/api/workflows/${id}`, { method: 'DELETE' });
    await loadList();
  };

  if (studioOpen) {
    return (
      <CanvasErrorBoundary onBack={() => setStudioOpen(false)}>
        <ReactFlowProvider>
          <WorkflowCanvasStudio
            onBack={() => {
              setStudioOpen(false);
              void loadList();
            }}
          />
        </ReactFlowProvider>
      </CanvasErrorBoundary>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Visual Workflows"
        subtitle="Build reusable multi-team, conditional, and looped AI workflows using Top/Bottom architecture ports and Left/Right execution flows."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={openArchitectureMap} className={btnSecondaryClass}>
              <Network className="w-4 h-4" />
              <span>Architecture Map</span>
            </button>
            <button type="button" onClick={openNewBlank} className={btnPrimaryClass}>
              <Plus className="w-4 h-4" />
              <span>New Workflow</span>
            </button>
          </div>
        }
      />

      <ErrorBanner error={error} />

      <DataTable
        rows={rows}
        loading={loading}
        error={error}
        searchValue={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search workflows..."
        getRowKey={(r) => r.id}
        emptyTitle="No workflows found"
        emptyDescription="Create a reusable visual workflow or build an architecture map from existing entities."
        emptyAction={
          <button type="button" onClick={openNewBlank} className={btnPrimaryClass}>
            Create Workflow
          </button>
        }
        filters={
          <select
            id="workflow-kind-filter"
            name="workflowKindFilter"
            value={filterKind}
            onChange={(e) => setFilterKind(e.target.value as any)}
            className="px-3 py-2 text-sm rounded-md bg-[var(--bg-surface)] border border-[var(--border-hairline)]"
          >
            <option value="all">All Workflows</option>
            <option value="templates">Starter Templates</option>
            <option value="custom">Custom Workflows</option>
          </select>
        }
        columns={[
          {
            key: 'name',
            header: 'Workflow',
            render: (r) => {
              let nodeCount = 0;
              try {
                nodeCount = JSON.parse(r.graph_json || '{}').nodes?.length ?? 0;
              } catch {
                nodeCount = 0;
              }
              return (
                <div>
                  <button
                    type="button"
                    onClick={() => openWorkflowInStudio(r.id)}
                    className="font-semibold hover:underline cursor-pointer text-left inline-flex items-center gap-1.5"
                  >
                    <GitBranch className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                    <span>{r.name}</span>
                  </button>
                  <div className="text-xs text-[var(--text-muted)]">
                    {r.description || 'No description'} · {nodeCount} nodes
                    {r.is_template ? ' · Template' : ''}
                    {r.is_reusable ? ' · Reusable' : ''}
                  </div>
                </div>
              );
            },
          },
          {
            key: 'version',
            header: 'Version',
            render: (r) => <span className="font-mono text-xs tabular-nums">v{r.version || 1}</span>,
          },
          {
            key: 'updated',
            header: 'Updated',
            render: (r) => <span className="font-mono text-xs text-[var(--text-muted)] tabular-nums">{r.updated_at}</span>,
          },
          {
            key: 'actions',
            header: 'Actions',
            align: 'right',
            render: (r) => (
              <div className="flex items-center justify-end gap-2">
                <button type="button" onClick={() => openWorkflowInStudio(r.id)} className={btnPrimaryClass}>
                  <Edit3 className="w-3.5 h-3.5" />
                  <span>Open Studio</span>
                </button>
                <button type="button" onClick={() => handleClone(r.id)} className={btnSecondaryClass} title="Clone">
                  <Copy className="w-3.5 h-3.5" />
                </button>
                <button type="button" onClick={() => handleDelete(r.id)} className={btnDangerClass} title="Delete">
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ),
          },
        ]}
      />
    </div>
  );
}
