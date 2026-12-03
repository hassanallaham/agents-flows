import React, { useCallback, useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Edit3, Plus, Trash2 } from 'lucide-react';
import { apiRequest } from '../api.ts';
import { DagEditor, type DagConfigValue } from '../components/DagEditor.tsx';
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

export function TeamsView() {
  const [mode, setMode] = useState<Mode>('list');
  const [editingId, setEditingId] = useState<number | null>(null);
  const [rows, setRows] = useState<any[]>([]);
  const [agents, setAgents] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [workflowFilter, setWorkflowFilter] = useState('');

  // Form
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [workflowType, setWorkflowType] = useState<'orchestrator' | 'sequential' | 'router' | 'custom_dag'>('orchestrator');
  const [entryAgentId, setEntryAgentId] = useState<string>('');
  const [outputContract, setOutputContract] = useState<'last_message' | 'entry_agent_final' | 'structured_json'>('last_message');
  const [outputSchema, setOutputSchema] = useState('');
  const [memberIds, setMemberIds] = useState<number[]>([]);
  const [dagConfig, setDagConfig] = useState<DagConfigValue>({ nodes: [], edges: [] });
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (search) qs.set('search', search);
      if (workflowFilter) qs.set('workflow_type', workflowFilter);
      const [teamsData, agentsData] = await Promise.all([
        apiRequest<any[]>(`/api/teams?${qs.toString()}`),
        apiRequest<any[]>('/api/agents'),
      ]);
      setRows(teamsData);
      setAgents(agentsData.filter((a) => !a.is_system));
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [search, workflowFilter]);

  useEffect(() => {
    load();
  }, [load]);

  const openCreate = () => {
    setEditingId(null);
    setName('');
    setDescription('');
    setWorkflowType('orchestrator');
    setEntryAgentId(agents[0] ? String(agents[0].id) : '');
    setOutputContract('last_message');
    setOutputSchema('');
    setMemberIds(agents[0] ? [agents[0].id] : []);
    setDagConfig({ nodes: [], edges: [] });
    setError(null);
    setMode('create');
  };

  const openEdit = async (id: number) => {
    setError(null);
    try {
      const full = await apiRequest<any>(`/api/teams/${id}`);
      setEditingId(full.id);
      setName(full.name);
      setDescription(full.description || '');
      setWorkflowType(full.workflow_type);
      setEntryAgentId(full.entry_agent ? String(full.entry_agent) : '');
      setOutputContract(full.output_contract || 'last_message');
      setOutputSchema(full.output_schema || '');
      setMemberIds((full.agents || []).map((a: any) => a.id));
      try {
        setDagConfig(full.workflow_config ? JSON.parse(full.workflow_config) : { nodes: [], edges: [] });
      } catch {
        setDagConfig({ nodes: [], edges: [] });
      }
      setMode('edit');
    } catch (err: any) {
      setError(err.message);
    }
  };

  const toggleMember = (agentId: number) => {
    if (memberIds.includes(agentId)) {
      if (String(agentId) === entryAgentId) return; // entry_agent must remain in team
      setMemberIds(memberIds.filter((id) => id !== agentId));
    } else {
      setMemberIds([...memberIds, agentId]);
    }
  };

  const moveMember = (idx: number, dir: -1 | 1) => {
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= memberIds.length) return;
    const copy = [...memberIds];
    [copy[idx], copy[nextIdx]] = [copy[nextIdx], copy[idx]];
    setMemberIds(copy);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const payload = {
        name,
        description: description || null,
        workflow_type: workflowType,
        entry_agent: entryAgentId ? Number(entryAgentId) : null,
        output_contract: outputContract,
        output_schema: outputContract === 'structured_json' && outputSchema.trim() ? outputSchema.trim() : null,
        workflow_config: workflowType === 'custom_dag' ? JSON.stringify(dagConfig) : null,
        agents: memberIds.map((id, idx) => ({ agent: id, position: idx })),
      };
      if (mode === 'create') {
        await apiRequest('/api/teams', { method: 'POST', body: JSON.stringify(payload) });
      } else if (editingId) {
        await apiRequest(`/api/teams/${editingId}`, { method: 'PATCH', body: JSON.stringify(payload) });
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
      await apiRequest(`/api/teams/${id}`, { method: 'DELETE' });
      await load();
    } catch (err: any) {
      setError(err.message);
    }
  };

  if (mode !== 'list') {
    const memberAgents = memberIds.map((id) => agents.find((a) => a.id === id)).filter(Boolean);
    return (
      <div className="max-w-4xl space-y-6">
        <PageHeader
          title={mode === 'create' ? 'Create Team' : `Update Team: ${name}`}
          subtitle="Select workflow topology, entry agent, and ordered team members."
          actions={
            <button type="button" onClick={() => setMode('list')} className={btnSecondaryClass}>
              Back to List
            </button>
          }
        />
        <ErrorBanner error={error} />
        <form onSubmit={handleSubmit} className="space-y-6">
          <div className="p-6 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Field label="Team Name" required>
                <input type="text" required value={name} onChange={(e) => setName(e.target.value)} className={inputClass} />
              </Field>
              <Field label="Workflow Type" required>
                <select value={workflowType} onChange={(e) => setWorkflowType(e.target.value as any)} className={inputClass}>
                  <option value="orchestrator">orchestrator (Lead delegates via contacts)</option>
                  <option value="sequential">sequential (Ordered step pipeline)</option>
                  <option value="router">router (Triage & handoff to specialist)</option>
                  <option value="custom_dag">custom_dag (Conditional node graph)</option>
                </select>
              </Field>
            </div>

            <Field label="Description">
              <textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} className={inputClass} />
            </Field>

            <Field
              label="Entry / Lead Agent"
              required={workflowType === 'orchestrator' || workflowType === 'router'}
              hint="Automatically included as a team member"
            >
              <select
                value={entryAgentId}
                onChange={(e) => {
                  const val = e.target.value;
                  setEntryAgentId(val);
                  if (val && !memberIds.includes(Number(val))) {
                    setMemberIds([Number(val), ...memberIds]);
                  }
                }}
                className={inputClass}
              >
                <option value="">Select entry agent...</option>
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </Field>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-[var(--border-hairline)]">
              <Field label="Team Output Contract" hint="Value forwarded when chained in a Visual Workflow">
                <select
                  value={outputContract}
                  onChange={(e) => setOutputContract(e.target.value as any)}
                  className={inputClass}
                >
                  <option value="last_message">last_message (Final step output)</option>
                  <option value="entry_agent_final">entry_agent_final (Starting agent synthesis)</option>
                  <option value="structured_json">structured_json (Validated JSON envelope)</option>
                </select>
              </Field>
              {outputContract === 'structured_json' && (
                <Field label="Output JSON Schema (Optional)">
                  <textarea
                    rows={2}
                    value={outputSchema}
                    onChange={(e) => setOutputSchema(e.target.value)}
                    placeholder='{"type":"object","properties":{"summary":{"type":"string"}}}'
                    className={`${inputClass} font-mono text-xs`}
                  />
                </Field>
              )}
            </div>
          </div>

          <div className="p-6 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] space-y-4">
            <h3 className="text-base font-semibold">Team Members ({memberIds.length})</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2 border border-[var(--border-hairline)] rounded-md p-3 max-h-60 overflow-y-auto">
                <div className="text-xs font-semibold text-[var(--text-muted)]">Available Agents</div>
                {agents.map((a) => (
                  <label key={a.id} className="flex items-center gap-2 text-sm cursor-pointer">
                    <input
                      type="checkbox"
                      checked={memberIds.includes(a.id)}
                      onChange={() => toggleMember(a.id)}
                    />
                    <span>{a.name}</span>
                  </label>
                ))}
              </div>

              <div className="space-y-2 border border-[var(--border-hairline)] rounded-md p-3">
                <div className="text-xs font-semibold text-[var(--text-muted)]">
                  Execution Order {workflowType === 'sequential' ? '(Pipeline Sequence)' : ''}
                </div>
                {memberAgents.length === 0 ? (
                  <div className="text-xs text-[var(--text-muted)]">No members selected.</div>
                ) : (
                  <div className="space-y-1.5">
                    {memberAgents.map((a: any, idx) => (
                      <div key={a.id} className="flex items-center justify-between px-3 py-1.5 rounded bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm">
                        <span className="tabular-nums">
                          {idx + 1}. {a.name}
                          {String(a.id) === entryAgentId ? ' · Entry' : ''}
                        </span>
                        <div className="flex items-center gap-1">
                          <button type="button" onClick={() => moveMember(idx, -1)} className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer">
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button type="button" onClick={() => moveMember(idx, 1)} className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer">
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>

          {workflowType === 'custom_dag' && (
            <DagEditor agents={memberAgents.length > 0 ? memberAgents : agents} value={dagConfig} onChange={setDagConfig} />
          )}

          <div className="flex items-center gap-3">
            <button type="submit" disabled={saving} className={btnPrimaryClass}>
              {saving ? 'Saving...' : mode === 'create' ? 'Create Team' : 'Save Changes'}
            </button>
            <button type="button" onClick={() => setMode('list')} className={btnSecondaryClass}>
              Cancel
            </button>
          </div>
        </form>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Teams"
        subtitle="Organize agents into orchestrator, sequential, router, or custom DAG workflows."
        actions={
          <button type="button" onClick={openCreate} className={btnPrimaryClass}>
            <Plus className="w-4 h-4" />
            <span>New Team</span>
          </button>
        }
      />

      <DataTable
        rows={rows}
        loading={loading}
        error={error}
        searchValue={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search teams..."
        getRowKey={(r) => r.id}
        emptyTitle="No teams created"
        emptyDescription="Create an agent team to start a conversation session."
        emptyAction={
          <button type="button" onClick={openCreate} className={btnPrimaryClass}>
            Create Team
          </button>
        }
        filters={
          <select
            value={workflowFilter}
            onChange={(e) => setWorkflowFilter(e.target.value)}
            className="px-3 py-2 text-sm rounded-md bg-[var(--bg-surface)] border border-[var(--border-hairline)]"
          >
            <option value="">All Workflows</option>
            <option value="orchestrator">orchestrator</option>
            <option value="sequential">sequential</option>
            <option value="router">router</option>
            <option value="custom_dag">custom_dag</option>
          </select>
        }
        columns={[
          {
            key: 'name',
            header: 'Team',
            render: (r) => (
              <div>
                <div className="font-semibold">{r.name}</div>
                {r.description && <div className="text-xs text-[var(--text-muted)]">{r.description}</div>}
              </div>
            ),
          },
          {
            key: 'workflow',
            header: 'Workflow',
            render: (r) => <span className="font-mono text-xs">{r.workflow_type}</span>,
          },
          {
            key: 'entry',
            header: 'Entry Agent',
            render: (r) => <span className="text-sm text-[var(--text-muted)]">{r.entry_agent_name || '—'}</span>,
          },
          {
            key: 'members',
            header: 'Members',
            align: 'right',
            render: (r) => <span className="font-mono tabular-nums">{r.agent_count}</span>,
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
                <button type="button" onClick={() => handleDelete(r.id)} className={btnDangerClass}>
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
