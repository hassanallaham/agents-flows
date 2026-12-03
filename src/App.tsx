import React, { useState } from 'react';
import { Layout, type NavSection } from './client/components/Layout.tsx';
import { ThemeProvider } from './client/context/ThemeContext.tsx';
import { AgentsView } from './client/pages/AgentsPages.tsx';
import { McpsView, SkillsView, ToolsView } from './client/pages/CapabilitiesPages.tsx';
import {
  KbArticlesView,
  KbCategoriesView,
  KbTagsView,
  MemoriesView,
} from './client/pages/KnowledgeMemoriesPages.tsx';
import { ModelsView, ProvidersView } from './client/pages/ProvidersModelsPages.tsx';
import { SessionsView } from './client/pages/SessionsPages.tsx';
import { SettingsView } from './client/pages/SettingsPage.tsx';
import { TeamsView } from './client/pages/TeamsPages.tsx';
import { WorkflowsView } from './client/pages/WorkflowsPages.tsx';

const SECTION_TITLES: Record<NavSection, string> = {
  sessions: 'Workspace / Sessions',
  workflows: 'Orchestration / Workflows',
  teams: 'Orchestration / Teams',
  agents: 'Orchestration / Agents',
  memories: 'Orchestration / Memories',
  tools: 'Capabilities / Tools',
  skills: 'Capabilities / Skills',
  mcps: 'Capabilities / MCPs',
  providers: 'Infrastructure / Providers',
  models: 'Infrastructure / Models',
  'kb-articles': 'Knowledge Base / Articles',
  'kb-categories': 'Knowledge Base / Categories',
  'kb-tags': 'Knowledge Base / Tags',
  settings: 'System / Settings',
};

function DashboardApp() {
  const [section, setSection] = useState<NavSection>('sessions');

  return (
    <Layout
      activeSection={section}
      breadcrumb={SECTION_TITLES[section]}
      onNavigate={setSection}
    >
      {section === 'sessions' && <SessionsView />}
      {section === 'workflows' && <WorkflowsView />}
      {section === 'teams' && <TeamsView />}
      {section === 'agents' && <AgentsView />}
      {section === 'memories' && <MemoriesView />}
      {section === 'tools' && <ToolsView />}
      {section === 'skills' && <SkillsView />}
      {section === 'mcps' && <McpsView />}
      {section === 'providers' && <ProvidersView />}
      {section === 'models' && <ModelsView />}
      {section === 'kb-articles' && <KbArticlesView />}
      {section === 'kb-categories' && <KbCategoriesView />}
      {section === 'kb-tags' && <KbTagsView />}
      {section === 'settings' && <SettingsView />}
    </Layout>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <DashboardApp />
    </ThemeProvider>
  );
}
