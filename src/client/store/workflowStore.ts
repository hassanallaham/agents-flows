import {
  addEdge,
  type Connection,
  type Edge,
  type EdgeChangeset,
  type Node,
  type NodeChangeset,
} from '@xyflow/react';
import { create } from 'zustand';
import { apiRequest } from '../api.ts';
import { autoLayoutGraph } from '../workflow/autoLayout.ts';
import { detectCycleEdgeIds, type LayerMode, validateCanvasConnection } from '../workflow/graphRules.ts';

export interface CatalogData {
  providers: any[];
  models: any[];
  tools: any[];
  memories: any[];
  agents: any[];
  teams: any[];
  categories: any[];
  tags: any[];
}

export interface PendingNodeApproval {
  messageId: number;
  toolName: string;
  arguments: Record<string, unknown>;
  calledBy: string;
  workflowNodeId: string | null;
}

interface Snapshot {
  nodes: Node[];
  edges: Edge[];
}

interface WorkflowStoreState {
  workflowId: number | null;
  workflowName: string;
  workflowDescription: string;
  isReusable: boolean;
  isTemplate: boolean;
  version: number;
  dirty: boolean;

  nodes: Node[];
  edges: Edge[];
  layerMode: LayerMode;
  selectedNodeId: string | null;
  selectedEdgeId: string | null;

  past: Snapshot[];
  future: Snapshot[];

  catalog: CatalogData;
  catalogLoading: boolean;

  // Live SSE overlay
  isRunning: boolean;
  activeSessionId: number | null;
  activeNodeIds: Record<string, boolean>;
  completedNodeIds: Record<string, boolean>;
  errorNodeIds: Record<string, boolean>;
  activeEdgeIds: Record<string, boolean>;
  loopIterations: Record<string, { iteration: number; maxIterations: number }>;
  nodeOutputs: Record<string, string>;
  pendingApprovals: PendingNodeApproval[];
  runError: string | null;
  lastRunOutput: string | null;

  loadCatalog: () => Promise<void>;
  loadWorkflow: (wf: any) => void;
  newBlankWorkflow: () => void;
  setMeta: (patch: Partial<{ workflowName: string; workflowDescription: string; isReusable: boolean; isTemplate: boolean }>) => void;
  setLayerMode: (mode: LayerMode) => void;
  selectNode: (id: string | null) => void;
  selectEdge: (id: string | null) => void;

  onNodesChange: (changes: NodeChangeset<Node>) => void;
  onEdgesChange: (changes: EdgeChangeset<Edge>) => void;
  onConnect: (connection: Connection) => { ok: boolean; error?: string };

  addNode: (node: Node) => void;
  updateNodeData: (nodeId: string, dataPatch: Record<string, any>) => void;
  updateEdgeData: (edgeId: string, dataPatch: Record<string, any>) => void;
  removeEdgeById: (edgeId: string) => void;
  removeNodeById: (nodeId: string) => void;
  runAutoLayout: () => void;

  undo: () => void;
  redo: () => void;
  markSaved: (saved: any) => void;

  // Live overlay actions
  startRunOverlay: (sessionId?: number | null) => void;
  handleSseEvent: (event: string, data: any) => void;
  finishRunOverlay: () => void;
  clearPendingApproval: (messageId: number) => void;
}

const DEFAULT_START_NODE: Node = {
  id: 'start_1',
  type: 'start',
  position: { x: 80, y: 200 },
  data: { label: 'Start Trigger', defaultPrompt: '' },
};

function enrichEdgesWithCycleFlags(nodes: Node[], edges: Edge[]): Edge[] {
  const cycleIds = detectCycleEdgeIds(nodes, edges);
  return edges.map((e) => {
    const isCycle = cycleIds.has(e.id);
    if (Boolean((e.data as any)?.isLoopBack) === isCycle) return e;
    return { ...e, data: { ...(e.data || {}), isLoopBack: isCycle } };
  });
}

