import React, { useMemo, useState } from 'react';
import {
  Bot,
  Brain,
  Cpu,
  Database,
  GitBranch,
  Layers,
  PanelLeftClose,
  PanelLeftOpen,
  Play,
  Plus,
  Search,
  Server,
  Wrench,
} from 'lucide-react';
import { useWorkflowStore } from '../../store/workflowStore.ts';

export interface PaletteDragPayload {
  nodeType: string;
  action: 'existing' | 'new';
  entityId?: number;
  label: string;
  extra?: Record<string, any>;
}

interface NodePaletteProps {
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  onQuickCreate: (nodeType: string, extra?: Record<string, any>) => void;
  onAddNodeFromPalette: (payload: PaletteDragPayload) => void;
}

export function NodePalette({
  collapsed = false,
  onToggleCollapse,
  onQuickCreate,
  onAddNodeFromPalette,
}: NodePaletteProps) {
  const catalog = useWorkflowStore((s) => s.catalog);
  const [search, setSearch] = useState('');

  const q = search.trim().toLowerCase();

  const filtered = useMemo(() => {
    const match = (s: string) => !q || s.toLowerCase().includes(q);
    return {
      providers: catalog.providers.filter((p) => match(p.name) || match(p.compatible_with)),
      models: catalog.models.filter((m) => match(m.name) || match(m.type)),
      tools: catalog.tools.filter((t) => match(t.name) || match(t.description || '')),
      memories: catalog.memories.filter((m) => match(m.name) || match(m.agent_name || '')),
      agents: catalog.agents.filter((a) => !a.is_system && (match(a.name) || match(a.description || ''))),
      teams: catalog.teams.filter((t) => match(t.name) || match(t.workflow_type)),
    };
  }, [catalog, q]);

  const onDragStart = (e: React.DragEvent, payload: PaletteDragPayload) => {
    e.dataTransfer.setData('application/agents-flows-node', JSON.stringify(payload));
    e.dataTransfer.effectAllowed = 'move';
  };

  const renderDraggableItem = (
    key: string,
    icon: React.ReactNode,
    label: string,
    sub: string,
    payload: PaletteDragPayload,
  ) => (
    <div
      key={key}
      draggable
      onDragStart={(e) => onDragStart(e, payload)}
      onClick={() => onAddNodeFromPalette(payload)}
      title="Drag onto canvas or click to add"
      className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] hover:border-[var(--text-primary)] cursor-grab active:cursor-grabbing text-xs transition-colors"
    >
      <div className="flex items-center gap-2 min-w-0">
        {icon}
        <span className="truncate font-semibold">{label}</span>
      </div>
      <span className="text-[10px] font-mono text-[var(--text-muted)] shrink-0">{sub}</span>
    </div>
  );

  if (collapsed) {
    return (
      <aside className="w-10 shrink-0 border-r border-[var(--border-hairline)] bg-[var(--bg-surface)] flex flex-col items-center py-2.5 gap-3 h-full select-none">
        <button
          type="button"
          onClick={onToggleCollapse}
          className="p-1.5 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
          aria-label="Expand Node Library"
          title="Expand Node Library"
        >
          <PanelLeftOpen className="w-4 h-4" />
        </button>
        <span className="[writing-mode:vertical-rl] rotate-180 text-[11px] font-semibold tracking-wide text-[var(--text-muted)]">
          Node Library
        </span>
      </aside>
    );
  }

  return (
    <aside className="w-64 shrink-0 border-r border-[var(--border-hairline)] bg-[var(--bg-surface)] flex flex-col h-full overflow-hidden">
      <div className="p-3 border-b border-[var(--border-hairline)] space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="text-xs font-semibold text-[var(--text-primary)]">Node Library</div>
          {onToggleCollapse && (
            <button
              type="button"
              onClick={onToggleCollapse}
              className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
              aria-label="Collapse Node Library"
              title="Collapse Node Library"
            >
              <PanelLeftClose className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-2.5" />
          <input
            id="palette-node-search"
            name="paletteNodeSearch"
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter nodes..."
            className="w-full pl-8 pr-2.5 py-1.5 text-xs rounded bg-[var(--bg-canvas)] border border-[var(--border-hairline)] focus:outline-none"
          />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-4">
        {/* Logic & Entry */}
        <div className="space-y-1.5">
          <div className="text-[11px] font-semibold text-[var(--text-muted)]">Flow & Logic</div>
          {renderDraggableItem(
            'new_start',
            <Play className="w-3.5 h-3.5 shrink-0" />,
            'Start Trigger',
            'entry',
            { nodeType: 'start', action: 'new', label: 'Start Trigger' },
          )}
          {renderDraggableItem(
            'new_if_else',
            <GitBranch className="w-3.5 h-3.5 shrink-0" />,
            'If-Else Branch',
            'logic',
            { nodeType: 'if_else', action: 'new', label: 'If-Else Branch' },
          )}
          {renderDraggableItem(
            'new_retriever',
            <Database className="w-3.5 h-3.5 shrink-0" />,
            'Knowledge Retriever',
            'vector',
            { nodeType: 'knowledge_retriever', action: 'new', label: 'Knowledge Retriever' },
          )}
        </div>

        {/* Orchestration: Teams & Agents */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold text-[var(--text-muted)]">Teams ({filtered.teams.length})</span>
            <button
              type="button"
              onClick={() => onQuickCreate('team')}
              className="text-[11px] text-[var(--text-primary)] hover:underline inline-flex items-center gap-0.5 cursor-pointer"
            >
              <Plus className="w-3 h-3" />
              <span>New</span>
            </button>
          </div>
          {filtered.teams.map((t) =>
            renderDraggableItem(
              `team_${t.id}`,
              <Layers className="w-3.5 h-3.5 shrink-0" />,
              t.name,
              t.workflow_type,
              { nodeType: 'team', action: 'existing', entityId: t.id, label: t.name },
            ),
          )}
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold text-[var(--text-muted)]">Agents ({filtered.agents.length})</span>
            <button
              type="button"
              onClick={() => onQuickCreate('agent')}
              className="text-[11px] text-[var(--text-primary)] hover:underline inline-flex items-center gap-0.5 cursor-pointer"
            >
              <Plus className="w-3 h-3" />
              <span>New</span>
            </button>
          </div>
          {filtered.agents.map((a) =>
            renderDraggableItem(
              `agent_${a.id}`,
              <Bot className="w-3.5 h-3.5 shrink-0" />,
              a.name,
              a.model ? 'llm' : 'no llm',
              { nodeType: 'agent', action: 'existing', entityId: a.id, label: a.name },
            ),
          )}
        </div>

        {/* Capabilities */}
        <div className="space-y-1.5">
          <div className="text-[11px] font-semibold text-[var(--text-muted)]">
            Memory Stores ({filtered.memories.length})
          </div>
          {filtered.memories.map((m) =>
            renderDraggableItem(
              `mem_${m.agent}`,
              <Brain className="w-3.5 h-3.5 shrink-0" />,
              m.agent_name,
              m.mode,
              { nodeType: 'memory', action: 'existing', entityId: m.agent, label: `${m.agent_name} Memory`, extra: { agentId: m.agent } },
            ),
          )}
          {renderDraggableItem(
            'new_mem',
            <Brain className="w-3.5 h-3.5 shrink-0" />,
            '+ Memory Store Node',
            '1:1',
            { nodeType: 'memory', action: 'new', label: 'Semantic Memory Store' },
          )}
        </div>

        <div className="space-y-1.5">
          <div className="text-[11px] font-semibold text-[var(--text-muted)]">Tools ({filtered.tools.length})</div>
          <div className="space-y-1 max-h-40 overflow-y-auto pr-0.5">
            {filtered.tools.map((t) =>
              renderDraggableItem(
                `tool_${t.id}`,
                <Wrench className="w-3.5 h-3.5 shrink-0" />,
                t.name,
                t.require_approval ? 'gate' : 'auto',
                { nodeType: 'tool', action: 'existing', entityId: t.id, label: t.name },
              ),
            )}
          </div>
        </div>

        {/* Infrastructure */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold text-[var(--text-muted)]">Models ({filtered.models.length})</span>
            <button
              type="button"
              onClick={() => onQuickCreate('model')}
              className="text-[11px] text-[var(--text-primary)] hover:underline inline-flex items-center gap-0.5 cursor-pointer"
            >
              <Plus className="w-3 h-3" />
              <span>New</span>
            </button>
          </div>
          {filtered.models.map((m) =>
            renderDraggableItem(
              `model_${m.id}`,
              <Cpu className="w-3.5 h-3.5 shrink-0" />,
              m.name,
              m.type,
              { nodeType: 'model', action: 'existing', entityId: m.id, label: m.name, extra: { modelType: m.type } },
            ),
          )}
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold text-[var(--text-muted)]">Providers ({filtered.providers.length})</span>
            <button
              type="button"
              onClick={() => onQuickCreate('provider')}
              className="text-[11px] text-[var(--text-primary)] hover:underline inline-flex items-center gap-0.5 cursor-pointer"
            >
              <Plus className="w-3 h-3" />
              <span>New</span>
            </button>
          </div>
          {filtered.providers.map((p) =>
            renderDraggableItem(
              `prov_${p.id}`,
              <Server className="w-3.5 h-3.5 shrink-0" />,
              p.name,
              p.compatible_with,
              { nodeType: 'provider', action: 'existing', entityId: p.id, label: p.name, extra: { compatibleWith: p.compatible_with } },
            ),
          )}
        </div>
      </div>
    </aside>
  );
}
