import React, { useCallback, useEffect, useState } from 'react';
import { Download, Edit3, Plus, Trash2 } from 'lucide-react';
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

export function ProvidersView() {
  const [mode, setMode] = useState<Mode>('list');
  const [editingId, setEditingId] = useState<number | null>(null);
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [protocolFilter, setProtocolFilter] = useState('');

  // Form fields
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [compatibleWith, setCompatibleWith] = useState('openai');
  const [saving, setSaving] = useState(false);

  // Fetch models drawer
  const [fetchProvider, setFetchProvider] = useState<any | null>(null);
  const [discovered, setDiscovered] = useState<any[]>([]);
  const [selectedNames, setSelectedNames] = useState<Set<string>>(new Set());
  const [fetchingModels, setFetchingModels] = useState(false);
  const [importFeedback, setImportFeedback] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (search) qs.set('search', search);
      if (protocolFilter) qs.set('compatible_with', protocolFilter);
      const data = await apiRequest<any[]>(`/api/providers?${qs.toString()}`);
      setRows(data);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [search, protocolFilter]);

  useEffect(() => {
    load();
  }, [load]);

  const openCreate = () => {
    setName('');
    setDescription('');
    setBaseUrl('');
    setApiKey('');
    setCompatibleWith('openai');
    setEditingId(null);
    setError(null);
    setMode('create');
  };

  const openEdit = (row: any) => {
    setEditingId(row.id);
    setName(row.name);
    setDescription(row.description || '');
    setBaseUrl(row.base_url);
    setApiKey('');
    setCompatibleWith(row.compatible_with);
    setError(null);
    setMode('edit');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const payload: Record<string, unknown> = {
        name,
        description: description || null,
        base_url: baseUrl,
        compatible_with: compatibleWith,
      };
      if (mode === 'create' || apiKey.trim() !== '') {
        payload.api_key = apiKey.trim() || null;
      }
      if (mode === 'create') {
        await apiRequest('/api/providers', { method: 'POST', body: JSON.stringify(payload) });
      } else if (editingId) {
        await apiRequest(`/api/providers/${editingId}`, { method: 'PATCH', body: JSON.stringify(payload) });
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
      await apiRequest(`/api/providers/${id}`, { method: 'DELETE' });
      await load();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleFetchModels = async (provider: any) => {
    setFetchProvider(provider);
    setFetchingModels(true);
    setImportFeedback(null);
    setDiscovered([]);
    setError(null);
    try {
      const list = await apiRequest<any[]>(`/api/providers/${provider.id}/fetch-models`, { method: 'POST' });
      setDiscovered(list);
      setSelectedNames(new Set(list.filter((m) => !m.already_imported).map((m) => m.name)));
    } catch (err: any) {
      setError(err.message);
    } finally {
      setFetchingModels(false);
    }
  };

  const handleImportSelected = async () => {
    if (!fetchProvider) return;
    const toImport = discovered.filter((m) => selectedNames.has(m.name));
    if (toImport.length === 0) return;
    try {
      const res = await apiRequest<{ inserted: number; skippedExisting: number }>(
        `/api/providers/${fetchProvider.id}/import-models`,
        {
          method: 'POST',
          body: JSON.stringify({ models: toImport }),
        },
      );
      setImportFeedback(`Imported ${res.inserted} model(s), skipped ${res.skippedExisting} existing.`);
      await handleFetchModels(fetchProvider);
    } catch (err: any) {
      setError(err.message);
    }
  };

  if (mode !== 'list') {
    return (
      <div className="max-w-2xl">
        <PageHeader
          title={mode === 'create' ? 'Create Provider' : 'Update Provider'}
          subtitle="Configure an LLM API endpoint and protocol adapter."
          actions={
            <button type="button" onClick={() => setMode('list')} className={btnSecondaryClass}>
              Back to List
            </button>
          }
        />
        <ErrorBanner error={error} />
        <form onSubmit={handleSubmit} className="space-y-5 p-6 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
          <Field label="Provider Name" required>
            <input type="text" required value={name} onChange={(e) => setName(e.target.value)} className={inputClass} />
          </Field>
          <Field label="Protocol Compatibility" required>
            <select value={compatibleWith} onChange={(e) => setCompatibleWith(e.target.value)} className={inputClass}>
              <option value="openai">openai (OpenAI / llama.cpp / LM Studio)</option>
              <option value="anthropic">anthropic</option>
              <option value="google">google</option>
              <option value="ollama">ollama (Native API)</option>
              <option value="fake">fake (Development / Testing)</option>
            </select>
          </Field>
          <Field label="Base URL" required>
            <input type="text" required value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} className={`${inputClass} font-mono`} />
          </Field>
          <Field
            label="API Key"
            hint={mode === 'edit' ? 'Leave blank to keep existing key' : 'Optional for local providers'}
          >
            <input
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder={mode === 'edit' ? '•••••••• (unchanged)' : 'Optional secret key'}
              className={`${inputClass} font-mono`}
            />
          </Field>
          <Field label="Description">
            <textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} className={inputClass} />
          </Field>
          <div className="flex items-center gap-3 pt-2">
            <button type="submit" disabled={saving} className={btnPrimaryClass}>
              {saving ? 'Saving...' : mode === 'create' ? 'Create Provider' : 'Save Changes'}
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
        title="Providers"
        subtitle="Manage cloud and local LLM inference endpoints."
        actions={
          <button type="button" onClick={openCreate} className={btnPrimaryClass}>
            <Plus className="w-4 h-4" />
            <span>New Provider</span>
          </button>
        }
      />

      <DataTable
        rows={rows}
        loading={loading}
        error={error}
        searchValue={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search providers..."
        getRowKey={(r) => r.id}
        emptyTitle="No providers configured"
        emptyDescription="Add an LLM provider such as OpenAI, Anthropic, Google, Ollama, or Fake LLM."
        emptyAction={
          <button type="button" onClick={openCreate} className={btnPrimaryClass}>
            Create Provider
          </button>
        }
        filters={
          <select
            value={protocolFilter}
            onChange={(e) => setProtocolFilter(e.target.value)}
            className="px-3 py-2 text-sm rounded-md bg-[var(--bg-surface)] border border-[var(--border-hairline)]"
          >
            <option value="">All Protocols</option>
            <option value="openai">openai</option>
            <option value="anthropic">anthropic</option>
            <option value="google">google</option>
            <option value="ollama">ollama</option>
            <option value="fake">fake</option>
          </select>
        }
        columns={[
          {
            key: 'name',
            header: 'Provider',
            render: (r) => (
              <div>
                <div className="font-semibold">{r.name}</div>
                {r.description && <div className="text-xs text-[var(--text-muted)]">{r.description}</div>}
              </div>
            ),
          },
          {
            key: 'protocol',
            header: 'Protocol',
            render: (r) => <span className="font-mono text-xs">{r.compatible_with}</span>,
          },
          {
            key: 'base_url',
            header: 'Base URL',
            render: (r) => <span className="font-mono text-xs text-[var(--text-muted)]">{r.base_url}</span>,
          },
          {
            key: 'key',
            header: 'Credentials',
            render: (r) => (
              <span className="text-xs text-[var(--text-muted)] font-mono">
                {r.has_api_key ? r.api_key_masked : 'None'}
              </span>
            ),
          },
          {
            key: 'actions',
            header: 'Actions',
            align: 'right',
            render: (r) => (
              <div className="flex items-center justify-end gap-2">
                <button type="button" onClick={() => handleFetchModels(r)} className={btnSecondaryClass}>
                  <Download className="w-3.5 h-3.5" />
                  <span>Fetch Models</span>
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

      {fetchProvider && (
        <div className="p-6 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-lg font-bold">Fetch Models — {fetchProvider.name}</h2>
              <p className="text-xs text-[var(--text-muted)]">
                Select discovered models to import. Existing models preserve your custom edits.
              </p>
            </div>
            <button type="button" onClick={() => setFetchProvider(null)} className={btnSecondaryClass}>
              Close
            </button>
          </div>

          {importFeedback && <div className="text-sm text-emerald-500">{importFeedback}</div>}

          {fetchingModels ? (
            <div className="text-sm text-[var(--text-muted)] py-4">Querying {fetchProvider.base_url}...</div>
          ) : discovered.length === 0 ? (
            <div className="text-sm text-[var(--text-muted)] py-4">No models returned from provider.</div>
          ) : (
            <div className="space-y-3">
              <div className="max-h-72 overflow-y-auto border border-[var(--border-hairline)] rounded-md divide-y divide-[var(--border-hairline)]">
                {discovered.map((m) => (
                  <label key={m.name} className="flex items-center justify-between px-4 py-2.5 text-sm cursor-pointer hover:bg-[var(--bg-subtle)]/40">
                    <div className="flex items-center gap-3">
                      <input
                        type="checkbox"
                        checked={selectedNames.has(m.name)}
                        onChange={(e) => {
                          const next = new Set(selectedNames);
                          if (e.target.checked) next.add(m.name);
                          else next.delete(m.name);
                          setSelectedNames(next);
                        }}
                      />
                      <span className="font-mono">{m.name}</span>
                    </div>
                    <div className="text-xs text-[var(--text-muted)] tabular-nums">
                      {m.type} · {m.context_size.toLocaleString()} ctx
                      {m.already_imported ? ' · Already imported' : ''}
                    </div>
                  </label>
                ))}
              </div>
              <button
                type="button"
                onClick={handleImportSelected}
                disabled={selectedNames.size === 0}
                className={btnPrimaryClass}
              >
                Import Selected ({selectedNames.size})
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function ModelsView() {
  const [mode, setMode] = useState<Mode>('list');
  const [editingId, setEditingId] = useState<number | null>(null);
  const [rows, setRows] = useState<any[]>([]);
  const [providers, setProviders] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [providerFilter, setProviderFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');

  // Form
  const [providerId, setProviderId] = useState<number>(0);
  const [type, setType] = useState<'llm' | 'embedder' | 'reranker'>('llm');
  const [name, setName] = useState('');
  const [contextSize, setContextSize] = useState(8192);
  const [isReasoner, setIsReasoner] = useState(true);
  const [hasVision, setHasVision] = useState(false);
  const [trainedToolCalling, setTrainedToolCalling] = useState(true);
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (search) qs.set('search', search);
      if (providerFilter) qs.set('provider', providerFilter);
      if (typeFilter) qs.set('type', typeFilter);
      const [modelsData, providersData] = await Promise.all([
        apiRequest<any[]>(`/api/models?${qs.toString()}`),
        apiRequest<any[]>('/api/providers'),
      ]);
      setRows(modelsData);
      setProviders(providersData);
      if (!providerId && providersData[0]) setProviderId(providersData[0].id);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [search, providerFilter, typeFilter, providerId]);

  useEffect(() => {
    load();
  }, [load]);

  const openCreate = () => {
    setEditingId(null);
    setProviderId(providers[0]?.id || 0);
    setType('llm');
    setName('');
    setContextSize(8192);
    setIsReasoner(true);
    setHasVision(false);
    setTrainedToolCalling(true);
    setDescription('');
    setError(null);
    setMode('create');
  };

  const openEdit = (r: any) => {
    setEditingId(r.id);
    setProviderId(r.provider);
    setType(r.type);
    setName(r.name);
    setContextSize(r.context_size);
    setIsReasoner(Boolean(r.is_reasoner));
    setHasVision(Boolean(r.has_vision_capability));
    setTrainedToolCalling(Boolean(r.trained_tool_calling));
    setDescription(r.description || '');
    setError(null);
    setMode('edit');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const payload = {
        provider: Number(providerId),
        type,
        name,
        context_size: Number(contextSize),
        is_reasoner: isReasoner,
        has_vision_capability: hasVision,
        trained_tool_calling: trainedToolCalling,
        description: description || null,
      };
      if (mode === 'create') {
        await apiRequest('/api/models', { method: 'POST', body: JSON.stringify(payload) });
      } else if (editingId) {
        await apiRequest(`/api/models/${editingId}`, { method: 'PATCH', body: JSON.stringify(payload) });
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
      await apiRequest(`/api/models/${id}`, { method: 'DELETE' });
      await load();
    } catch (err: any) {
      setError(err.message);
    }
  };

  if (mode !== 'list') {
    return (
      <div className="max-w-2xl">
        <PageHeader
          title={mode === 'create' ? 'Create Model' : 'Update Model'}
          subtitle="Register a model and declare its context window and capabilities."
          actions={
            <button type="button" onClick={() => setMode('list')} className={btnSecondaryClass}>
              Back to List
            </button>
          }
        />
        <ErrorBanner error={error} />
        <form onSubmit={handleSubmit} className="space-y-5 p-6 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Field label="Provider" required>
              <select value={providerId} onChange={(e) => setProviderId(Number(e.target.value))} className={inputClass}>
                {providers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Model Type" required>
              <select value={type} onChange={(e) => setType(e.target.value as any)} className={inputClass}>
                <option value="llm">llm</option>
                <option value="embedder">embedder</option>
                <option value="reranker">reranker</option>
              </select>
            </Field>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Field label="Model ID / Name" required>
              <input type="text" required value={name} onChange={(e) => setName(e.target.value)} className={`${inputClass} font-mono`} />
            </Field>
            <Field label="Context Size (tokens)" required>
              <input type="number" min={128} required value={contextSize} onChange={(e) => setContextSize(Number(e.target.value))} className={`${inputClass} font-mono`} />
            </Field>
          </div>
          <div className="flex flex-wrap gap-6 pt-1 text-sm">
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={isReasoner} onChange={(e) => setIsReasoner(e.target.checked)} />
              <span>Reasoner (Thinking traces)</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={hasVision} onChange={(e) => setHasVision(e.target.checked)} />
              <span>Vision Capability</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={trainedToolCalling} onChange={(e) => setTrainedToolCalling(e.target.checked)} />
              <span>Trained Tool Calling</span>
            </label>
          </div>
          <Field label="Description">
            <textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} className={inputClass} />
          </Field>
          <div className="flex items-center gap-3 pt-2">
            <button type="submit" disabled={saving} className={btnPrimaryClass}>
              {saving ? 'Saving...' : mode === 'create' ? 'Create Model' : 'Save Changes'}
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
        title="Models"
        subtitle="Manage LLM, embedder, and reranker models across providers."
        actions={
          <button type="button" onClick={openCreate} className={btnPrimaryClass}>
            <Plus className="w-4 h-4" />
            <span>New Model</span>
          </button>
        }
      />
      <DataTable
        rows={rows}
        loading={loading}
        error={error}
        searchValue={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search models..."
        getRowKey={(r) => r.id}
        emptyTitle="No models registered"
        emptyDescription="Add a model manually or fetch models from a configured provider."
        emptyAction={
          <button type="button" onClick={openCreate} className={btnPrimaryClass}>
            Create Model
          </button>
        }
        filters={
          <>
            <select
              value={providerFilter}
              onChange={(e) => setProviderFilter(e.target.value)}
              className="px-3 py-2 text-sm rounded-md bg-[var(--bg-surface)] border border-[var(--border-hairline)]"
            >
              <option value="">All Providers</option>
              {providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              className="px-3 py-2 text-sm rounded-md bg-[var(--bg-surface)] border border-[var(--border-hairline)]"
            >
              <option value="">All Types</option>
              <option value="llm">llm</option>
              <option value="embedder">embedder</option>
              <option value="reranker">reranker</option>
            </select>
          </>
        }
        columns={[
          {
            key: 'name',
            header: 'Model',
            render: (r) => (
              <div>
                <div className="font-mono font-semibold">{r.name}</div>
                <div className="text-xs text-[var(--text-muted)]">
                  {r.provider_name} · {r.type}
                </div>
              </div>
            ),
          },
          {
            key: 'context',
            header: 'Context Size',
            align: 'right',
            render: (r) => <span className="font-mono tabular-nums">{Number(r.context_size).toLocaleString()}</span>,
          },
          {
            key: 'capabilities',
            header: 'Capabilities',
            render: (r) => (
              <span className="text-xs text-[var(--text-muted)]">
                {[
                  r.is_reasoner ? 'Reasoning' : null,
                  r.has_vision_capability ? 'Vision' : null,
                  r.trained_tool_calling ? 'Tools' : null,
                ]
                  .filter(Boolean)
                  .join(' · ') || 'Text only'}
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