export const useWorkflowStore = create<WorkflowStoreState>((set, get) => ({
  workflowId: null,
  workflowName: 'Untitled Workflow',
  workflowDescription: '',
  isReusable: true,
  isTemplate: false,
  version: 1,
  dirty: false,

  nodes: [DEFAULT_START_NODE],
  edges: [],
  layerMode: 'all',
  selectedNodeId: null,
  selectedEdgeId: null,

  past: [],
  future: [],

  catalog: {
    providers: [],
    models: [],
    tools: [],
    memories: [],
    agents: [],
    teams: [],
    categories: [],
    tags: [],
  },
  catalogLoading: false,

  isRunning: false,
  activeSessionId: null,
  activeNodeIds: {},
  completedNodeIds: {},
  errorNodeIds: {},
  activeEdgeIds: {},
  loopIterations: {},
  nodeOutputs: {},
  pendingApprovals: [],
  runError: null,
  lastRunOutput: null,

  loadCatalog: async () => {
    set({ catalogLoading: true });
    try {
      const [providers, models, tools, memories, agents, teams, categories, tags] = await Promise.all([
        apiRequest<any[]>('/api/providers'),
        apiRequest<any[]>('/api/models'),
        apiRequest<any[]>('/api/tools'),
        apiRequest<any[]>('/api/memories/configs'),
        apiRequest<any[]>('/api/agents'),
        apiRequest<any[]>('/api/teams'),
        apiRequest<any[]>('/api/kb/categories'),
        apiRequest<any[]>('/api/kb/tags'),
      ]);
      set({
        catalog: { providers, models, tools, memories, agents, teams, categories, tags },
        catalogLoading: false,
      });
    } catch {
      set({ catalogLoading: false });
    }
  },

  loadWorkflow: (wf) => {
    let parsed: { nodes?: Node[]; edges?: Edge[] } = { nodes: [DEFAULT_START_NODE], edges: [] };
    try {
      parsed = JSON.parse(wf.graph_json || '{}');
    } catch {
      parsed = { nodes: [DEFAULT_START_NODE], edges: [] };
    }
    const nodes = Array.isArray(parsed.nodes) ? parsed.nodes : [DEFAULT_START_NODE];
    const edges = enrichEdgesWithCycleFlags(nodes, Array.isArray(parsed.edges) ? parsed.edges : []);
    set({
      workflowId: wf.id,
      workflowName: wf.name,
      workflowDescription: wf.description || '',
      isReusable: Boolean(wf.is_reusable),
      isTemplate: Boolean(wf.is_template),
      version: wf.version || 1,
      dirty: false,
      nodes,
      edges,
      selectedNodeId: null,
      selectedEdgeId: null,
      past: [],
      future: [],
      activeNodeIds: {},
      completedNodeIds: {},
      errorNodeIds: {},
      activeEdgeIds: {},
      loopIterations: {},
      nodeOutputs: {},
      pendingApprovals: [],
      runError: null,
      lastRunOutput: null,
    });
  },

  newBlankWorkflow: () => {
    set({
      workflowId: null,
      workflowName: `Workflow ${new Date().toISOString().slice(11, 19)}`,
      workflowDescription: '',
      isReusable: true,
      isTemplate: false,
      version: 1,
      dirty: true,
      nodes: [{ ...DEFAULT_START_NODE }],
      edges: [],
      selectedNodeId: null,
      selectedEdgeId: null,
      past: [],
      future: [],
      activeNodeIds: {},
      completedNodeIds: {},
      errorNodeIds: {},
      activeEdgeIds: {},
      loopIterations: {},
      nodeOutputs: {},
      pendingApprovals: [],
      runError: null,
      lastRunOutput: null,
    });
  },

  setMeta: (patch) => set((s) => ({ ...s, ...patch, dirty: true })),
  setLayerMode: (mode) => set({ layerMode: mode }),
  selectNode: (id) => set({ selectedNodeId: id, selectedEdgeId: null }),
  selectEdge: (id) => set({ selectedEdgeId: id, selectedNodeId: null }),

  onNodesChange: (changes) => {
    if (changes.isEmpty()) return;
    set((s) => {
      const nextNodes = changes.applyTo(s.nodes);
      const arr = changes.toArray();
      const structural = arr.some((c) => c.type === 'remove' || c.type === 'add');
      return {
        nodes: nextNodes,
        dirty: s.dirty || structural || arr.some((c) => c.type === 'position' && c.dragging === false),
      };
    });
  },

  onEdgesChange: (changes) => {
    if (changes.isEmpty()) return;
    set((s) => {
      const nextEdges = enrichEdgesWithCycleFlags(s.nodes, changes.applyTo(s.edges));
      const arr = changes.toArray();
      const nonSelect = arr.some((c) => c.type !== 'select');
      return {
        edges: nextEdges,
        dirty: s.dirty || nonSelect,
      };
    });
  },

  onConnect: (connection) => {
    const s = get();
    const check = validateCanvasConnection(connection, s.nodes, s.edges);
    if (!check.valid) {
      return { ok: false, error: check.reason };
    }
    const newEdge: Edge = {
      ...connection,
      id: `e_${connection.source}_${connection.sourceHandle || 'out'}_${connection.target}_${connection.targetHandle || 'in'}_${Date.now()}`,
      type: 'default',
      data: { edgeKind: check.edgeKind },
    } as Edge;
    const nextEdges = enrichEdgesWithCycleFlags(s.nodes, addEdge(newEdge, s.edges));
    set({
      past: [...s.past.slice(-19), { nodes: s.nodes, edges: s.edges }],
      future: [],
      edges: nextEdges,
      dirty: true,
    });
    return { ok: true };
  },

  addNode: (node) => {
    const s = get();
    set({
      past: [...s.past.slice(-19), { nodes: s.nodes, edges: s.edges }],
      future: [],
      nodes: [...s.nodes, node],
      selectedNodeId: node.id,
      selectedEdgeId: null,
      dirty: true,
    });
  },

  updateNodeData: (nodeId, dataPatch) => {
    set((s) => ({
      nodes: s.nodes.map((n) => (n.id === nodeId ? { ...n, data: { ...(n.data || {}), ...dataPatch } } : n)),
      dirty: true,
    }));
  },

  updateEdgeData: (edgeId, dataPatch) => {
    set((s) => ({
      edges: s.edges.map((e) => (e.id === edgeId ? { ...e, data: { ...(e.data || {}), ...dataPatch } } : e)),
      dirty: true,
    }));
  },

  removeEdgeById: (edgeId) => {
    const s = get();
    const nextEdges = enrichEdgesWithCycleFlags(
      s.nodes,
      s.edges.filter((e) => e.id !== edgeId),
    );
    set({
      past: [...s.past.slice(-19), { nodes: s.nodes, edges: s.edges }],
      future: [],
      edges: nextEdges,
      selectedEdgeId: s.selectedEdgeId === edgeId ? null : s.selectedEdgeId,
      dirty: true,
    });
  },

  removeNodeById: (nodeId) => {
    const s = get();
    const nextNodes = s.nodes.filter((n) => n.id !== nodeId);
    const nextEdges = enrichEdgesWithCycleFlags(
      nextNodes,
      s.edges.filter((e) => e.source !== nodeId && e.target !== nodeId),
    );
    set({
      past: [...s.past.slice(-19), { nodes: s.nodes, edges: s.edges }],
      future: [],
      nodes: nextNodes,
      edges: nextEdges,
      selectedNodeId: s.selectedNodeId === nodeId ? null : s.selectedNodeId,
      dirty: true,
    });
  },

  runAutoLayout: () => {
    const s = get();
    set({
      past: [...s.past.slice(-19), { nodes: s.nodes, edges: s.edges }],
      future: [],
      nodes: autoLayoutGraph(s.nodes, s.edges),
      dirty: true,
    });
  },

  undo: () => {
    const s = get();
    if (s.past.length === 0) return;
    const prev = s.past[s.past.length - 1];
    set({
      nodes: prev.nodes,
      edges: prev.edges,
      past: s.past.slice(0, -1),
      future: [{ nodes: s.nodes, edges: s.edges }, ...s.future],
      dirty: true,
    });
  },

  redo: () => {
    const s = get();
    if (s.future.length === 0) return;
    const next = s.future[0];
    set({
      nodes: next.nodes,
      edges: next.edges,
      past: [...s.past, { nodes: s.nodes, edges: s.edges }],
      future: s.future.slice(1),
      dirty: true,
    });
  },

  markSaved: (saved) => {
    set({
      workflowId: saved.id,
      workflowName: saved.name,
      workflowDescription: saved.description || '',
      isReusable: Boolean(saved.is_reusable),
      isTemplate: Boolean(saved.is_template),
      version: saved.version || 1,
      dirty: false,
    });
  },

  startRunOverlay: (sessionId = null) => {
    set({
      isRunning: true,
      activeSessionId: sessionId,
      activeNodeIds: {},
      completedNodeIds: {},
      errorNodeIds: {},
      activeEdgeIds: {},
      loopIterations: {},
      nodeOutputs: {},
      pendingApprovals: [],
      runError: null,
      lastRunOutput: null,
    });
  },

  handleSseEvent: (event, data) => {
    set((s) => {
      if (event === 'session_bound') {
        return { activeSessionId: data.sessionId };
      }
      if (event === 'node_started') {
        return {
          activeNodeIds: { ...s.activeNodeIds, [data.workflowNodeId]: true },
        };
      }
      if (event === 'node_completed') {
        const nextActive = { ...s.activeNodeIds };
        delete nextActive[data.workflowNodeId];
        return {
          activeNodeIds: nextActive,
          completedNodeIds: { ...s.completedNodeIds, [data.workflowNodeId]: true },
          nodeOutputs: { ...s.nodeOutputs, [data.workflowNodeId]: data.outputPreview || '' },
          lastRunOutput: data.outputPreview || s.lastRunOutput,
        };
      }
      if (event === 'edge_traversed') {
        return {
          activeEdgeIds: { ...s.activeEdgeIds, [data.edgeId]: true },
        };
      }
      if (event === 'loop_iteration') {
        return {
          loopIterations: {
            ...s.loopIterations,
            [data.loopKey]: { iteration: data.iteration, maxIterations: data.maxIterations },
          },
        };
      }
      if (event === 'approval_required') {
        return {
          pendingApprovals: [
            ...s.pendingApprovals.filter((p) => p.messageId !== data.messageId),
            {
              messageId: data.messageId,
              toolName: data.toolName,
              arguments: data.arguments || {},
              calledBy: data.calledBy,
              workflowNodeId: data.workflowNodeId || null,
            },
          ],
        };
      }
      if (event === 'tool_result') {
        return {
          pendingApprovals: s.pendingApprovals.filter((p) => p.messageId !== data.messageId),
        };
      }
      if (event === 'error') {
        return { runError: data.message || 'Workflow execution failed' };
      }
      return {};
    });
  },

  finishRunOverlay: () => {
    set({ isRunning: false, activeNodeIds: {} });
  },

  clearPendingApproval: (messageId) => {
    set((s) => ({
      pendingApprovals: s.pendingApprovals.filter((p) => p.messageId !== messageId),
    }));
  },
}));
