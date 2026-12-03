import React, { useCallback, useEffect, useState } from 'react';
import { Edit3, Globe, Plus, RefreshCw, Trash2, Upload } from 'lucide-react';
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

export function ToolsView() {
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [approvalFilter, setApprovalFilter] = useState('');
  const [selectedTool, setSelectedTool] = useState<any | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (search) qs.set('search', search);
      if (approvalFilter !== '') qs.set('require_approval', approvalFilter);
      setRows(await apiRequest<any[]>(`/api/tools?${qs.toString()}`));
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [search, approvalFilter]);

  useEffect(() => {
    load();
  }, [load]);

  const toggleApproval = async (t: any) => {
    await apiRequest(`/api/tools/${t.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ require_approval: !t.require_approval }),
    });
    await load();
  };

  const toggleEnabled = async (t: any) => {
    await apiRequest(`/api/tools/${t.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ is_enabled: !t.is_enabled }),
    });
    await load();
  };

  const handleResync = async () => {
    setRows(await apiRequest<any[]>('/api/tools/resync', { method: 'POST' }));
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Tools"
        subtitle="Automatically synchronized with tool modules on disk. Toggle approval gates or inspect Zod schemas."
        actions={
          <button type="button" onClick={handleResync} className={btnSecondaryClass}>
            <RefreshCw className="w-4 h-4" />
            <span>Resync Folder</span>
          </button>
        }
      />

      <DataTable
        rows={rows}
        loading={loading}
        error={error}
        searchValue={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search tools..."
        getRowKey={(r) => r.id}
        emptyTitle="No tools registered"
        emptyDescription="Add BaseTool files to the tools directory and resync."
        filters={
          <select
            value={approvalFilter}
            onChange={(e) => setApprovalFilter(e.target.value)}
            className="px-3 py-2 text-sm rounded-md bg-[var(--bg-surface)] border border-[var(--border-hairline)]"
          >
            <option value="">All Approval Modes</option>
            <option value="1">Requires Approval</option>
            <option value="0">Auto-Execute</option>
          </select>
        }
        columns={[
          {
            key: 'name',
            header: 'Tool',
            render: (r) => (
              <div>
                <button
                  type="button"
                  onClick={() => setSelectedTool(r)}
                  className="font-mono font-semibold hover:underline cursor-pointer"
                >
                  {r.name}
                </button>
                <div className="text-xs text-[var(--text-muted)] max-w-xl">{r.description}</div>
              </div>
            ),
          },
          {
            key: 'approval',
            header: 'Require Approval',
            render: (r) => (
              <button
                type="button"
                onClick={() => toggleApproval(r)}
                className="text-xs font-mono underline-offset-4 hover:underline cursor-pointer"
              >
                {r.require_approval ? 'Yes (Approval Gate)' : 'No (Automatic)'}
              </button>
            ),
          },
          {
            key: 'enabled',
            header: 'Status',
            render: (r) => (
              <button
                type="button"
                onClick={() => toggleEnabled(r)}
                className="text-xs font-mono underline-offset-4 hover:underline cursor-pointer"
              >
                {r.is_enabled ? 'Enabled' : 'Disabled'}
              </button>
            ),
          },
        ]}
      />

      {selectedTool && (
        <div className="p-5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-mono font-semibold">{selectedTool.name} — Input Schema</h3>
            <button type="button" onClick={() => setSelectedTool(null)} className={btnSecondaryClass}>
              Close
            </button>
          </div>
          <pre className="p-3 rounded bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs overflow-x-auto">
            {JSON.stringify(JSON.parse(selectedTool.inputs_schema_json || '{}'), null, 2)}
          </pre>
        </div>
      )}
    </div>
  );
}

