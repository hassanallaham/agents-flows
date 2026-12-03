import React, { useCallback, useEffect, useState } from 'react';
import { Edit3, Eye, Plus, Trash2 } from 'lucide-react';
import { apiRequest } from '../api.ts';
import { DataTable } from '../components/DataTable.tsx';
import {
  ErrorBanner,
  Field,
  PageHeader,
  btnDangerClass,
  btnPrimaryClass,
  btnSecondaryClass,
  inputClass,
} from '../components/UiPrimitives.tsx';

type Mode = 'list' | 'create' | 'edit';

export function AgentsView() {
  const [mode, setMode] = useState<Mode>('list');
  const [editingId, setEditingId] = useState<number | null>(null);
  const [rows, setRows] = useState<any[]>([]);
  const [llmModels, setLlmModels] = useState<any[]>([]);
  const [allAgents, setAllAgents] = useState<any[]>([]);
  const [allTools, setAllTools] = useState<any[]>([]);
  const [allSkills, setAllSkills] = useState<any[]>([]);
  const [allMcps, setAllMcps] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [subagentFilter, setSubagentFilter] = useState('');

  // Form state
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [systemPrompt, setSystemPrompt] = useState('');
  const [modelId, setModelId] = useState<string>('');
  const [temperature, setTemperature] = useState('0.5');
  const [maxTokens, setMaxTokens] = useState('');
  const [topP, setTopP] = useState('');
  const [topK, setTopK] = useState('');
  const [minP, setMinP] = useState('');
  const [repeatPenalty, setRepeatPenalty] = useState('');
  const [presencePenalty, setPresencePenalty] = useState('');
  const [outputType, setOutputType] = useState<'text' | 'json'>('text');
  const [outputSchema, setOutputSchema] = useState('');
  const [selectedContacts, setSelectedContacts] = useState<number[]>([]);
  const [selectedTools, setSelectedTools] = useState<number[]>([]);
  const [selectedSkills, setSelectedSkills] = useState<number[]>([]);
  const [selectedMcps, setSelectedMcps] = useState<Record<number, string[] | null>>({});
  const [promptPreview, setPromptPreview] = useState<string>('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (search) qs.set('search', search);
      if (subagentFilter !== '') qs.set('is_subagent', subagentFilter);

      const [agentsData, modelsData, fullAgents, toolsData, skillsData, mcpsData] = await Promise.all([
        apiRequest<any[]>(`/api/agents?${qs.toString()}`),
        apiRequest<any[]>('/api/models?type=llm'),
        apiRequest<any[]>('/api/agents'),
        apiRequest<any[]>('/api/tools'),
        apiRequest<any[]>('/api/skills'),
        apiRequest<any[]>('/api/mcps'),
      ]);
      setRows(agentsData);
      setLlmModels(modelsData);
      setAllAgents(fullAgents);
      setAllTools(toolsData);
      setAllSkills(skillsData);
      setAllMcps(mcpsData);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [search, subagentFilter]);

  useEffect(() => {
    load();
  }, [load]);

  const openCreate = () => {
    setEditingId(null);
    setName('');
    setDescription('');
    setSystemPrompt(
      'You are {{agent.name}} on team "{{team.name}}".\n{{agent.description}}\n{{#if contacts.length}}Contacts: {{#each contacts}}{{name}} {{/each}}{{/if}}',
    );
    setModelId(llmModels[0] ? String(llmModels[0].id) : '');
    setTemperature('0.5');
    setMaxTokens('');
    setTopP('');
    setTopK('');
    setMinP('');
    setRepeatPenalty('');
    setPresencePenalty('');
    setOutputType('text');
    setOutputSchema('');
    setSelectedContacts([]);
    setSelectedTools([]);
    setSelectedSkills([]);
    setSelectedMcps({});
    setPromptPreview('');
    setError(null);
    setMode('create');
  };

  const openEdit = async (id: number) => {
    setError(null);
    try {
      const full = await apiRequest<any>(`/api/agents/${id}`);
      setEditingId(full.id);
      setName(full.name);
      setDescription(full.description);
      setSystemPrompt(full.system_prompt || '');
      setModelId(full.model ? String(full.model) : '');
      setTemperature(String(full.temperature ?? 0.5));
      setMaxTokens(full.max_tokens ? String(full.max_tokens) : '');
      setTopP(full.top_p !== null && full.top_p !== undefined ? String(full.top_p) : '');
      setTopK(full.top_k !== null && full.top_k !== undefined ? String(full.top_k) : '');
      setMinP(full.min_p !== null && full.min_p !== undefined ? String(full.min_p) : '');
      setRepeatPenalty(full.repeat_penalty !== null && full.repeat_penalty !== undefined ? String(full.repeat_penalty) : '');
      setPresencePenalty(full.presence_penalty !== null && full.presence_penalty !== undefined ? String(full.presence_penalty) : '');
      setOutputType(full.output_type || 'text');
      setOutputSchema(full.output_schema || '');
      setSelectedContacts((full.contacts || []).map((c: any) => c.id));
      setSelectedTools((full.tools || []).map((t: any) => t.id));
      setSelectedSkills((full.skills || []).map((s: any) => s.id));
      const mcpMap: Record<number, string[] | null> = {};
      for (const m of full.mcps || []) {
        mcpMap[m.id] = m.allowed_tools ?? null;
      }
      setSelectedMcps(mcpMap);
      setPromptPreview('');
      setMode('edit');
    } catch (err: any) {
      setError(err.message);
    }
  };

  const refreshPreview = async () => {
    try {
      const res = await apiRequest<{ rendered: string }>('/api/agents/preview-prompt', {
        method: 'POST',
        body: JSON.stringify({
          system_prompt: systemPrompt,
          agent_name: name || 'New Agent',
          agent_description: description || 'Agent capabilities',
          contacts: selectedContacts,
          skills: selectedSkills,
          tools: selectedTools,
          output_schema: outputSchema || null,
        }),
      });
      setPromptPreview(res.rendered);
    } catch (err: any) {
      setPromptPreview(`Template error: ${err.message}`);
    }
  };

  const toggleId = (list: number[], setList: (v: number[]) => void, id: number) => {
    setList(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const payload = {
        name,
        description,
        system_prompt: systemPrompt,
        model: modelId ? Number(modelId) : null,
        temperature: Number(temperature),
        max_tokens: maxTokens ? Number(maxTokens) : null,
        top_p: topP ? Number(topP) : null,
        top_k: topK ? Number(topK) : null,
        min_p: minP ? Number(minP) : null,
        repeat_penalty: repeatPenalty ? Number(repeatPenalty) : null,
        presence_penalty: presencePenalty ? Number(presencePenalty) : null,
        output_type: outputType,
        output_schema: outputType === 'json' ? outputSchema : null,
        contacts: selectedContacts,
        tools: selectedTools,
        skills: selectedSkills,
        mcps: Object.entries(selectedMcps).map(([mcpId, allowed]) => ({
          mcp: Number(mcpId),
          allowed_tools: allowed,
        })),
      };
      if (mode === 'create') {
        await apiRequest('/api/agents', { method: 'POST', body: JSON.stringify(payload) });
      } else if (editingId) {
        await apiRequest(`/api/agents/${editingId}`, { method: 'PATCH', body: JSON.stringify(payload) });
      }
      setMode('list');
      await load();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: number) => {
    try {
      await apiRequest(`/api/agents/${id}`, { method: 'DELETE' });
      await load();
    } catch (err: any) {
      setError(err.message);
    }
  };

  if (mode !== 'list') {
    return (
      <div className="space-y-6">
        <PageHeader
          title={mode === 'create' ? 'Create Agent' : `Update Agent: ${name}`}
          subtitle="Configure Handlebars system instructions, LLM parameters, contacts, tools, skills, and MCP servers."
          actions={
            <button type="button" onClick={() => setMode('list')} className={btnSecondaryClass}>
              Back to List
            </button>
          }
        />
        <ErrorBanner error={error} />
        <form onSubmit={handleSubmit} className="grid grid-cols-1 xl:grid-cols-[1.35fr_1fr] gap-6 items-start">
          <div className="space-y-5 p-6 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Field label="Agent Name" required>
                <input type="text" required value={name} onChange={(e) => setName(e.target.value)} className={inputClass} />
              </Field>
              <Field label="LLM Model" hint="Only type=llm models shown">
                <select value={modelId} onChange={(e) => setModelId(e.target.value)} className={inputClass}>
                  <option value="">Unassigned (cannot execute)</option>
                  {llmModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.provider_name} / {m.name}
                    </option>
                  ))}
                </select>
              </Field>
            </div>

            <Field label="Description (visible to peer agents)" required>
              <textarea rows={2} required value={description} onChange={(e) => setDescription(e.target.value)} className={inputClass} />
            </Field>

            <Field label="System Prompt (Handlebars Template)" hint="Variables: {{agent}}, {{team}}, {{contacts}}, {{skills}}, {{tools}}, {{date}}">
              <textarea rows={6} value={systemPrompt} onChange={(e) => setSystemPrompt(e.target.value)} className={`${inputClass} font-mono text-xs`} />
            </Field>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <Field label="Temperature">
                <input type="number" step="0.05" min="0" max="2" value={temperature} onChange={(e) => setTemperature(e.target.value)} className={`${inputClass} font-mono`} />
              </Field>
              <Field label="Max Tokens">
                <input type="number" min="1" placeholder="Default" value={maxTokens} onChange={(e) => setMaxTokens(e.target.value)} className={`${inputClass} font-mono`} />
              </Field>
              <Field label="Top P">
                <input type="number" step="0.05" min="0" max="1" placeholder="Unset" value={topP} onChange={(e) => setTopP(e.target.value)} className={`${inputClass} font-mono`} />
              </Field>
              <Field label="Top K">
                <input type="number" min="1" placeholder="Unset" value={topK} onChange={(e) => setTopK(e.target.value)} className={`${inputClass} font-mono`} />
              </Field>
              <Field label="Min P">
                <input type="number" step="0.05" min="0" max="1" placeholder="Unset" value={minP} onChange={(e) => setMinP(e.target.value)} className={`${inputClass} font-mono`} />
              </Field>
              <Field label="Repeat Penalty">
                <input type="number" step="0.05" min="0" placeholder="Unset" value={repeatPenalty} onChange={(e) => setRepeatPenalty(e.target.value)} className={`${inputClass} font-mono`} />
              </Field>
              <Field label="Presence Penalty">
                <input type="number" step="0.1" min="-2" max="2" placeholder="Unset" value={presencePenalty} onChange={(e) => setPresencePenalty(e.target.value)} className={`${inputClass} font-mono`} />
              </Field>
              <Field label="Output Type">
                <select value={outputType} onChange={(e) => setOutputType(e.target.value as any)} className={inputClass}>
                  <option value="text">text</option>
                  <option value="json">json</option>
                </select>
              </Field>
            </div>

            {outputType === 'json' && (
              <Field label="Output JSON Schema" required>
                <textarea
                  rows={5}
                  value={outputSchema}
                  onChange={(e) => setOutputSchema(e.target.value)}
                  placeholder='{"type":"object","properties":{"summary":{"type":"string"}}}'
                  className={`${inputClass} font-mono text-xs`}
                />
              </Field>
            )}

            <div className="flex items-center gap-3 pt-2">
              <button type="submit" disabled={saving} className={btnPrimaryClass}>
                {saving ? 'Saving...' : mode === 'create' ? 'Create Agent' : 'Save Changes'}
              </button>
              <button type="button" onClick={() => setMode('list')} className={btnSecondaryClass}>
                Cancel
              </button>
            </div>
          </div>

          <div className="space-y-5">
            {/* Live Handlebars Preview */}
            <div className="p-5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-semibold">Live Handlebars Prompt Preview</h3>
                <button type="button" onClick={refreshPreview} className={btnSecondaryClass}>
                  <Eye className="w-3.5 h-3.5" />
                  <span>Render Preview</span>
                </button>
              </div>
              <pre className="p-3 rounded bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs whitespace-pre-wrap max-h-48 overflow-y-auto text-[var(--text-muted)]">
                {promptPreview || 'Click "Render Preview" to test your Handlebars template.'}
              </pre>
            </div>

            {/* Contacts */}
            <div className="p-5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] space-y-2.5">
              <h3 className="text-base font-semibold">Contacts ({selectedContacts.length})</h3>
              <div className="max-h-36 overflow-y-auto space-y-1.5">
                {allAgents
                  .filter((a) => a.id !== editingId)
                  .map((a) => (
                    <label key={a.id} className="flex items-center gap-2 text-sm cursor-pointer">
                      <input
                        type="checkbox"
                        checked={selectedContacts.includes(a.id)}
                        onChange={() => toggleId(selectedContacts, setSelectedContacts, a.id)}
                      />
                      <span>{a.name}</span>
                    </label>
                  ))}
              </div>
            </div>

            {/* Tools */}
            <div className="p-5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] space-y-2.5">
              <h3 className="text-base font-semibold">Tools ({selectedTools.length})</h3>
              <div className="max-h-48 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {allTools.map((t) => (
                  <label key={t.id} className="flex items-center gap-2 text-sm cursor-pointer">
                    <input
                      type="checkbox"
                      checked={selectedTools.includes(t.id)}
                      onChange={() => toggleId(selectedTools, setSelectedTools, t.id)}
                    />
                    <span className="font-mono text-xs truncate">{t.name}</span>
                  </label>
                ))}
              </div>
            </div>

            {/* Skills */}
            <div className="p-5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] space-y-2.5">
              <h3 className="text-base font-semibold">Skills ({selectedSkills.length})</h3>
              {allSkills.length === 0 ? (
                <p className="text-xs text-[var(--text-muted)]">No skills created yet.</p>
              ) : (
                <div className="max-h-36 overflow-y-auto space-y-1.5">
                  {allSkills.map((s) => (
                    <label key={s.id} className="flex items-center gap-2 text-sm cursor-pointer">
                      <input
                        type="checkbox"
                        checked={selectedSkills.includes(s.id)}
                        onChange={() => toggleId(selectedSkills, setSelectedSkills, s.id)}
                      />
                      <span>{s.name}</span>
                    </label>
                  ))}
                </div>
              )}
            </div>

            {/* MCPs */}
            <div className="p-5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] space-y-2.5">
              <h3 className="text-base font-semibold">MCP Servers ({Object.keys(selectedMcps).length})</h3>
              {allMcps.length === 0 ? (
                <p className="text-xs text-[var(--text-muted)]">No MCP servers configured yet.</p>
              ) : (
                <div className="space-y-3">
                  {allMcps.map((m) => {
                    const checked = m.id in selectedMcps;
                    const cached: Array<{ name: string }> = m.cached_tools || [];
                    const allowed = selectedMcps[m.id];
                    return (
                      <div key={m.id} className="space-y-1.5">
                        <label className="flex items-center gap-2 text-sm font-semibold cursor-pointer">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              const next = { ...selectedMcps };
                              if (e.target.checked) next[m.id] = null;
                              else delete next[m.id];
                              setSelectedMcps(next);
                            }}
                          />
                          <span>{m.name}</span>
                          <span className="text-xs font-normal text-[var(--text-muted)] font-mono">
                            {m.transport}
                          </span>
                        </label>
                        {checked && cached.length > 0 && (
                          <div className="pl-6 space-y-1">
                            <div className="text-xs text-[var(--text-muted)]">
                              Allowed tools (leave all unchecked to allow all):
                            </div>
                            <div className="flex flex-wrap gap-3">
                              {cached.map((ct) => {
                                const isAllowed = allowed ? allowed.includes(ct.name) : false;
                                return (
                                  <label key={ct.name} className="flex items-center gap-1.5 text-xs font-mono cursor-pointer">
                                    <input
                                      type="checkbox"
                                      checked={isAllowed}
                                      onChange={(e) => {
                                        const cur = allowed ? [...allowed] : [];
                                        const nextArr = e.target.checked
                                          ? [...cur, ct.name]
                                          : cur.filter((x) => x !== ct.name);
                                        setSelectedMcps({
                                          ...selectedMcps,
                                          [m.id]: nextArr.length > 0 ? nextArr : null,
                                        });
                                      }}
                                    />
                                    <span>{ct.name}</span>
                                  </label>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </form>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Agents"
        subtitle="Build specialized AI agents with system prompt templates, models, contacts, tools, skills, and MCPs."
        actions={
          <button type="button" onClick={openCreate} className={btnPrimaryClass}>
            <Plus className="w-4 h-4" />
            <span>New Agent</span>
          </button>
        }
      />

      <DataTable
        rows={rows}
        loading={loading}
        error={error}
        searchValue={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search agents..."
        getRowKey={(r) => r.id}
        emptyTitle="No agents found"
        emptyDescription="Create an AI agent to assign to teams and workflows."
        emptyAction={
          <button type="button" onClick={openCreate} className={btnPrimaryClass}>
            Create Agent
          </button>
        }
        filters={
          <select
            value={subagentFilter}
            onChange={(e) => setSubagentFilter(e.target.value)}
            className="px-3 py-2 text-sm rounded-md bg-[var(--bg-surface)] border border-[var(--border-hairline)]"
          >
            <option value="">All Agents</option>
            <option value="0">Primary Agents</option>
            <option value="1">Dynamic Subagents</option>
          </select>
        }
        columns={[
          {
            key: 'name',
            header: 'Agent',
            render: (r) => (
              <div>
                <div className="font-semibold">
                  {r.name}
                  {r.is_system ? (
                    <span className="ml-2 text-xs font-normal text-[var(--text-muted)]">System</span>
                  ) : null}
                  {r.is_subagent ? (
                    <span className="ml-2 text-xs font-normal text-[var(--text-muted)]">Subagent</span>
                  ) : null}
                </div>
                <div className="text-xs text-[var(--text-muted)] max-w-lg truncate">{r.description}</div>
              </div>
            ),
          },
          {
            key: 'model',
            header: 'Model',
            render: (r) => (
              <span className="font-mono text-xs text-[var(--text-muted)]">
                {r.model_name || 'Unassigned'}
              </span>
            ),
          },
          {
            key: 'config',
            header: 'Config',
            render: (r) => (
              <span className="text-xs text-[var(--text-muted)] font-mono tabular-nums">
                temp {r.temperature} · {r.output_type}
              </span>
            ),
          },
          {
            key: 'actions',
            header: 'Actions',
            align: 'right',
            render: (r) => (
              <div className="flex items-center justify-end gap-2">
                <button type="button" onClick={() => openEdit(r.id)} className={btnSecondaryClass}>
                  <Edit3 className="w-3.5 h-3.5" />
                  <span>Edit</span>
                </button>
                {!r.is_system && (
                  <button type="button" onClick={() => handleDelete(r.id)} className={btnDangerClass}>
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ),
          },
        ]}
      />
    </div>
  );
}
