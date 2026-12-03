import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Edit3,
  MessageSquare,
  Plus,
  Send,
  Square,
  Trash2,
} from 'lucide-react';
import { apiRequest, streamSessionRun } from '../api.ts';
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

type Mode = 'list' | 'create' | 'edit' | 'chat';

export function SessionsView() {
  const [mode, setMode] = useState<Mode>('list');
  const [editingId, setEditingId] = useState<number | null>(null);
  const [activeSession, setActiveSession] = useState<any | null>(null);
  const [rows, setRows] = useState<any[]>([]);
  const [teams, setTeams] = useState<any[]>([]);
  const [workflows, setWorkflows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [teamFilter, setTeamFilter] = useState('');

  // Form
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [targetType, setTargetType] = useState<'team' | 'workflow'>('team');
  const [teamId, setTeamId] = useState<string>('');
  const [workflowId, setWorkflowId] = useState<string>('');
  const [saving, setSaving] = useState(false);

  // Chat streaming state
  const [messages, setMessages] = useState<any[]>([]);
  const [promptInput, setPromptInput] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [activeAgentName, setActiveAgentName] = useState<string | null>(null);
  const [traceSteps, setTraceSteps] = useState<string[]>([]);
  const [approvalNotes, setApprovalNotes] = useState<Record<number, string>>({});
  const [expandedReasoning, setExpandedReasoning] = useState<Record<number, boolean>>({});
  const abortRef = useRef<AbortController | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const loadList = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (search) qs.set('search', search);
      if (teamFilter) qs.set('team', teamFilter);
      const [sessionsData, teamsData, workflowsData] = await Promise.all([
        apiRequest<any[]>(`/api/sessions?${qs.toString()}`),
        apiRequest<any[]>('/api/teams'),
        apiRequest<any[]>('/api/workflows'),
      ]);
      setRows(sessionsData);
      setTeams(teamsData);
      setWorkflows(workflowsData);
      if (!teamId && teamsData[0]) setTeamId(String(teamsData[0].id));
      if (!workflowId && workflowsData[0]) setWorkflowId(String(workflowsData[0].id));
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [search, teamFilter, teamId, workflowId]);

  useEffect(() => {
    loadList();
  }, [loadList]);

  const loadSessionChat = useCallback(async (sessionId: number) => {
    const full = await apiRequest<any>(`/api/sessions/${sessionId}`);
    setActiveSession(full);
    setMessages(full.messages || []);
    setMode('chat');
    setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: 'smooth' }), 40);
  }, []);

  const openCreate = () => {
    setEditingId(null);
    setTitle('');
    setDescription('');
    setTargetType('team');
    setTeamId(teams[0] ? String(teams[0].id) : '');
    setWorkflowId(workflows[0] ? String(workflows[0].id) : '');
    setError(null);
    setMode('create');
  };

  const openEdit = (r: any) => {
    setEditingId(r.id);
    setTitle(r.title);
    setDescription(r.description || '');
    if (r.workflow) {
      setTargetType('workflow');
      setWorkflowId(String(r.workflow));
      setTeamId(teams[0] ? String(teams[0].id) : '');
    } else {
      setTargetType('team');
      setTeamId(r.team ? String(r.team) : '');
      setWorkflowId(workflows[0] ? String(workflows[0].id) : '');
    }
    setError(null);
    setMode('edit');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const payload =
        targetType === 'workflow'
          ? { title, description: description || null, team: null, workflow: Number(workflowId) }
          : { title, description: description || null, team: Number(teamId), workflow: null };
      if (mode === 'create') {
        const created = await apiRequest<any>('/api/sessions', { method: 'POST', body: JSON.stringify(payload) });
        await loadList();
        await loadSessionChat(created.id);
      } else if (editingId) {
        await apiRequest(`/api/sessions/${editingId}`, { method: 'PATCH', body: JSON.stringify(payload) });
        setMode('list');
        await loadList();
      }
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: number) => {
    await apiRequest(`/api/sessions/${id}`, { method: 'DELETE' });
    await loadList();
  };

  const handleSendPrompt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeSession || !promptInput.trim() || isStreaming) return;

    const userText = promptInput.trim();
    setPromptInput('');
    setError(null);
    setIsStreaming(true);
    setTraceSteps([]);

    const tempUserId = -Date.now();
    setMessages((prev) => [
      ...prev,
      { id: tempUserId, role: 'user', name: 'user', content: userText, status: 'completed' },
    ]);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      await streamSessionRun(
        activeSession.id,
        userText,
        {
          onEvent: (event, data) => {
            if (event === 'run_started') {
              setActiveAgentName(data.entryAgent);
              setTraceSteps([data.entryAgent]);
            } else if (event === 'node_started') {
              const label = data.label || data.workflowNodeId;
              setActiveAgentName(label);
              setTraceSteps((prev) => [...prev, label]);
            } else if (event === 'loop_iteration') {
              setTraceSteps((prev) => [...prev, `Loop ${data.iteration}/${data.maxIterations}`]);
            } else if (event === 'agent_handoff') {
              setActiveAgentName(data.toAgent);
              setTraceSteps((prev) => [...prev, data.toAgent]);
            } else if (event === 'reasoning_delta') {
              setActiveAgentName(data.agentName);
              setMessages((prev) => {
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
              setActiveAgentName(data.agentName);
              setMessages((prev) => {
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
            } else if (event === 'tool_call') {
              setTraceSteps((prev) => [...prev, data.toolName]);
            } else if (event === 'approval_required') {
              setMessages((prev) => {
                const exists = prev.find((m) => m.id === data.messageId);
                const row = {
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
              setMessages((prev) => {
                const exists = prev.find((m) => m.id === data.messageId);
                const row = {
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
              setError(data.message || 'Execution error');
            }
          },
          onError: (err) => setError(err.message),
          onClose: async () => {
            setIsStreaming(false);
            setActiveAgentName(null);
            // Reload persisted messages cleanly from DB
            try {
              const refreshed = await apiRequest<any>(`/api/sessions/${activeSession.id}`);
              setMessages(refreshed.messages || []);
            } catch {
              // ignore
            }
          },
        },
        controller.signal,
      );
    } catch (err: any) {
      setError(err.message);
      setIsStreaming(false);
    }
  };

  const handleStop = async () => {
    if (!activeSession) return;
    await apiRequest(`/api/sessions/${activeSession.id}/stop`, { method: 'POST' });
    abortRef.current?.abort();
    setIsStreaming(false);
  };

  const handleApproval = async (messageId: number, approved: boolean) => {
    if (!activeSession) return;
    const note = approvalNotes[messageId] || '';
    try {
      await apiRequest(`/api/sessions/${activeSession.id}/messages/${messageId}/approve`, {
        method: 'POST',
        body: JSON.stringify({ approved, note: note.trim() || undefined }),
      });
      setMessages((prev) =>
        prev.map((m) =>
          m.id === messageId ? { ...m, status: approved ? 'approved' : 'rejected', approval_note: note } : m,
        ),
      );
    } catch (err: any) {
      setError(err.message);
    }
  };

  if (mode === 'create' || mode === 'edit') {
    const canSave = targetType === 'workflow' ? Boolean(workflowId) : Boolean(teamId);
    return (
      <div className="max-w-xl">
        <PageHeader
          title={mode === 'create' ? 'Create Session' : 'Update Session'}
          subtitle="Bind a session to an Agent Team or a saved Visual Workflow."
          actions={
            <button type="button" onClick={() => setMode('list')} className={btnSecondaryClass}>
              Back to List
            </button>
          }
        />
        <ErrorBanner error={error} />
        <form onSubmit={handleSubmit} className="space-y-4 p-6 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
          <Field label="Session Title" required>
            <input type="text" required value={title} onChange={(e) => setTitle(e.target.value)} className={inputClass} />
          </Field>

          <Field label="Execution Target">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setTargetType('team')}
                className={`px-3 py-2 text-xs font-semibold rounded border cursor-pointer ${
                  targetType === 'team'
                    ? 'bg-[var(--accent-bg)] text-[var(--accent-fg)] border-transparent'
                    : 'border-[var(--border-hairline)] text-[var(--text-muted)]'
                }`}
              >
                Agent Team
              </button>
              <button
                type="button"
                onClick={() => setTargetType('workflow')}
                className={`px-3 py-2 text-xs font-semibold rounded border cursor-pointer ${
                  targetType === 'workflow'
                    ? 'bg-[var(--accent-bg)] text-[var(--accent-fg)] border-transparent'
                    : 'border-[var(--border-hairline)] text-[var(--text-muted)]'
                }`}
              >
                Saved Workflow
              </button>
            </div>
          </Field>

          {targetType === 'team' ? (
            <Field label="Agent Team" required>
              <select required value={teamId} onChange={(e) => setTeamId(e.target.value)} className={inputClass}>
                {teams.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} ({t.workflow_type})
                  </option>
                ))}
              </select>
            </Field>
          ) : (
            <Field label="Saved Visual Workflow" required>
              <select required value={workflowId} onChange={(e) => setWorkflowId(e.target.value)} className={inputClass}>
                {workflows.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name} (v{w.version || 1})
                  </option>
                ))}
              </select>
            </Field>
          )}

          <Field label="Description">
            <textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} className={inputClass} />
          </Field>
          <div className="flex items-center gap-3 pt-2">
            <button type="submit" disabled={saving || !canSave} className={btnPrimaryClass}>
              {saving ? 'Saving...' : mode === 'create' ? 'Start Session' : 'Save Changes'}
            </button>
            <button type="button" onClick={() => setMode('list')} className={btnSecondaryClass}>
              Cancel
            </button>
          </div>
        </form>
      </div>
    );
  }

  if (mode === 'chat' && activeSession) {
    const totalTokens = messages.reduce(
      (sum, m) => sum + Number(m.prompt_tokens || 0) + Number(m.completion_tokens || 0),
      0,
    );
    const targetSubtitle = activeSession.workflow_name
      ? `Visual Workflow: ${activeSession.workflow_name}`
      : `Team: ${activeSession.team_name} · Workflow: ${activeSession.workflow_type}`;

    return (
      <div className="flex flex-col h-[calc(100vh-116px)] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-3 border-b border-[var(--border-hairline)]">
          <div>
            <h1 className="text-xl font-bold">{activeSession.title}</h1>
            <div className="text-xs text-[var(--text-muted)] tabular-nums">
              {targetSubtitle}
              {totalTokens > 0 ? ` · ${totalTokens.toLocaleString()} tokens` : ''}
              {activeAgentName ? ` · Active: ${activeAgentName}` : ''}
            </div>
            {traceSteps.length > 0 && (
              <div className="text-xs text-[var(--text-muted)] font-mono mt-1">
                Trace: {traceSteps.join(' → ')}
              </div>
            )}
          </div>
          <div className="flex items-center gap-2">
            {isStreaming && (
              <button type="button" onClick={handleStop} className={btnDangerClass}>
                <Square className="w-3.5 h-3.5" />
                <span>Stop Generation</span>
              </button>
            )}
            <button type="button" onClick={() => setMode('list')} className={btnSecondaryClass}>
              All Sessions
            </button>
          </div>
        </div>

        <ErrorBanner error={error} />

        {/* Message Stream */}
        <div className="flex-1 overflow-y-auto space-y-4 pr-1">
          {messages.length === 0 ? (
            <div className="p-8 text-center border border-[var(--border-hairline)] rounded-md bg-[var(--bg-surface)] text-sm text-[var(--text-muted)]">
              Send a message below to start "{activeSession.workflow_name || activeSession.team_name}".
            </div>
          ) : (
            messages.map((m) => {
              const isUser = m.role === 'user';
              const isTool = m.role === 'tool';
              const showReasoning = Boolean(expandedReasoning[m.id]);

              if (isTool) {
                return (
                  <div
                    key={m.id}
                    className="p-4 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/50 space-y-2.5 text-sm"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
                      <span className="font-mono font-semibold text-[var(--text-primary)]">
                        Tool: {m.name}
                      </span>
                      <span>
                        {m.called_by ? `Called by ${m.called_by} · ` : ''}
                        {m.status}
                      </span>
                    </div>

                    {m.content && (
                      <pre className="p-3 rounded bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs whitespace-pre-wrap overflow-x-auto max-h-60">
                        {m.content}
                      </pre>
                    )}

                    {m.approval_note && (
                      <div className="text-xs text-[var(--text-muted)]">
                        Injected note: {m.approval_note}
                      </div>
                    )}

                    {m.status === 'pending_approval' && (
                      <div className="pt-2 border-t border-[var(--border-hairline)] space-y-2.5">
                        <div className="text-xs font-semibold">
                          Approval Required — Execution paused before running "{m.name}".
                        </div>
                        <input
                          type="text"
                          value={approvalNotes[m.id] || ''}
                          onChange={(e) =>
                            setApprovalNotes((prev) => ({ ...prev, [m.id]: e.target.value }))
                          }
                          placeholder="Optional note to inject back into the tool message for the calling agent..."
                          className={inputClass}
                        />
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleApproval(m.id, true)}
                            className={btnPrimaryClass}
                          >
                            Approve & Execute
                          </button>
                          <button
                            type="button"
                            onClick={() => handleApproval(m.id, false)}
                            className={btnDangerClass}
                          >
                            Reject
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              }

              return (
                <div
                  key={m.id}
                  className={`p-4 rounded-md border border-[var(--border-hairline)] space-y-2 ${
                    isUser ? 'bg-[var(--bg-subtle)]/60 ml-8' : 'bg-[var(--bg-surface)] mr-8'
                  }`}
                >
                  <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
                    <span className="font-semibold text-[var(--text-primary)]">
                      {isUser ? 'You' : m.name}
                      {m.called_by ? ` (for ${m.called_by})` : ''}
                      {m.workflow_node_id ? ` · ${m.workflow_node_id}` : ''}
                      {m.loop_iteration ? ` · iter ${m.loop_iteration}` : ''}
                    </span>
                    <span className="font-mono tabular-nums">
                      {m.status === 'streaming' ? 'Streaming...' : m.completion_tokens ? `${m.completion_tokens} tok` : ''}
                    </span>
                  </div>

                  {m.reasoning && (
                    <div className="border border-[var(--border-hairline)] rounded bg-[var(--bg-canvas)]">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedReasoning((prev) => ({ ...prev, [m.id]: !prev[m.id] }))
                        }
                        className="w-full flex items-center gap-1.5 px-3 py-1.5 text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                      >
                        {showReasoning ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                        <span>Reasoning Trace</span>
                      </button>
                      {showReasoning && (
                        <div className="px-3 pb-3 text-xs text-[var(--text-muted)] whitespace-pre-wrap border-t border-[var(--border-hairline)] pt-2">
                          {m.reasoning}
                        </div>
                      )}
                    </div>
                  )}

                  {m.content && <div className="text-sm leading-relaxed whitespace-pre-wrap">{m.content}</div>}

                  {m.tool_calls && (
                    <div className="text-xs font-mono text-[var(--text-muted)]">
                      Requested tools: {(JSON.parse(m.tool_calls) as any[]).map((tc) => tc.name).join(', ')}
                    </div>
                  )}
                </div>
              );
            })
          )}
          <div ref={bottomRef} />
        </div>

        {/* Prompt Composer */}
        <form
          onSubmit={handleSendPrompt}
          className="flex items-end gap-3 pt-3 border-t border-[var(--border-hairline)]"
        >
          <textarea
            rows={2}
            value={promptInput}
            onChange={(e) => setPromptInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSendPrompt(e);
              }
            }}
            placeholder="Message your agent team... (Enter to send, Shift+Enter for newline)"
            className={inputClass}
          />
          <button type="submit" disabled={isStreaming || !promptInput.trim()} className={btnPrimaryClass}>
            <Send className="w-4 h-4" />
            <span>{isStreaming ? 'Running...' : 'Send'}</span>
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Sessions"
        subtitle="Converse with agent teams in real time, inspect tool calls, and approve sensitive operations."
        actions={
          <button type="button" onClick={openCreate} className={btnPrimaryClass}>
            <Plus className="w-4 h-4" />
            <span>New Session</span>
          </button>
        }
      />

      <DataTable
        rows={rows}
        loading={loading}
        error={error}
        searchValue={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search sessions..."
        getRowKey={(r) => r.id}
        emptyTitle="No sessions yet"
        emptyDescription="Create a session bound to an agent team to start running workflows."
        emptyAction={
          <button type="button" onClick={openCreate} className={btnPrimaryClass}>
            Create Session
          </button>
        }
        filters={
          <select
            value={teamFilter}
            onChange={(e) => setTeamFilter(e.target.value)}
            className="px-3 py-2 text-sm rounded-md bg-[var(--bg-surface)] border border-[var(--border-hairline)]"
          >
            <option value="">All Teams</option>
            {teams.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        }
        columns={[
          {
            key: 'title',
            header: 'Session',
            render: (r) => (
              <div>
                <button
                  type="button"
                  onClick={() => loadSessionChat(r.id)}
                  className="font-semibold hover:underline cursor-pointer text-left"
                >
                  {r.title}
                </button>
                {r.description && <div className="text-xs text-[var(--text-muted)]">{r.description}</div>}
              </div>
            ),
          },
          {
            key: 'team',
            header: 'Target',
            render: (r) =>
              r.workflow_name ? (
                <span className="text-xs text-[var(--text-muted)]">
                  Visual Flow: <span className="text-[var(--text-primary)] font-semibold">{r.workflow_name}</span>
                </span>
              ) : (
                <span className="text-xs text-[var(--text-muted)]">
                  {r.team_name} · <span className="font-mono">{r.workflow_type}</span>
                </span>
              ),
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
                <button type="button" onClick={() => loadSessionChat(r.id)} className={btnPrimaryClass}>
                  <MessageSquare className="w-3.5 h-3.5" />
                  <span>Open Chat</span>
                </button>
                <button type="button" onClick={() => openEdit(r)} className={btnSecondaryClass}>
                  <Edit3 className="w-3.5 h-3.5" />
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
