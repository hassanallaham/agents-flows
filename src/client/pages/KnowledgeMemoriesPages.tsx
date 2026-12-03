import React, { useCallback, useEffect, useState } from 'react';
import { Edit3, Globe, Plus, Trash2, Upload } from 'lucide-react';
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

export function MemoriesView() {
  const [mode, setMode] = useState<'list' | 'create' | 'edit'>('list');
  const [editingId, setEditingId] = useState<number | null>(null);
  const [rows, setRows] = useState<any[]>([]);
  const [agents, setAgents] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [agentFilter, setAgentFilter] = useState('');

  const [agentId, setAgentId] = useState('');
  const [category, setCategory] = useState('');
  const [tagsText, setTagsText] = useState('');
  const [memory, setMemory] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (search) qs.set('search', search);
      if (agentFilter) qs.set('agent', agentFilter);
      const [mems, ags] = await Promise.all([
        apiRequest<any[]>(`/api/memories?${qs.toString()}`),
        apiRequest<any[]>('/api/agents'),
      ]);
      setRows(mems);
      setAgents(ags);
      if (!agentId && ags[0]) setAgentId(String(ags[0].id));
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [search, agentFilter, agentId]);

  useEffect(() => {
    load();
  }, [load]);

  const openCreate = () => {
    setEditingId(null);
    setAgentId(agents[0] ? String(agents[0].id) : '');
    setCategory('');
    setTagsText('');
    setMemory('');
    setError(null);
    setMode('create');
  };

  const openEdit = (r: any) => {
    setEditingId(r.id);
    setAgentId(String(r.agent));
    setCategory(r.category || '');
    setTagsText((r.tags || []).join(', '));
    setMemory(r.memory);
    setError(null);
    setMode('edit');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const tags = tagsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const payload = {
        agent: Number(agentId),
        category: category || null,
        tags,
        memory,
      };
      if (mode === 'create') {
        await apiRequest('/api/memories', { method: 'POST', body: JSON.stringify(payload) });
      } else if (editingId) {
        await apiRequest(`/api/memories/${editingId}`, { method: 'PATCH', body: JSON.stringify(payload) });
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
    await apiRequest(`/api/memories/${id}`, { method: 'DELETE' });
    await load();
  };

  if (mode !== 'list') {
    return (
      <div className="max-w-2xl">
        <PageHeader
          title={mode === 'create' ? 'Create Memory' : 'Update Memory'}
          subtitle="Persistent per-agent facts managed by humans or memories_agent."
          actions={
            <button type="button" onClick={() => setMode('list')} className={btnSecondaryClass}>
              Back to List
            </button>
          }
        />
        <ErrorBanner error={error} />
        <form onSubmit={handleSubmit} className="space-y-4 p-6 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
          <Field label="Owner Agent" required>
            <select required value={agentId} onChange={(e) => setAgentId(e.target.value)} className={inputClass}>
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </Field>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Field label="Category">
              <input type="text" value={category} onChange={(e) => setCategory(e.target.value)} className={inputClass} />
            </Field>
            <Field label="Tags (comma separated)">
              <input type="text" value={tagsText} onChange={(e) => setTagsText(e.target.value)} className={inputClass} />
            </Field>
          </div>
          <Field label="Memory Text" required>
            <textarea rows={4} required value={memory} onChange={(e) => setMemory(e.target.value)} className={inputClass} />
          </Field>
          <div className="flex items-center gap-3">
            <button type="submit" disabled={saving} className={btnPrimaryClass}>
              {saving ? 'Saving...' : mode === 'create' ? 'Save Memory' : 'Update Memory'}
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
        title="Agent Memories"
        subtitle="Browse, search, and edit memories stored per agent."
        actions={
          <button type="button" onClick={openCreate} className={btnPrimaryClass}>
            <Plus className="w-4 h-4" />
            <span>New Memory</span>
          </button>
        }
      />
      <DataTable
        rows={rows}
        loading={loading}
        error={error}
        searchValue={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search memory text..."
        getRowKey={(r) => r.id}
        emptyTitle="No memories stored"
        emptyDescription="Agents save memories via remind_me or direct memory tools."
        emptyAction={
          <button type="button" onClick={openCreate} className={btnPrimaryClass}>
            Add Memory
          </button>
        }
        filters={
          <select
            value={agentFilter}
            onChange={(e) => setAgentFilter(e.target.value)}
            className="px-3 py-2 text-sm rounded-md bg-[var(--bg-surface)] border border-[var(--border-hairline)]"
          >
            <option value="">All Agents</option>
            {agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        }
        columns={[
          {
            key: 'agent',
            header: 'Agent',
            render: (r) => <span className="font-semibold">{r.agent_name}</span>,
          },
          {
            key: 'memory',
            header: 'Memory',
            render: (r) => (
              <div>
                <div className="text-sm">{r.memory}</div>
                <div className="text-xs text-[var(--text-muted)]">
                  {[r.category, ...(r.tags || [])].filter(Boolean).join(' · ')}
                </div>
              </div>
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

export function KbCategoriesView() {
  const [mode, setMode] = useState<'list' | 'create' | 'edit'>('list');
  const [editingId, setEditingId] = useState<number | null>(null);
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [parent, setParent] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = search ? `?search=${encodeURIComponent(search)}` : '';
      setRows(await apiRequest<any[]>(`/api/kb/categories${qs}`));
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
    setParent('');
    setError(null);
    setMode('create');
  };

  const openEdit = (r: any) => {
    setEditingId(r.id);
    setName(r.name);
    setDescription(r.description || '');
    setParent(r.parent ? String(r.parent) : '');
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
        parent: parent ? Number(parent) : null,
      };
      if (mode === 'create') {
        await apiRequest('/api/kb/categories', { method: 'POST', body: JSON.stringify(payload) });
      } else if (editingId) {
        await apiRequest(`/api/kb/categories/${editingId}`, { method: 'PATCH', body: JSON.stringify(payload) });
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
      await apiRequest(`/api/kb/categories/${id}`, { method: 'DELETE' });
      await load();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const nameMap = new Map(rows.map((r) => [r.id, r.name]));

  if (mode !== 'list') {
    return (
      <div className="max-w-xl">
        <PageHeader
          title={mode === 'create' ? 'Create Category' : 'Update Category'}
          subtitle="Hierarchical taxonomy with cycle and branch-uniqueness enforcement."
          actions={
            <button type="button" onClick={() => setMode('list')} className={btnSecondaryClass}>
              Back to List
            </button>
          }
        />
        <ErrorBanner error={error} />
        <form onSubmit={handleSubmit} className="space-y-4 p-6 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
          <Field label="Category Name" required>
            <input type="text" required value={name} onChange={(e) => setName(e.target.value)} className={inputClass} />
          </Field>
          <Field label="Parent Category">
            <select value={parent} onChange={(e) => setParent(e.target.value)} className={inputClass}>
              <option value="">None (Root Category)</option>
              {rows
                .filter((r) => r.id !== editingId)
                .map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
            </select>
          </Field>
          <Field label="Description">
            <textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} className={inputClass} />
          </Field>
          <div className="flex items-center gap-3">
            <button type="submit" disabled={saving} className={btnPrimaryClass}>
              {saving ? 'Saving...' : mode === 'create' ? 'Create Category' : 'Save Changes'}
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
        title="Knowledge Base Categories"
        subtitle="Organize Knowledge Base articles into branched hierarchical categories."
        actions={
          <button type="button" onClick={openCreate} className={btnPrimaryClass}>
            <Plus className="w-4 h-4" />
            <span>New Category</span>
          </button>
        }
      />
      <DataTable
        rows={rows}
        loading={loading}
        error={error}
        searchValue={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search categories..."
        getRowKey={(r) => r.id}
        emptyTitle="No categories yet"
        emptyDescription="Create root or nested categories to organize your Markdown articles."
        emptyAction={
          <button type="button" onClick={openCreate} className={btnPrimaryClass}>
            Create Category
          </button>
        }
        columns={[
          {
            key: 'name',
            header: 'Category',
            render: (r) => (
              <div>
                <div className="font-semibold">{r.name}</div>
                {r.description && <div className="text-xs text-[var(--text-muted)]">{r.description}</div>}
              </div>
            ),
          },
          {
            key: 'parent',
            header: 'Parent Branch',
            render: (r) => <span className="text-sm text-[var(--text-muted)]">{r.parent ? nameMap.get(r.parent) || `#${r.parent}` : 'Root'}</span>,
          },
          {
            key: 'actions',
            header: 'Actions',
            align: 'right',
            render: (r) => (
              <div className="flex items-center justify-end gap-2">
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

export function KbTagsView() {
  const [mode, setMode] = useState<'list' | 'create' | 'edit'>('list');
  const [editingId, setEditingId] = useState<number | null>(null);
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = search ? `?search=${encodeURIComponent(search)}` : '';
      setRows(await apiRequest<any[]>(`/api/kb/tags${qs}`));
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [search]);

  useEffect(() => {
    load();
  }, [load]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const payload = { name, description: description || null };
      if (mode === 'create') {
        await apiRequest('/api/kb/tags', { method: 'POST', body: JSON.stringify(payload) });
      } else if (editingId) {
        await apiRequest(`/api/kb/tags/${editingId}`, { method: 'PATCH', body: JSON.stringify(payload) });
      }
      setMode('list');
      await load();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  if (mode !== 'list') {
    return (
      <div className="max-w-xl">
        <PageHeader
          title={mode === 'create' ? 'Create Tag' : 'Update Tag'}
          actions={
            <button type="button" onClick={() => setMode('list')} className={btnSecondaryClass}>
              Back to List
            </button>
          }
        />
        <ErrorBanner error={error} />
        <form onSubmit={handleSubmit} className="space-y-4 p-6 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
          <Field label="Tag Name" required>
            <input type="text" required value={name} onChange={(e) => setName(e.target.value)} className={inputClass} />
          </Field>
          <Field label="Description">
            <textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} className={inputClass} />
          </Field>
          <button type="submit" disabled={saving} className={btnPrimaryClass}>
            {saving ? 'Saving...' : 'Save Tag'}
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Knowledge Base Tags"
        subtitle="Cross-cutting labels for Knowledge Base articles."
        actions={
          <button
            type="button"
            onClick={() => {
              setEditingId(null);
              setName('');
              setDescription('');
              setMode('create');
            }}
            className={btnPrimaryClass}
          >
            <Plus className="w-4 h-4" />
            <span>New Tag</span>
          </button>
        }
      />
      <DataTable
        rows={rows}
        loading={loading}
        error={error}
        searchValue={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search tags..."
        getRowKey={(r) => r.id}
        emptyTitle="No tags created"
        emptyDescription="Add tags to categorize articles across branches."
        columns={[
          { key: 'name', header: 'Tag', render: (r) => <span className="font-semibold">{r.name}</span> },
          { key: 'description', header: 'Description', render: (r) => <span className="text-sm text-[var(--text-muted)]">{r.description || '—'}</span> },
          {
            key: 'actions',
            header: 'Actions',
            align: 'right',
            render: (r) => (
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setEditingId(r.id);
                    setName(r.name);
                    setDescription(r.description || '');
                    setMode('edit');
                  }}
                  className={btnSecondaryClass}
                >
                  <Edit3 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await apiRequest(`/api/kb/tags/${r.id}`, { method: 'DELETE' });
                    await load();
                  }}
                  className={btnDangerClass}
                >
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

export function KbArticlesView() {
  const [mode, setMode] = useState<'list' | 'create' | 'edit'>('list');
  const [editingId, setEditingId] = useState<number | null>(null);
  const [rows, setRows] = useState<any[]>([]);
  const [categories, setCategories] = useState<any[]>([]);
  const [tags, setTags] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [tagFilter, setTagFilter] = useState('');
  const [importUrl, setImportUrl] = useState('');

  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [category, setCategory] = useState('');
  const [selectedTags, setSelectedTags] = useState<number[]>([]);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (search) qs.set('search', search);
      if (categoryFilter) qs.set('category', categoryFilter);
      if (tagFilter) qs.set('tag', tagFilter);
      const [arts, cats, tgs] = await Promise.all([
        apiRequest<any[]>(`/api/kb/articles?${qs.toString()}`),
        apiRequest<any[]>('/api/kb/categories'),
        apiRequest<any[]>('/api/kb/tags'),
      ]);
      setRows(arts);
      setCategories(cats);
      setTags(tgs);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [search, categoryFilter, tagFilter]);

  useEffect(() => {
    load();
  }, [load]);

  const openCreate = () => {
    setEditingId(null);
    setTitle('');
    setContent('');
    setCategory('');
    setSelectedTags([]);
    setError(null);
    setMode('create');
  };

  const openEdit = (r: any) => {
    setEditingId(r.id);
    setTitle(r.title);
    setContent(r.content || '');
    setCategory(r.category ? String(r.category) : '');
    setSelectedTags((r.tags || []).map((t: any) => t.id));
    setError(null);
    setMode('edit');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const payload = {
        title,
        content,
        category: category ? Number(category) : null,
        tags: selectedTags,
      };
      if (mode === 'create') {
        await apiRequest('/api/kb/articles', { method: 'POST', body: JSON.stringify(payload) });
      } else if (editingId) {
        await apiRequest(`/api/kb/articles/${editingId}`, { method: 'PATCH', body: JSON.stringify(payload) });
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
      await apiRequest('/api/kb/articles/import-url', {
        method: 'POST',
        body: JSON.stringify({ url: importUrl.trim() }),
      });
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
      await apiRequest('/api/kb/uploads', { method: 'POST', body: fd });
      await load();
    } catch (err: any) {
      setError(err.message);
    }
  };

  if (mode !== 'list') {
    return (
      <div className="max-w-3xl">
        <PageHeader
          title={mode === 'create' ? 'Create Article' : `Update Article: ${title}`}
          subtitle="Markdown Knowledge Base document accessible to humans and knowledge_sql agents."
          actions={
            <button type="button" onClick={() => setMode('list')} className={btnSecondaryClass}>
              Back to List
            </button>
          }
        />
        <ErrorBanner error={error} />
        <form onSubmit={handleSubmit} className="space-y-4 p-6 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Field label="Title" required>
              <input type="text" required value={title} onChange={(e) => setTitle(e.target.value)} className={inputClass} />
            </Field>
            <Field label="Category">
              <select value={category} onChange={(e) => setCategory(e.target.value)} className={inputClass}>
                <option value="">Uncategorized</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <Field label="Tags">
            <div className="flex flex-wrap gap-3 p-2.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)]">
              {tags.length === 0 ? (
                <span className="text-xs text-[var(--text-muted)]">No tags available yet.</span>
              ) : (
                tags.map((t) => (
                  <label key={t.id} className="flex items-center gap-1.5 text-sm cursor-pointer">
                    <input
                      type="checkbox"
                      checked={selectedTags.includes(t.id)}
                      onChange={() =>
                        setSelectedTags((prev) =>
                          prev.includes(t.id) ? prev.filter((x) => x !== t.id) : [...prev, t.id],
                        )
                      }
                    />
                    <span>{t.name}</span>
                  </label>
                ))
              )}
            </div>
          </Field>
          <Field label="Markdown Content">
            <textarea rows={14} value={content} onChange={(e) => setContent(e.target.value)} className={`${inputClass} font-mono text-xs`} />
          </Field>
          <div className="flex items-center gap-3">
            <button type="submit" disabled={saving} className={btnPrimaryClass}>
              {saving ? 'Saving...' : mode === 'create' ? 'Publish Article' : 'Save Changes'}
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
        title="Knowledge Base Articles"
        subtitle="Author Markdown articles, import web pages, or upload Markdown/media files."
        actions={
          <div className="flex items-center gap-2">
            <label className={btnSecondaryClass}>
              <Upload className="w-4 h-4" />
              <span>Upload .md / Media</span>
              <input type="file" className="hidden" onChange={(e) => handleUpload(e.target.files?.[0])} />
            </label>
            <button type="button" onClick={openCreate} className={btnPrimaryClass}>
              <Plus className="w-4 h-4" />
              <span>New Article</span>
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
          placeholder="Fetch web page as Markdown article (https://...)"
          className="flex-1 min-w-[240px] px-3 py-1.5 text-sm rounded bg-[var(--bg-canvas)] border border-[var(--border-hairline)] font-mono"
        />
        <button type="button" onClick={handleImportUrl} className={btnSecondaryClass}>
          Fetch into KB
        </button>
      </div>

      <DataTable
        rows={rows}
        loading={loading}
        error={error}
        searchValue={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search articles..."
        getRowKey={(r) => r.id}
        emptyTitle="No Knowledge Base articles"
        emptyDescription="Write a Markdown article, fetch a URL, or upload a .md file."
        emptyAction={
          <button type="button" onClick={openCreate} className={btnPrimaryClass}>
            Create Article
          </button>
        }
        filters={
          <>
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="px-3 py-2 text-sm rounded-md bg-[var(--bg-surface)] border border-[var(--border-hairline)]"
            >
              <option value="">All Categories</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <select
              value={tagFilter}
              onChange={(e) => setTagFilter(e.target.value)}
              className="px-3 py-2 text-sm rounded-md bg-[var(--bg-surface)] border border-[var(--border-hairline)]"
            >
              <option value="">All Tags</option>
              {tags.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </>
        }
        columns={[
          {
            key: 'title',
            header: 'Article',
            render: (r) => (
              <div>
                <div className="font-semibold">{r.title}</div>
                <div className="text-xs text-[var(--text-muted)]">
                  {[r.category_name || 'Uncategorized', r.source_type, ...(r.tags || []).map((t: any) => t.name)].join(' · ')}
                </div>
              </div>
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
                <button type="button" onClick={() => openEdit(r)} className={btnSecondaryClass}>
                  <Edit3 className="w-3.5 h-3.5" />
                  <span>Edit</span>
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await apiRequest(`/api/kb/articles/${r.id}`, { method: 'DELETE' });
                    await load();
                  }}
                  className={btnDangerClass}
                >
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
