import React, { useEffect, useState } from 'react';
import { PanelRightClose, PanelRightOpen, Plus, RefreshCw, Search, Trash2 } from 'lucide-react';
import { apiRequest } from '../../api.ts';
import { useWorkflowStore } from '../../store/workflowStore.ts';
import { btnDangerClass, btnPrimaryClass, btnSecondaryClass, inputClass } from '../UiPrimitives.tsx';

interface InspectorDrawerProps {
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  onDeleteEdge: (edgeId: string) => void;
}

export function InspectorDrawer({
  collapsed = false,
  onToggleCollapse,
  onDeleteEdge,
}: InspectorDrawerProps) {
  const nodes = useWorkflowStore((s) => s.nodes);
  const edges = useWorkflowStore((s) => s.edges);
  const selectedNodeId = useWorkflowStore((s) => s.selectedNodeId);
  const selectedEdgeId = useWorkflowStore((s) => s.selectedEdgeId);
  const catalog = useWorkflowStore((s) => s.catalog);
  const loadCatalog = useWorkflowStore((s) => s.loadCatalog);
  const updateNodeData = useWorkflowStore((s) => s.updateNodeData);
  const updateEdgeData = useWorkflowStore((s) => s.updateEdgeData);
  const removeNodeById = useWorkflowStore((s) => s.removeNodeById);

  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [kbQuery, setKbQuery] = useState('');
  const [kbResults, setKbResults] = useState<any[]>([]);
  const [memConfig, setMemConfig] = useState<any | null>(null);

  const selectedNode = nodes.find((n) => n.id === selectedNodeId) || null;
  const selectedEdge = edges.find((e) => e.id === selectedEdgeId) || null;

  useEffect(() => {
    setStatusMsg(null);
    setKbResults([]);
    if (selectedNode?.type === 'memory' && selectedNode.data?.agentId) {
      apiRequest(`/api/agents/${selectedNode.data.agentId}/memory-config`)
        .then((cfg) => setMemConfig(cfg))
        .catch(() => setMemConfig(null));
    } else {
      setMemConfig(null);
    }
  }, [selectedNode?.id, selectedNode?.type, selectedNode?.data?.agentId]);

  if (collapsed) {
    return (
      <aside className="w-10 shrink-0 border-l border-[var(--border-hairline)] bg-[var(--bg-surface)] flex flex-col items-center py-2.5 gap-3 h-full select-none">
        <button
          type="button"
          onClick={onToggleCollapse}
          className="p-1.5 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
          aria-label="Expand Inspector"
          title="Expand Inspector"
        >
          <PanelRightOpen className="w-4 h-4" />
        </button>
        <span className="[writing-mode:vertical-rl] text-[11px] font-semibold tracking-wide text-[var(--text-muted)]">
          Inspector
        </span>
      </aside>
    );
  }

  const collapseBtn = onToggleCollapse ? (
    <button
      type="button"
      onClick={onToggleCollapse}
      className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
      aria-label="Collapse Inspector"
      title="Collapse Inspector"
    >
      <PanelRightClose className="w-3.5 h-3.5" />
    </button>
  ) : null;

  if (!selectedNode && !selectedEdge) {
    return (
      <aside className="w-80 shrink-0 border-l border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 text-xs text-[var(--text-muted)]">
        <div className="flex items-center justify-between mb-2">
          <div className="font-semibold text-sm text-[var(--text-primary)]">Inspector</div>
          {collapseBtn}
        </div>
        <p className="leading-relaxed">
          Select any node or edge on the canvas to configure overrides, conditional branches, loop limits, vector retrieval, or structural bindings.
        </p>
      </aside>
    );
  }

  if (selectedEdge) {
    const isBack = Boolean((selectedEdge.data as any)?.isLoopBack);
    return (
      <aside className="w-80 shrink-0 border-l border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 space-y-4 overflow-y-auto">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold">Edge Inspector</h3>
          <div className="flex items-center gap-1.5">
            <button type="button" onClick={() => onDeleteEdge(selectedEdge.id)} className={btnDangerClass}>
              <Trash2 className="w-3.5 h-3.5" />
              <span>Remove</span>
            </button>
            {collapseBtn}
          </div>
        </div>
        <div className="text-xs font-mono text-[var(--text-muted)] space-y-1">
          <div>From: {selectedEdge.source} ({selectedEdge.sourceHandle || 'exec_out'})</div>
          <div>To: {selectedEdge.target} ({selectedEdge.targetHandle || 'exec_in'})</div>
          <div>Kind: {(selectedEdge.data as any)?.edgeKind || 'execution'}</div>
        </div>
        {isBack && (
          <label className="block space-y-1">
            <span className="text-xs font-semibold">Max Loop Iterations (1–20)</span>
            <input
              id="edge-max-iterations"
              name="edgeMaxIterations"
              type="number"
              min={1}
              max={20}
              value={Number((selectedEdge.data as any)?.maxIterations ?? 3)}
              onChange={(e) =>
                updateEdgeData(selectedEdge.id, { maxIterations: Math.max(1, Math.min(20, Number(e.target.value || 3))) })
              }
              className={inputClass}
            />
          </label>
        )}
      </aside>
    );
  }

  const node = selectedNode!;
  const data = (node.data || {}) as Record<string, any>;

  const renderHeader = (title: string) => (
    <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--border-hairline)]">
      <div className="min-w-0">
        <div className="text-sm font-bold truncate">{title}</div>
        <div className="text-[11px] font-mono text-[var(--text-muted)] truncate">{node.id} · {node.type}</div>
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        <button type="button" onClick={() => removeNodeById(node.id)} className={btnDangerClass} title="Remove from canvas">
          <Trash2 className="w-3.5 h-3.5" />
        </button>
        {collapseBtn}
      </div>
    </div>
  );

  if (node.type === 'start') {
    return (
      <aside className="w-80 shrink-0 border-l border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 space-y-4 overflow-y-auto">
        {renderHeader('Start Trigger')}
        <label className="block space-y-1">
          <span className="text-xs font-semibold">Label</span>
          <input
            id="start-node-label"
            name="startNodeLabel"
            type="text"
            value={data.label || 'Start Trigger'}
            onChange={(e) => updateNodeData(node.id, { label: e.target.value })}
            className={inputClass}
          />
        </label>
        <label className="block space-y-1">
          <span className="text-xs font-semibold">Default Test Prompt</span>
          <textarea
            id="start-node-default-prompt"
            name="startNodeDefaultPrompt"
            rows={4}
            value={data.defaultPrompt || ''}
            onChange={(e) => updateNodeData(node.id, { defaultPrompt: e.target.value })}
            className={inputClass}
          />
        </label>
      </aside>
    );
  }

  if (node.type === 'agent') {
    const agent = catalog.agents.find((a) => a.id === Number(data.agentId));
    const llmModels = catalog.models.filter((m) => m.type === 'llm');
    const overrides = (data.overrides || {}) as Record<string, any>;
    const overridesEnabled = Boolean(data.overridesEnabled);

    return (
      <aside className="w-80 shrink-0 border-l border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 space-y-4 overflow-y-auto">
        {renderHeader(agent?.name || 'Agent Node')}
        {statusMsg && <div className="text-xs text-emerald-400">{statusMsg}</div>}

        <label className="block space-y-1">
          <span className="text-xs font-semibold">Bound Base Agent</span>
          <select
            id="agent-node-id"
            name="agentNodeId"
            value={data.agentId || ''}
            onChange={(e) => {
              const ag = catalog.agents.find((a) => a.id === Number(e.target.value));
              updateNodeData(node.id, { agentId: Number(e.target.value), label: ag?.name || 'Agent' });
            }}
            className={inputClass}
          >
            {catalog.agents
              .filter((a) => !a.is_system)
              .map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
          </select>
        </label>

        {agent && (
          <div className="text-xs text-[var(--text-muted)] space-y-1">
            <div>Base Model: {agent.model_name || 'Unconfigured (NULL)'}</div>
            <div>Temperature: {agent.temperature} · Output: {agent.output_type}</div>
          </div>
        )}

        <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer pt-2 border-t border-[var(--border-hairline)]">
          <input
            id="agent-overrides-enabled"
            name="agentOverridesEnabled"
            type="checkbox"
            checked={overridesEnabled}
            onChange={(e) => updateNodeData(node.id, { overridesEnabled: e.target.checked })}
          />
          <span>Override Base Agent Settings (this workflow only)</span>
        </label>

        {overridesEnabled && (
          <div className="space-y-3 pt-1">
            <label className="block space-y-1">
              <span className="text-xs font-semibold">Override LLM Model</span>
              <select
                id="agent-override-model"
                name="agentOverrideModel"
                value={overrides.model_id ?? ''}
                onChange={(e) =>
                  updateNodeData(node.id, {
                    overrides: { ...overrides, model_id: e.target.value ? Number(e.target.value) : null },
                  })
                }
                className={inputClass}
              >
                <option value="">Use base model</option>
                {llmModels.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} ({m.provider_name})
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-semibold">Override Temperature</span>
              <input
                id="agent-override-temperature"
                name="agentOverrideTemperature"
                type="number"
                step="0.1"
                min={0}
                max={2}
                value={overrides.temperature ?? ''}
                placeholder={String(agent?.temperature ?? 0.5)}
                onChange={(e) =>
                  updateNodeData(node.id, {
                    overrides: { ...overrides, temperature: e.target.value === '' ? null : Number(e.target.value) },
                  })
                }
                className={inputClass}
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-semibold">Override System Prompt</span>
              <textarea
                id="agent-override-prompt"
                name="agentOverridePrompt"
                rows={4}
                value={overrides.system_prompt ?? ''}
                placeholder="Leave blank to inherit base prompt"
                onChange={(e) =>
                  updateNodeData(node.id, {
                    overrides: { ...overrides, system_prompt: e.target.value || null },
                  })
                }
                className={`${inputClass} font-mono text-xs`}
              />
            </label>
          </div>
        )}
      </aside>
    );
  }

  if (node.type === 'team') {
    const team = catalog.teams.find((t) => t.id === Number(data.teamId));
    return (
      <aside className="w-80 shrink-0 border-l border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 space-y-4 overflow-y-auto">
        {renderHeader(team?.name || 'Team Node')}
        {statusMsg && <div className="text-xs text-emerald-400">{statusMsg}</div>}
        <label className="block space-y-1">
          <span className="text-xs font-semibold">Bound Team</span>
          <select
            id="team-node-id"
            name="teamNodeId"
            value={data.teamId || ''}
            onChange={(e) => {
              const t = catalog.teams.find((x) => x.id === Number(e.target.value));
              updateNodeData(node.id, { teamId: Number(e.target.value), label: t?.name || 'Team' });
            }}
            className={inputClass}
          >
            {catalog.teams.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} ({t.workflow_type})
              </option>
            ))}
          </select>
        </label>

        {team && (
          <div className="space-y-3 pt-2 border-t border-[var(--border-hairline)]">
            <div className="text-xs text-[var(--text-muted)]">
              Workflow: {team.workflow_type} · Entry: {team.entry_agent_name || '—'}
            </div>
            <label className="block space-y-1">
              <span className="text-xs font-semibold">Team Output Contract</span>
              <select
                id="team-output-contract"
                name="teamOutputContract"
                value={team.output_contract || 'last_message'}
                onChange={async (e) => {
                  await apiRequest(`/api/teams/${team.id}`, {
                    method: 'PATCH',
                    body: JSON.stringify({ output_contract: e.target.value }),
                  });
                  await loadCatalog();
                  setStatusMsg('Updated team output contract.');
                }}
                className={inputClass}
              >
                <option value="last_message">last_message (Final node/step reply)</option>
                <option value="entry_agent_final">entry_agent_final (Lead agent final answer)</option>
                <option value="structured_json">structured_json (Validated JSON payload)</option>
              </select>
            </label>
          </div>
        )}
      </aside>
    );
  }

  if (node.type === 'if_else') {
    const cases: Array<Record<string, any>> = Array.isArray(data.cases) ? data.cases : [];
    const llmModels = catalog.models.filter((m) => m.type === 'llm');

    const updateCases = (next: Array<Record<string, any>>) => updateNodeData(node.id, { cases: next });

    return (
      <aside className="w-80 shrink-0 border-l border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 space-y-4 overflow-y-auto">
        {renderHeader('If-Else Branch')}
        <label className="block space-y-1">
          <span className="text-xs font-semibold">Label</span>
          <input
            id="ifelse-node-label"
            name="ifElseNodeLabel"
            type="text"
            value={data.label || 'If-Else Branch'}
            onChange={(e) => updateNodeData(node.id, { label: e.target.value })}
            className={inputClass}
          />
        </label>
        <label className="block space-y-1">
          <span className="text-xs font-semibold">Max Loop Iterations (Safety Cap)</span>
          <input
            id="ifelse-max-iterations"
            name="ifElseMaxIterations"
            type="number"
            min={1}
            max={20}
            value={Number(data.maxIterations ?? 3)}
            onChange={(e) =>
              updateNodeData(node.id, { maxIterations: Math.max(1, Math.min(20, Number(e.target.value || 3))) })
            }
            className={inputClass}
          />
        </label>

        <div className="space-y-3 pt-2 border-t border-[var(--border-hairline)]">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold">Ordered Cases</span>
            <button
              type="button"
              onClick={() =>
                updateCases([
                  ...cases,
                  {
                    id: `case_${cases.length + 1}`,
                    label: `Case ${cases.length + 1}`,
                    evaluator: 'keyword',
                    operator: 'contains',
                    pattern: '',
                  },
                ])
              }
              className="text-xs font-semibold inline-flex items-center gap-1 hover:underline cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Case</span>
            </button>
          </div>

          {cases.map((c, idx) => (
            <div key={c.id} className="p-2.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] space-y-2">
              <div className="flex items-center justify-between gap-2">
                <input
                  id={`ifelse-case-label-${idx}`}
                  name={`ifElseCaseLabel_${idx}`}
                  type="text"
                  value={c.label || c.id}
                  onChange={(e) => {
                    const copy = [...cases];
                    copy[idx] = { ...c, label: e.target.value };
                    updateCases(copy);
                  }}
                  className="text-xs font-semibold bg-transparent border-b border-[var(--border-hairline)] focus:outline-none w-full"
                />
                <button
                  type="button"
                  onClick={() => updateCases(cases.filter((_, i) => i !== idx))}
                  className="text-red-400 hover:text-red-300 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
              <select
                id={`ifelse-case-eval-${idx}`}
                name={`ifElseCaseEval_${idx}`}
                value={c.evaluator}
                onChange={(e) => {
                  const copy = [...cases];
                  copy[idx] = { ...c, evaluator: e.target.value };
                  updateCases(copy);
                }}
                className={inputClass}
              >
                <option value="keyword">keyword (substring match)</option>
                <option value="json_path">json_path ($.field check)</option>
                <option value="regex">regex (pattern test)</option>
                <option value="numeric_compare">numeric_compare ($iteration / numeric)</option>
                <option value="llm_rubric">llm_rubric (LLM judgment)</option>
              </select>

              {(c.evaluator === 'json_path' || c.evaluator === 'numeric_compare') && (
                <div className="grid grid-cols-2 gap-1.5">
                  <input
                    id={`ifelse-case-path-${idx}`}
                    name={`ifElseCasePath_${idx}`}
                    type="text"
                    placeholder={c.evaluator === 'json_path' ? '$.status' : '$iteration'}
                    value={c.path || ''}
                    onChange={(e) => {
                      const copy = [...cases];
                      copy[idx] = { ...c, path: e.target.value };
                      updateCases(copy);
                    }}
                    className={inputClass}
                  />
                  <select
                    id={`ifelse-case-op-${idx}`}
                    name={`ifElseCaseOp_${idx}`}
                    value={c.operator || 'eq'}
                    onChange={(e) => {
                      const copy = [...cases];
                      copy[idx] = { ...c, operator: e.target.value };
                      updateCases(copy);
                    }}
                    className={inputClass}
                  >
                    <option value="eq">eq</option>
                    <option value="neq">neq</option>
                    <option value="gt">gt</option>
                    <option value="gte">gte</option>
                    <option value="lt">lt</option>
                    <option value="lte">lte</option>
                    <option value="contains">contains</option>
                    <option value="exists">exists</option>
                  </select>
                </div>
              )}

              {c.evaluator === 'llm_rubric' ? (
                <>
                  <textarea
                    id={`ifelse-case-rubric-${idx}`}
                    name={`ifElseCaseRubric_${idx}`}
                    rows={2}
                    placeholder="Natural language condition rubric..."
                    value={c.rubric || ''}
                    onChange={(e) => {
                      const copy = [...cases];
                      copy[idx] = { ...c, rubric: e.target.value };
                      updateCases(copy);
                    }}
                    className={inputClass}
                  />
                  <select
                    id={`ifelse-case-model-${idx}`}
                    name={`ifElseCaseModel_${idx}`}
                    value={c.modelId || ''}
                    onChange={(e) => {
                      const copy = [...cases];
                      copy[idx] = { ...c, modelId: e.target.value ? Number(e.target.value) : null };
                      updateCases(copy);
                    }}
                    className={inputClass}
                  >
                    <option value="">Default LLM model</option>
                    {llmModels.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </>
              ) : (
                <input
                  id={`ifelse-case-pattern-${idx}`}
                  name={`ifElseCasePattern_${idx}`}
                  type="text"
                  placeholder={c.evaluator === 'regex' ? 'e.g. ^APPROVED' : 'Match pattern or value'}
                  value={c.pattern ?? c.value ?? ''}
                  onChange={(e) => {
                    const copy = [...cases];
                    copy[idx] = { ...c, pattern: e.target.value, value: e.target.value };
                    updateCases(copy);
                  }}
                  className={inputClass}
                />
              )}
            </div>
          ))}
        </div>
      </aside>
    );
  }

  if (node.type === 'knowledge_retriever') {
    const embedders = catalog.models.filter((m) => m.type === 'embedder');
    const rerankers = catalog.models.filter((m) => m.type === 'reranker');

    return (
      <aside className="w-80 shrink-0 border-l border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 space-y-4 overflow-y-auto">
        {renderHeader('Knowledge Retriever')}
        {statusMsg && <div className="text-xs text-emerald-400">{statusMsg}</div>}
        <label className="block space-y-1">
          <span className="text-xs font-semibold">Search Mode</span>
          <select
            id="kb-search-mode"
            name="kbSearchMode"
            value={data.searchMode || 'hybrid'}
            onChange={(e) => updateNodeData(node.id, { searchMode: e.target.value })}
            className={inputClass}
          >
            <option value="hybrid">hybrid (Vector + Lexical)</option>
            <option value="vector">vector (sqlite-vec)</option>
            <option value="lexical">lexical (Keyword)</option>
          </select>
        </label>
        <div className="grid grid-cols-2 gap-2">
          <label className="block space-y-1">
            <span className="text-xs font-semibold">Top K</span>
            <input
              id="kb-top-k"
              name="kbTopK"
              type="number"
              min={1}
              max={20}
              value={Number(data.topK ?? 5)}
              onChange={(e) => updateNodeData(node.id, { topK: Number(e.target.value || 5) })}
              className={inputClass}
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-semibold">Min Score</span>
            <input
              id="kb-min-score"
              name="kbMinScore"
              type="number"
              step="0.05"
              min={0}
              max={1}
              value={Number(data.minScore ?? 0)}
              onChange={(e) => updateNodeData(node.id, { minScore: Number(e.target.value || 0) })}
              className={inputClass}
            />
          </label>
        </div>
        <label className="block space-y-1">
          <span className="text-xs font-semibold">Embedder Model</span>
          <select
            id="kb-embedder-model"
            name="kbEmbedderModel"
            value={data.embedderId || ''}
            onChange={(e) => updateNodeData(node.id, { embedderId: e.target.value ? Number(e.target.value) : null })}
            className={inputClass}
          >
            <option value="">Auto / Wired Port</option>
            {embedders.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </label>
        <label className="block space-y-1">
          <span className="text-xs font-semibold">Reranker Model</span>
          <select
            id="kb-reranker-model"
            name="kbRerankerModel"
            value={data.rerankerId || ''}
            onChange={(e) => updateNodeData(node.id, { rerankerId: e.target.value ? Number(e.target.value) : null })}
            className={inputClass}
          >
            <option value="">None / Wired Port</option>
            {rerankers.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </label>

        <div className="pt-2 border-t border-[var(--border-hairline)] space-y-2">
          <button
            type="button"
            onClick={async () => {
              const res = await apiRequest<any>('/api/kb/reindex', {
                method: 'POST',
                body: JSON.stringify({ embedderModelId: data.embedderId || undefined }),
              });
              setStatusMsg(`Indexed ${res.chunksIndexed} chunks from ${res.articlesIndexed} articles.`);
            }}
            className={`${btnSecondaryClass} w-full`}
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Reindex Knowledge Base</span>
          </button>

          <div className="flex gap-1.5">
            <input
              id="kb-test-query"
              name="kbTestQuery"
              type="text"
              value={kbQuery}
              onChange={(e) => setKbQuery(e.target.value)}
              placeholder="Test query..."
              className={inputClass}
            />
            <button
              type="button"
              onClick={async () => {
                if (!kbQuery.trim()) return;
                const hits = await apiRequest<any[]>('/api/kb/search', {
                  method: 'POST',
                  body: JSON.stringify({
                    query: kbQuery,
                    embedderModelId: data.embedderId || null,
                    rerankerModelId: data.rerankerId || null,
                    topK: Number(data.topK || 5),
                    mode: data.searchMode || 'hybrid',
                  }),
                });
                setKbResults(hits);
              }}
              className={btnPrimaryClass}
            >
              <Search className="w-3.5 h-3.5" />
            </button>
          </div>
          {kbResults.map((h) => (
            <div key={h.chunk_id} className="text-xs border-t border-[var(--border-hairline)] pt-1.5">
              <div className="font-semibold">
                {h.article_title} <span className="font-mono text-[var(--text-muted)]">({h.score})</span>
              </div>
              <div className="text-[var(--text-muted)] line-clamp-2">{h.content}</div>
            </div>
          ))}
        </div>
      </aside>
    );
  }

  if (node.type === 'tool') {
    const tool = catalog.tools.find((t) => t.id === Number(data.toolId));
    return (
      <aside className="w-80 shrink-0 border-l border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 space-y-4 overflow-y-auto">
        {renderHeader(tool?.name || 'Tool Node')}
        {tool && (
          <div className="space-y-3 text-xs">
            <div className="text-[var(--text-muted)]">{tool.description}</div>
            <label className="flex items-center gap-2 font-semibold cursor-pointer">
              <input
                id="tool-node-enabled"
                name="toolNodeEnabled"
                type="checkbox"
                checked={Boolean(tool.is_enabled)}
                onChange={async (e) => {
                  await apiRequest(`/api/tools/${tool.id}`, {
                    method: 'PATCH',
                    body: JSON.stringify({ is_enabled: e.target.checked }),
                  });
                  await loadCatalog();
                }}
              />
              <span>Tool Enabled</span>
            </label>
            <label className="flex items-center gap-2 font-semibold cursor-pointer">
              <input
                id="tool-node-approval"
                name="toolNodeApproval"
                type="checkbox"
                checked={Boolean(tool.require_approval)}
                onChange={async (e) => {
                  await apiRequest(`/api/tools/${tool.id}`, {
                    method: 'PATCH',
                    body: JSON.stringify({ require_approval: e.target.checked }),
                  });
                  await loadCatalog();
                }}
              />
              <span>Require Human Approval</span>
            </label>
          </div>
        )}
      </aside>
    );
  }

  if (node.type === 'memory') {
    return (
      <aside className="w-80 shrink-0 border-l border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 space-y-4 overflow-y-auto">
        {renderHeader('Memory Store')}
        {statusMsg && <div className="text-xs text-emerald-400">{statusMsg}</div>}
        <label className="block space-y-1">
          <span className="text-xs font-semibold">Owner Agent</span>
          <select
            id="memory-owner-agent"
            name="memoryOwnerAgent"
            value={data.agentId || ''}
            onChange={(e) => updateNodeData(node.id, { agentId: e.target.value ? Number(e.target.value) : null })}
            className={inputClass}
          >
            <option value="">Select agent...</option>
            {catalog.agents
              .filter((a) => !a.is_system)
              .map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
          </select>
        </label>

        {memConfig && (
          <div className="space-y-3 text-xs">
            <label className="block space-y-1">
              <span className="font-semibold">Retention Mode</span>
              <select
                id="memory-retention-mode"
                name="memoryRetentionMode"
                value={memConfig.mode}
                onChange={(e) => setMemConfig({ ...memConfig, mode: e.target.value })}
                className={inputClass}
              >
                <option value="persistent">persistent</option>
                <option value="session_buffer">session_buffer</option>
                <option value="hybrid">hybrid</option>
              </select>
            </label>
            <label className="block space-y-1">
              <span className="font-semibold">Top-K Auto Recall</span>
              <input
                id="memory-top-k"
                name="memoryTopK"
                type="number"
                min={1}
                max={20}
                value={memConfig.top_k}
                onChange={(e) => setMemConfig({ ...memConfig, top_k: Number(e.target.value || 5) })}
                className={inputClass}
              />
            </label>
            <label className="flex items-center gap-2 font-semibold cursor-pointer">
              <input
                id="memory-auto-recall"
                name="memoryAutoRecall"
                type="checkbox"
                checked={Boolean(memConfig.auto_recall)}
                onChange={(e) => setMemConfig({ ...memConfig, auto_recall: e.target.checked })}
              />
              <span>Auto-Recall into Prompt</span>
            </label>
            <button
              type="button"
              onClick={async () => {
                await apiRequest(`/api/agents/${data.agentId}/memory-config`, {
                  method: 'PUT',
                  body: JSON.stringify({
                    name: memConfig.name,
                    mode: memConfig.mode,
                    max_entries: memConfig.max_entries,
                    top_k: memConfig.top_k,
                    auto_recall: Boolean(memConfig.auto_recall),
                    embedder_model: memConfig.embedder_model || null,
                    reranker_model: memConfig.reranker_model || null,
                  }),
                });
                await loadCatalog();
                setStatusMsg('Saved memory configuration.');
              }}
              className={`${btnPrimaryClass} w-full`}
            >
              Save Memory Config
            </button>
          </div>
        )}
      </aside>
    );
  }

  return (
    <aside className="w-80 shrink-0 border-l border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 space-y-4 overflow-y-auto">
      {renderHeader(String(data.label || node.type || 'Node'))}
      <div className="text-xs text-[var(--text-muted)]">
        Manage full details on the Infrastructure pages or wire ports directly on the canvas.
      </div>
    </aside>
  );
}