export function SkillsView() {
  const [mode, setMode] = useState<'list' | 'create' | 'edit'>('list');
  const [editingId, setEditingId] = useState<number | null>(null);
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [instructions, setInstructions] = useState('');
  const [importUrl, setImportUrl] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = search ? `?search=${encodeURIComponent(search)}` : '';
      setRows(await apiRequest<any[]>(`/api/skills${qs}`));
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [search]);

  useEffect(() => {
    load();
  }, [load]);

  const openCreate = () => {
    setEditingId(null);
    setName('');
    setDescription('');
    setInstructions('# Workflow\n\nDescribe step-by-step instructions for agents activating this skill.');
    setError(null);
    setMode('create');
  };

  const openEdit = (r: any) => {
    setEditingId(r.id);
    setName(r.name);
    setDescription(r.description);
    setInstructions(r.instructions);
    setError(null);
    setMode('edit');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const payload = { name, description, instructions };
      if (mode === 'create') {
        await apiRequest('/api/skills', { method: 'POST', body: JSON.stringify(payload) });
      } else if (editingId) {
        await apiRequest(`/api/skills/${editingId}`, { method: 'PATCH', body: JSON.stringify(payload) });
      }
      setMode('list');
      await load();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleImportUrl = async () => {
    if (!importUrl.trim()) return;
    setError(null);
    try {
      await apiRequest('/api/skills/import-url', { method: 'POST', body: JSON.stringify({ url: importUrl.trim() }) });
      setImportUrl('');
      await load();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleUpload = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      await apiRequest('/api/skills/upload', { method: 'POST', body: fd });
      await load();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleDelete = async (id: number) => {
    await apiRequest(`/api/skills/${id}`, { method: 'DELETE' });
    await load();
  };

  if (mode !== 'list') {
    return (
      <div className="max-w-3xl">
        <PageHeader
          title={mode === 'create' ? 'Create Skill' : `Update Skill: ${name}`}
          subtitle="Skills are stored as SKILL.md bundles and loaded on-demand via use_skill."
          actions={
            <button type="button" onClick={() => setMode('list')} className={btnSecondaryClass}>
              Back to List
            </button>
          }
        />
        <ErrorBanner error={error} />
        <form onSubmit={handleSubmit} className="space-y-4 p-6 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
          <Field label="Skill Name" required>
            <input type="text" required value={name} onChange={(e) => setName(e.target.value)} className={inputClass} />
          </Field>
          <Field label="Short Description (injected at Tier 1)" required>
            <input type="text" required value={description} onChange={(e) => setDescription(e.target.value)} className={inputClass} />
          </Field>
          <Field label="SKILL.md Instructions" required>
            <textarea rows={12} required value={instructions} onChange={(e) => setInstructions(e.target.value)} className={`${inputClass} font-mono text-xs`} />
          </Field>
          <div className="flex items-center gap-3">
            <button type="submit" disabled={saving} className={btnPrimaryClass}>
              {saving ? 'Saving...' : mode === 'create' ? 'Create Skill' : 'Save Changes'}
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
        title="Skills"
        subtitle="Progressive-disclosure SKILL.md bundles with optional scripts/ and URL or archive import."
        actions={
          <div className="flex items-center gap-2">
            <label className={btnSecondaryClass}>
              <Upload className="w-4 h-4" />
              <span>Upload .md / .zip</span>
              <input
                type="file"
                accept=".md,.markdown,.zip"
                className="hidden"
                onChange={(e) => handleUpload(e.target.files?.[0])}
              />
            </label>
            <button type="button" onClick={openCreate} className={btnPrimaryClass}>
              <Plus className="w-4 h-4" />
              <span>New Skill</span>
            </button>
          </div>
        }
      />

      <div className="flex flex-wrap items-center gap-2 p-4 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        <Globe className="w-4 h-4 text-[var(--text-muted)]" />
        <input
          type="url"
          value={importUrl}
          onChange={(e) => setImportUrl(e.target.value)}
          placeholder="Import SKILL.md from URL (https://...)"
          className="flex-1 min-w-[240px] px-3 py-1.5 text-sm rounded bg-[var(--bg-canvas)] border border-[var(--border-hairline)] font-mono"
        />
        <button type="button" onClick={handleImportUrl} className={btnSecondaryClass}>
          Import URL
        </button>
      </div>

      <DataTable
        rows={rows}
        loading={loading}
        error={error}
        searchValue={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search skills..."
        getRowKey={(r) => r.id}
        emptyTitle="No skills added"
        emptyDescription="Create a skill in Markdown, upload a .zip bundle, or import a SKILL.md from a URL."
        emptyAction={
          <button type="button" onClick={openCreate} className={btnPrimaryClass}>
            Create Skill
          </button>
        }
        columns={[
          {
            key: 'name',
            header: 'Skill',
            render: (r) => (
              <div>
                <div className="font-semibold">{r.name}</div>
                <div className="text-xs text-[var(--text-muted)]">{r.description}</div>
              </div>
            ),
          },
          {
            key: 'scripts',
            header: 'Bundle',
            render: (r) => (
              <span className="text-xs font-mono text-[var(--text-muted)]">
                {r.slug} · {r.has_scripts ? `${r.files?.scripts?.length || 1} script(s)` : 'Markdown only'}
              </span>
            ),
          },
          {
            key: 'actions',
            header: 'Actions',
            align: 'right',
            render: (r) => (
              <div className="flex items-center justify-end gap-2">
                <button type="button" onClick={() => openEdit(r)} className={btnSecondaryClass}>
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

export function McpsView() {
  const [mode, setMode] = useState<'list' | 'create' | 'edit'>('list');
  const [editingId, setEditingId] = useState<number | null>(null);
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [syncMessage, setSyncMessage] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [transport, setTransport] = useState<'stdio' | 'streamable_http' | 'sse'>('stdio');
  const [command, setCommand] = useState('');
  const [argsJson, setArgsJson] = useState('[]');
  const [envJson, setEnvJson] = useState('{}');
  const [url, setUrl] = useState('');
  const [headersJson, setHeadersJson] = useState('{}');
  const [isEnabled, setIsEnabled] = useState(true);
  const [requireApproval, setRequireApproval] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = search ? `?search=${encodeURIComponent(search)}` : '';
      setRows(await apiRequest<any[]>(`/api/mcps${qs}`));
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [search]);

  useEffect(() => {
    load();
  }, [load]);

  const openCreate = () => {
    setEditingId(null);
    setName('');
    setDescription('');
    setTransport('stdio');
    setCommand('npx');
    setArgsJson('["-y", "@modelcontextprotocol/server-everything"]');
    setEnvJson('{}');
    setUrl('');
    setHeadersJson('{}');
    setIsEnabled(true);
    setRequireApproval(false);
    setError(null);
    setMode('create');
  };

  const openEdit = (r: any) => {
    setEditingId(r.id);
    setName(r.name);
    setDescription(r.description || '');
    setTransport(r.transport);
    setCommand(r.command || '');
    setArgsJson(JSON.stringify(r.args || [], null, 2));
    setEnvJson(JSON.stringify(r.env || {}, null, 2));
    setUrl(r.url || '');
    setHeadersJson(JSON.stringify(r.headers || {}, null, 2));
    setIsEnabled(Boolean(r.is_enabled));
    setRequireApproval(Boolean(r.require_approval));
    setError(null);
    setMode('edit');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const payload = {
        name,
        description: description || null,
        transport,
        command: transport === 'stdio' ? command : null,
        args: transport === 'stdio' ? JSON.parse(argsJson || '[]') : [],
        env: transport === 'stdio' ? JSON.parse(envJson || '{}') : {},
        url: transport !== 'stdio' ? url : null,
        headers: transport !== 'stdio' ? JSON.parse(headersJson || '{}') : {},
        is_enabled: isEnabled,
        require_approval: requireApproval,
      };
      if (mode === 'create') {
        await apiRequest('/api/mcps', { method: 'POST', body: JSON.stringify(payload) });
      } else if (editingId) {
        await apiRequest(`/api/mcps/${editingId}`, { method: 'PATCH', body: JSON.stringify(payload) });
      }
      setMode('list');
      await load();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleSync = async (r: any) => {
    setSyncMessage(null);
    setError(null);
    try {
      const res = await apiRequest<{ tools: any[] }>(`/api/mcps/${r.id}/sync`, { method: 'POST' });
      setSyncMessage(`Synced ${res.tools.length} tool(s) from "${r.name}".`);
      await load();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleDelete = async (id: number) => {
    await apiRequest(`/api/mcps/${id}`, { method: 'DELETE' });
    await load();
  };

  if (mode !== 'list') {
    return (
      <div className="max-w-2xl">
        <PageHeader
          title={mode === 'create' ? 'Create MCP Server' : `Update MCP: ${name}`}
          subtitle="Connect local stdio commands or remote Streamable HTTP / SSE MCP servers."
          actions={
            <button type="button" onClick={() => setMode('list')} className={btnSecondaryClass}>
              Back to List
            </button>
          }
        />
        <ErrorBanner error={error} />
        <form onSubmit={handleSubmit} className="space-y-4 p-6 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Field label="MCP Name (used as tool prefix)" required>
              <input type="text" required value={name} onChange={(e) => setName(e.target.value)} className={`${inputClass} font-mono`} />
            </Field>
            <Field label="Transport" required>
              <select value={transport} onChange={(e) => setTransport(e.target.value as any)} className={inputClass}>
                <option value="stdio">stdio (Local Process)</option>
                <option value="streamable_http">streamable_http (Remote)</option>
                <option value="sse">sse (Remote Legacy)</option>
              </select>
            </Field>
          </div>
          <Field label="Description">
            <input type="text" value={description} onChange={(e) => setDescription(e.target.value)} className={inputClass} />
          </Field>

          {transport === 'stdio' ? (
            <>
              <Field label="Command" required>
                <input type="text" required value={command} onChange={(e) => setCommand(e.target.value)} className={`${inputClass} font-mono`} />
              </Field>
              <Field label="Args (JSON Array)">
                <textarea rows={2} value={argsJson} onChange={(e) => setArgsJson(e.target.value)} className={`${inputClass} font-mono text-xs`} />
              </Field>
              <Field label="Environment Variables (JSON Object)">
                <textarea rows={2} value={envJson} onChange={(e) => setEnvJson(e.target.value)} className={`${inputClass} font-mono text-xs`} />
              </Field>
            </>
          ) : (
            <>
              <Field label="Server URL" required>
                <input type="url" required value={url} onChange={(e) => setUrl(e.target.value)} className={`${inputClass} font-mono`} />
              </Field>
              <Field label="Headers (JSON Object)">
                <textarea rows={3} value={headersJson} onChange={(e) => setHeadersJson(e.target.value)} className={`${inputClass} font-mono text-xs`} />
              </Field>
            </>
          )}

          <div className="flex flex-wrap gap-6 pt-1 text-sm">
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={isEnabled} onChange={(e) => setIsEnabled(e.target.checked)} />
              <span>Enabled</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={requireApproval} onChange={(e) => setRequireApproval(e.target.checked)} />
              <span>Require Approval for MCP Tool Calls</span>
            </label>
          </div>

          <div className="flex items-center gap-3 pt-2">
            <button type="submit" disabled={saving} className={btnPrimaryClass}>
              {saving ? 'Saving...' : mode === 'create' ? 'Create MCP' : 'Save Changes'}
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
        title="MCP Servers"
        subtitle="Configure local and cloud Model Context Protocol servers with lazy connection pooling."
        actions={
          <button type="button" onClick={openCreate} className={btnPrimaryClass}>
            <Plus className="w-4 h-4" />
            <span>New MCP</span>
          </button>
        }
      />

      {syncMessage && (
        <div className="p-3 rounded-md border border-emerald-700/60 bg-emerald-950/20 text-emerald-400 text-sm">
          {syncMessage}
        </div>
      )}

      <DataTable
        rows={rows}
        loading={loading}
        error={error}
        searchValue={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search MCPs..."
        getRowKey={(r) => r.id}
        emptyTitle="No MCP servers configured"
        emptyDescription="Add a local stdio or remote Streamable HTTP / SSE MCP server."
        emptyAction={
          <button type="button" onClick={openCreate} className={btnPrimaryClass}>
            Create MCP
          </button>
        }
        columns={[
          {
            key: 'name',
            header: 'MCP',
            render: (r) => (
              <div>
                <div className="font-semibold">{r.name}</div>
                <div className="text-xs text-[var(--text-muted)] font-mono">
                  {r.transport === 'stdio' ? `${r.command} ${(r.args || []).join(' ')}` : r.url}
                </div>
              </div>
            ),
          },
          {
            key: 'transport',
            header: 'Transport',
            render: (r) => <span className="font-mono text-xs">{r.transport}</span>,
          },
          {
            key: 'tools',
            header: 'Cached Tools',
            align: 'right',
            render: (r) => <span className="font-mono tabular-nums">{(r.cached_tools || []).length}</span>,
          },
          {
            key: 'actions',
            header: 'Actions',
            align: 'right',
            render: (r) => (
              <div className="flex items-center justify-end gap-2">
                <button type="button" onClick={() => handleSync(r)} className={btnSecondaryClass}>
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Test & Sync</span>
                </button>
                <button type="button" onClick={() => openEdit(r)} className={btnSecondaryClass}>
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
