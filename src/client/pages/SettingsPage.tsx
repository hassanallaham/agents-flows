import React, { useEffect, useState } from 'react';
import { apiRequest } from '../api.ts';
import { ErrorBanner, Field, PageHeader, btnPrimaryClass, inputClass } from '../components/UiPrimitives.tsx';
import { useTheme } from '../context/ThemeContext.tsx';

export function SettingsView() {
  const { theme, setTheme } = useTheme();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const [searchProvider, setSearchProvider] = useState('duckduckgo');
  const [braveApiKey, setBraveApiKey] = useState('');
  const [tavilyApiKey, setTavilyApiKey] = useState('');
  const [serperApiKey, setSerperApiKey] = useState('');
  const [searxngUrl, setSearxngUrl] = useState('');

  const [maxToolSteps, setMaxToolSteps] = useState(25);
  const [maxDelegationDepth, setMaxDelegationDepth] = useState(5);
  const [toolTimeoutMs, setToolTimeoutMs] = useState(30000);
  const [workspaceRoot, setWorkspaceRoot] = useState('');

  useEffect(() => {
    (async () => {
      setLoading(true);
      try {
        const data = await apiRequest<Record<string, any>>('/api/settings');
        if (data.search_provider) {
          setSearchProvider(data.search_provider.provider || 'duckduckgo');
          setBraveApiKey(data.search_provider.braveApiKey || '');
          setTavilyApiKey(data.search_provider.tavilyApiKey || '');
          setSerperApiKey(data.search_provider.serperApiKey || '');
          setSearxngUrl(data.search_provider.searxngUrl || '');
        }
        if (data.engine_limits) {
          setMaxToolSteps(Number(data.engine_limits.max_tool_steps || 25));
          setMaxDelegationDepth(Number(data.engine_limits.max_delegation_depth || 5));
          setToolTimeoutMs(Number(data.engine_limits.tool_timeout_ms || 30000));
        }
        if (data.workspace_root) {
          setWorkspaceRoot(data.workspace_root.path || '');
        }
      } catch (err: any) {
        setError(err.message);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSavedNotice(null);
    try {
      await Promise.all([
        apiRequest('/api/settings/search_provider', {
          method: 'PUT',
          body: JSON.stringify({
            provider: searchProvider,
            braveApiKey,
            tavilyApiKey,
            serperApiKey,
            searxngUrl,
          }),
        }),
        apiRequest('/api/settings/engine_limits', {
          method: 'PUT',
          body: JSON.stringify({
            max_tool_steps: Number(maxToolSteps),
            max_delegation_depth: Number(maxDelegationDepth),
            tool_timeout_ms: Number(toolTimeoutMs),
          }),
        }),
        apiRequest('/api/settings/workspace_root', {
          method: 'PUT',
          body: JSON.stringify({ path: workspaceRoot }),
        }),
        apiRequest('/api/settings/ui_preferences', {
          method: 'PUT',
          body: JSON.stringify({ theme }),
        }),
      ]);
      setSavedNotice('Settings saved.');
    } catch (err: any) {
      setError(err.message);
    }
  };

  if (loading) {
    return <div className="text-sm text-[var(--text-muted)]">Loading settings...</div>;
  }

  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader
        title="Settings"
        subtitle="Configure web search providers, workflow execution limits, workspace containment, and appearance."
      />
      <ErrorBanner error={error} />
      {savedNotice && (
        <div className="p-3 rounded-md border border-emerald-700/60 bg-emerald-950/20 text-emerald-400 text-sm">
          {savedNotice}
        </div>
      )}

      <form onSubmit={handleSave} className="space-y-6">
        <div className="p-6 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] space-y-4">
          <h2 className="text-lg font-bold">Web Search Provider (`search_web` tool)</h2>
          <Field label="Active Search Provider">
            <select value={searchProvider} onChange={(e) => setSearchProvider(e.target.value)} className={inputClass}>
              <option value="duckduckgo">DuckDuckGo (Zero-config fallback)</option>
              <option value="brave">Brave Search API</option>
              <option value="tavily">Tavily Search API</option>
              <option value="serper">Serper (Google Search API)</option>
              <option value="searxng">Self-hosted SearXNG</option>
            </select>
          </Field>

          {searchProvider === 'brave' && (
            <Field label="Brave API Key">
              <input type="password" value={braveApiKey} onChange={(e) => setBraveApiKey(e.target.value)} className={`${inputClass} font-mono`} />
            </Field>
          )}
          {searchProvider === 'tavily' && (
            <Field label="Tavily API Key">
              <input type="password" value={tavilyApiKey} onChange={(e) => setTavilyApiKey(e.target.value)} className={`${inputClass} font-mono`} />
            </Field>
          )}
          {searchProvider === 'serper' && (
            <Field label="Serper API Key">
              <input type="password" value={serperApiKey} onChange={(e) => setSerperApiKey(e.target.value)} className={`${inputClass} font-mono`} />
            </Field>
          )}
          {searchProvider === 'searxng' && (
            <Field label="SearXNG Base URL">
              <input type="url" value={searxngUrl} onChange={(e) => setSearxngUrl(e.target.value)} placeholder="http://localhost:8888" className={`${inputClass} font-mono`} />
            </Field>
          )}
        </div>

        <div className="p-6 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] space-y-4">
          <h2 className="text-lg font-bold">Execution Guards & Workspace</h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <Field label="Max Tool Steps / Run">
              <input type="number" min={1} max={100} value={maxToolSteps} onChange={(e) => setMaxToolSteps(Number(e.target.value))} className={`${inputClass} font-mono`} />
            </Field>
            <Field label="Max Delegation Depth">
              <input type="number" min={1} max={20} value={maxDelegationDepth} onChange={(e) => setMaxDelegationDepth(Number(e.target.value))} className={`${inputClass} font-mono`} />
            </Field>
            <Field label="Leaf Tool Timeout (ms)" hint="Applies to shell, file, web, and MCP calls">
              <input type="number" min={1000} step={1000} value={toolTimeoutMs} onChange={(e) => setToolTimeoutMs(Number(e.target.value))} className={`${inputClass} font-mono`} />
            </Field>
          </div>
          <Field label="Workspace Root Directory" hint="File & bash tools are confined inside this directory">
            <input type="text" value={workspaceRoot} onChange={(e) => setWorkspaceRoot(e.target.value)} className={`${inputClass} font-mono`} />
          </Field>
        </div>

        <div className="p-6 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] space-y-4">
          <h2 className="text-lg font-bold">Appearance</h2>
          <Field label="Default Theme">
            <select value={theme} onChange={(e) => setTheme(e.target.value as 'dark' | 'light')} className={inputClass}>
              <option value="dark">Dark (Blackish + Times New Roman)</option>
              <option value="light">Light</option>
            </select>
          </Field>
        </div>

        <button type="submit" className={btnPrimaryClass}>
          Save Settings
        </button>
      </form>
    </div>
  );
}
