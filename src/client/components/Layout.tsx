import React, { useState } from 'react';
import {
  BookOpen,
  Bot,
  Brain,
  Cpu,
  FolderTree,
  GitBranch,
  Layers,
  Menu,
  MessageSquare,
  Moon,
  Plug,
  Server,
  Settings,
  Sparkles,
  Sun,
  Tag,
  Wrench,
  X,
} from 'lucide-react';
import { useTheme } from '../context/ThemeContext.tsx';

export type NavSection =
  | 'sessions'
  | 'workflows'
  | 'teams'
  | 'agents'
  | 'memories'
  | 'tools'
  | 'skills'
  | 'mcps'
  | 'providers'
  | 'models'
  | 'kb-categories'
  | 'kb-tags'
  | 'kb-articles'
  | 'settings';

interface NavGroup {
  label: string;
  items: Array<{ id: NavSection; label: string; icon: React.ComponentType<{ className?: string }> }>;
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Workspace',
    items: [{ id: 'sessions', label: 'Sessions', icon: MessageSquare }],
  },
  {
    label: 'Orchestration',
    items: [
      { id: 'workflows', label: 'Workflows', icon: GitBranch },
      { id: 'teams', label: 'Teams', icon: Layers },
      { id: 'agents', label: 'Agents', icon: Bot },
      { id: 'memories', label: 'Memories', icon: Brain },
    ],
  },
  {
    label: 'Capabilities',
    items: [
      { id: 'tools', label: 'Tools', icon: Wrench },
      { id: 'skills', label: 'Skills', icon: Sparkles },
      { id: 'mcps', label: 'MCPs', icon: Plug },
    ],
  },
  {
    label: 'Infrastructure',
    items: [
      { id: 'providers', label: 'Providers', icon: Server },
      { id: 'models', label: 'Models', icon: Cpu },
    ],
  },
  {
    label: 'Knowledge Base',
    items: [
      { id: 'kb-articles', label: 'Articles', icon: BookOpen },
      { id: 'kb-categories', label: 'Categories', icon: FolderTree },
      { id: 'kb-tags', label: 'Tags', icon: Tag },
    ],
  },
  {
    label: 'System',
    items: [{ id: 'settings', label: 'Settings', icon: Settings }],
  },
];

interface LayoutProps {
  activeSection: NavSection;
  breadcrumb: string;
  onNavigate: (section: NavSection) => void;
  headerAction?: React.ReactNode;
  children: React.ReactNode;
}

export function Layout({ activeSection, breadcrumb, onNavigate, headerAction, children }: LayoutProps) {
  const { theme, toggleTheme } = useTheme();
  const [mobileOpen, setMobileOpen] = useState(false);

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between bg-[var(--bg-surface)] border-r border-[var(--border-hairline)]">
      <div>
        <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--border-hairline)]">
          <button
            type="button"
            onClick={() => onNavigate('sessions')}
            className="text-xl font-bold tracking-tight text-[var(--text-primary)] whitespace-nowrap shrink-0 cursor-pointer"
          >
            agents-flows
          </button>
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            className="lg:hidden p-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            aria-label="Close navigation"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <nav className="px-3 py-4 space-y-5 overflow-y-auto max-h-[calc(100vh-120px)]">
          {NAV_GROUPS.map((group) => (
            <div key={group.label}>
              <div className="px-3 mb-1.5 text-xs font-semibold text-[var(--text-muted)]">
                {group.label}
              </div>
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = activeSection === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        onNavigate(item.id);
                        setMobileOpen(false);
                      }}
                      className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        active
                          ? 'bg-[var(--accent-bg)] text-[var(--accent-fg)] font-semibold'
                          : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>
      </div>

      <div className="px-4 py-3 border-t border-[var(--border-hairline)]">
        <button
          type="button"
          onClick={toggleTheme}
          className="w-full flex items-center justify-between px-3 py-2 text-sm rounded-md border border-[var(--border-hairline)] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] transition-colors cursor-pointer"
        >
          <span>{theme === 'dark' ? 'Dark Theme' : 'Light Theme'}</span>
          {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-64 h-full">{sidebarContent}</div>
          <div className="flex-1 bg-black/60" onClick={() => setMobileOpen(false)} />
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-30 flex items-center justify-between gap-6 px-6 py-3.5 bg-[var(--bg-canvas)]/95 backdrop-blur border-b border-[var(--border-hairline)]">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 rounded-md border border-[var(--border-hairline)] text-[var(--text-primary)]"
              aria-label="Open navigation"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="text-sm text-[var(--text-muted)] truncate">{breadcrumb}</div>
          </div>

          <div className="flex items-center gap-3 shrink-0">{headerAction}</div>
        </header>

        <main className={`flex-1 w-full mx-auto ${activeSection === 'workflows' ? 'p-4' : 'p-6 max-w-[1400px]'}`}>
          {children}
        </main>
      </div>
    </div>
  );
}
