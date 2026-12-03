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
  PanelLeftClose,
  PanelLeftOpen,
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
  breadcrumb?: string;
  onNavigate: (section: NavSection) => void;
  headerAction?: React.ReactNode;
  children: React.ReactNode;
}

export function Layout({ activeSection, onNavigate, headerAction, children }: LayoutProps) {
  const { theme, toggleTheme } = useTheme();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  const renderSidebarContent = (collapsed: boolean) => (
    <div className="flex h-full flex-col justify-between bg-[var(--bg-surface)] border-r border-[var(--border-hairline)]">
      <div className="min-h-0 flex flex-col flex-1">
        <div
          className={`flex items-center ${
            collapsed ? 'justify-center px-2 py-3.5' : 'justify-between px-4 py-3.5'
          } border-b border-[var(--border-hairline)] shrink-0`}
        >
          {!collapsed && (
            <button
              type="button"
              onClick={() => onNavigate('sessions')}
              className="text-xl font-bold tracking-tight text-[var(--text-primary)] whitespace-nowrap shrink-0 cursor-pointer"
            >
              agents-flows
            </button>
          )}
          <button
            type="button"
            onClick={() => setSidebarCollapsed((c) => !c)}
            className="hidden lg:inline-flex p-1.5 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] transition-colors cursor-pointer"
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {collapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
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

        <nav className={`flex-1 overflow-y-auto ${collapsed ? 'px-1.5 py-3 space-y-3' : 'px-3 py-4 space-y-5'}`}>
          {NAV_GROUPS.map((group, groupIdx) => (
            <div key={group.label}>
              {!collapsed ? (
                <div className="px-3 mb-1.5 text-xs font-semibold text-[var(--text-muted)]">
                  {group.label}
                </div>
              ) : (
                groupIdx > 0 && <div className="mx-2 mb-2 border-t border-[var(--border-hairline)]" />
              )}
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = activeSection === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      title={item.label}
                      aria-label={item.label}
                      onClick={() => {
                        onNavigate(item.id);
                        setMobileOpen(false);
                      }}
                      className={`w-full flex items-center ${
                        collapsed ? 'justify-center px-2 py-2' : 'gap-2.5 px-3 py-2'
                      } text-sm rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        active
                          ? 'bg-[var(--accent-bg)] text-[var(--accent-fg)] font-semibold'
                          : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      {!collapsed && <span>{item.label}</span>}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>
      </div>

      <div className={`${collapsed ? 'px-1.5 py-3' : 'px-4 py-3'} border-t border-[var(--border-hairline)] shrink-0`}>
        <button
          type="button"
          onClick={toggleTheme}
          title={theme === 'dark' ? 'Dark Theme' : 'Light Theme'}
          aria-label={theme === 'dark' ? 'Switch to Light Theme' : 'Switch to Dark Theme'}
          className={`w-full flex items-center ${
            collapsed ? 'justify-center px-2 py-2' : 'justify-between px-3 py-2'
          } text-sm rounded-md border border-[var(--border-hairline)] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] transition-colors cursor-pointer`}
        >
          {!collapsed && <span>{theme === 'dark' ? 'Dark Theme' : 'Light Theme'}</span>}
          {theme === 'dark' ? <Sun className="w-4 h-4 shrink-0" /> : <Moon className="w-4 h-4 shrink-0" />}
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Desktop Sidebar */}
      <aside
        className={`hidden lg:block shrink-0 sticky top-0 h-screen transition-[width] duration-150 ${
          sidebarCollapsed ? 'w-14' : 'w-64'
        }`}
      >
        {renderSidebarContent(sidebarCollapsed)}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-64 h-full">{renderSidebarContent(false)}</div>
          <div className="flex-1 bg-black/60" onClick={() => setMobileOpen(false)} />
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="lg:hidden sticky top-0 z-30 flex items-center justify-between gap-4 px-4 py-2.5 bg-[var(--bg-canvas)]/95 backdrop-blur border-b border-[var(--border-hairline)]">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="p-2 rounded-md border border-[var(--border-hairline)] text-[var(--text-primary)]"
              aria-label="Open navigation"
            >
              <Menu className="w-4 h-4" />
            </button>
            <span className="text-base font-bold tracking-tight">agents-flows</span>
          </div>
          {headerAction && <div className="flex items-center gap-3 shrink-0">{headerAction}</div>}
        </header>

        <main className={`flex-1 w-full mx-auto ${activeSection === 'workflows' ? 'p-4' : 'p-6 max-w-[1400px]'}`}>
          {children}
        </main>
      </div>
    </div>
  );
}
