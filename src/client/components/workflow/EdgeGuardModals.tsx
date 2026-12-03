import React, { useState } from 'react';
import { apiRequest } from '../../api.ts';
import { useWorkflowStore } from '../../store/workflowStore.ts';
import { btnDangerClass, btnPrimaryClass, btnSecondaryClass, inputClass } from '../UiPrimitives.tsx';

export interface ReassignEntryModalState {
  edgeId: string;
  teamId: number;
  teamName: string;
  removingAgentId: number;
  removingAgentName: string;
  candidates: Array<{ id: number; name: string }>;
}

export function ReassignEntryModal({
  modal,
  onCancel,
  onConfirm,
}: {
  modal: ReassignEntryModalState | null;
  onCancel: () => void;
  onConfirm: (newEntryAgentId: number) => Promise<void>;
}) {
  const [selectedId, setSelectedId] = useState<string>('');
  const [busy, setBusy] = useState(false);

  if (!modal) return null;
  const effectiveId = selectedId || (modal.candidates[0] ? String(modal.candidates[0].id) : '');

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div className="w-full max-w-md rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-4">
        <h3 className="text-base font-bold">Reassign Starting Agent</h3>
        <p className="text-sm text-[var(--text-muted)]">
          "{modal.removingAgentName}" is currently the starting agent for "{modal.teamName}". Choose a new starting agent before removing this membership edge.
        </p>

        {modal.candidates.length === 0 ? (
          <div className="text-xs text-red-400">
            No other members remain in this team. Add another Agent to the team first before removing its starting agent.
          </div>
        ) : (
          <select
            id="reassign-entry-agent-select"
            name="newEntryAgentId"
            value={effectiveId}
            onChange={(e) => setSelectedId(e.target.value)}
            className={inputClass}
          >
            {modal.candidates.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        )}

        <div className="flex items-center justify-end gap-2 pt-2">
          <button type="button" onClick={onCancel} className={btnSecondaryClass}>
            Cancel
          </button>
          {modal.candidates.length > 0 && (
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await onConfirm(Number(effectiveId));
                } finally {
                  setBusy(false);
                }
              }}
              className={btnDangerClass}
            >
              {busy ? 'Updating...' : 'Reassign & Remove Edge'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export function QuickCreateEntityModal({
  entityType,
  onClose,
  onCreated,
}: {
  entityType: 'provider' | 'model' | 'agent' | 'team' | null;
  onClose: () => void;
  onCreated: (nodeType: string, entity: any) => void;
}) {
  const catalog = useWorkflowStore((s) => s.catalog);
  const loadCatalog = useWorkflowStore((s) => s.loadCatalog);
  const [name, setName] = useState('');
  const [extra, setExtra] = useState('');
  const [subType, setSubType] = useState('llm');
  const [selectedRef, setSelectedRef] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  if (!entityType) return null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      let created: any;
      if (entityType === 'provider') {
        created = await apiRequest('/api/providers', {
          method: 'POST',
          body: JSON.stringify({
            name,
            base_url: extra || 'https://api.openai.com/v1',
            compatible_with: subType === 'llm' ? 'openai' : subType,
          }),
        });
      } else if (entityType === 'model') {
        const providerId = Number(selectedRef || catalog.providers[0]?.id);
        created = await apiRequest('/api/models', {
          method: 'POST',
          body: JSON.stringify({
            provider: providerId,
            name,
            type: subType,
          }),
        });
      } else if (entityType === 'agent') {
        created = await apiRequest('/api/agents', {
          method: 'POST',
          body: JSON.stringify({
            name,
            description: extra || `Workflow agent ${name}`,
            system_prompt: `You are {{agent.name}}.\n{{agent.description}}`,
            model: selectedRef ? Number(selectedRef) : null,
          }),
        });
      } else if (entityType === 'team') {
        const entryId = Number(selectedRef || catalog.agents.find((a) => !a.is_system)?.id);
        created = await apiRequest('/api/teams', {
          method: 'POST',
          body: JSON.stringify({
            name,
            description: extra || null,
            workflow_type: subType === 'llm' ? 'orchestrator' : subType,
            entry_agent: entryId,
            agents: entryId ? [{ agent: entryId, position: 0 }] : [],
          }),
        });
      }
      await loadCatalog();
      onCreated(entityType, created);
      setName('');
      setExtra('');
      onClose();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <form
        onSubmit={submit}
        className="w-full max-w-md rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-4"
      >
        <h3 className="text-base font-bold capitalize">Create {entityType}</h3>
        {error && <div className="text-xs text-red-400">{error}</div>}
        <input
          id="quick-create-name"
          name="quickCreateName"
          type="text"
          required
          placeholder={`${entityType} name`}
          value={name}
          onChange={(e) => setName(e.target.value)}
          className={inputClass}
        />

        {entityType === 'provider' && (
          <>
            <select id="quick-create-provider-type" name="providerProtocol" value={subType} onChange={(e) => setSubType(e.target.value)} className={inputClass}>
              <option value="openai">openai</option>
              <option value="anthropic">anthropic</option>
              <option value="google">google</option>
              <option value="ollama">ollama</option>
              <option value="fake">fake</option>
            </select>
            <input
              id="quick-create-provider-url"
              name="providerBaseUrl"
              type="text"
              placeholder="Base URL (e.g. https://api.openai.com/v1)"
              value={extra}
              onChange={(e) => setExtra(e.target.value)}
              className={inputClass}
            />
          </>
        )}

        {entityType === 'model' && (
          <>
            <select
              id="quick-create-model-provider"
              name="modelProviderId"
              value={selectedRef || String(catalog.providers[0]?.id || '')}
              onChange={(e) => setSelectedRef(e.target.value)}
              className={inputClass}
            >
              {catalog.providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <select id="quick-create-model-type" name="modelType" value={subType} onChange={(e) => setSubType(e.target.value)} className={inputClass}>
              <option value="llm">llm</option>
              <option value="embedder">embedder</option>
              <option value="reranker">reranker</option>
            </select>
          </>
        )}

        {entityType === 'agent' && (
          <>
            <input
              id="quick-create-agent-desc"
              name="agentDescription"
              type="text"
              placeholder="Role description"
              value={extra}
              onChange={(e) => setExtra(e.target.value)}
              className={inputClass}
            />
            <select id="quick-create-agent-model" name="agentModelId" value={selectedRef} onChange={(e) => setSelectedRef(e.target.value)} className={inputClass}>
              <option value="">Leave unconfigured (wire Model node on canvas)</option>
              {catalog.models
                .filter((m) => m.type === 'llm')
                .map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} ({m.provider_name})
                  </option>
                ))}
            </select>
          </>
        )}

        {entityType === 'team' && (
          <>
            <select id="quick-create-team-workflow" name="teamWorkflowType" value={subType} onChange={(e) => setSubType(e.target.value)} className={inputClass}>
              <option value="orchestrator">orchestrator</option>
              <option value="sequential">sequential</option>
              <option value="router">router</option>
              <option value="custom_dag">custom_dag</option>
            </select>
            <select
              id="quick-create-team-entry"
              name="teamEntryAgentId"
              value={selectedRef || String(catalog.agents.find((a) => !a.is_system)?.id || '')}
              onChange={(e) => setSelectedRef(e.target.value)}
              className={inputClass}
            >
              {catalog.agents
                .filter((a) => !a.is_system)
                .map((a) => (
                  <option key={a.id} value={a.id}>
                    Entry: {a.name}
                  </option>
                ))}
            </select>
          </>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className={btnSecondaryClass}>
            Cancel
          </button>
          <button type="submit" disabled={saving} className={btnPrimaryClass}>
            {saving ? 'Creating...' : 'Create & Add to Canvas'}
          </button>
        </div>
      </form>
    </div>
  );
}
