import type { Knex } from 'knex';

export interface SeedOptions {
  includeFakeProvider?: boolean;
  includeDemoTeam?: boolean;
  workspaceRoot?: string;
}

export const DEFAULT_ENGINE_LIMITS = {
  max_tool_steps: 25,
  max_delegation_depth: 5,
  tool_timeout_ms: 30000,
};

export const DEFAULT_SEARCH_PROVIDER = {
  provider: 'duckduckgo',
  braveApiKey: '',
  tavilyApiKey: '',
  serperApiKey: '',
  searxngUrl: '',
};

export const DEFAULT_UI_PREFERENCES = {
  theme: 'dark',
};

export async function seedDatabase(db: Knex, options: SeedOptions = {}): Promise<void> {
  const {
    includeFakeProvider = true,
    includeDemoTeam = true,
    workspaceRoot = process.cwd(),
  } = options;

  const baseProviders = [
    {
      name: 'OpenAI',
      description: 'OpenAI Cloud API',
      base_url: 'https://api.openai.com/v1',
      api_key: null,
      compatible_with: 'openai',
    },
    {
      name: 'Anthropic',
      description: 'Anthropic Claude API',
      base_url: 'https://api.anthropic.com/v1',
      api_key: null,
      compatible_with: 'anthropic',
    },
    {
      name: 'Google',
      description: 'Google Gemini API',
      base_url: 'https://generativelanguage.googleapis.com/v1beta',
      api_key: null,
      compatible_with: 'google',
    },
    {
      name: 'llama.cpp',
      description: 'Local llama.cpp OpenAI-compatible server',
      base_url: 'http://localhost:8080/v1',
      api_key: null,
      compatible_with: 'openai',
    },
    {
      name: 'LM Studio',
      description: 'Local LM Studio server',
      base_url: 'http://localhost:1234/v1',
      api_key: null,
      compatible_with: 'openai',
    },
    {
      name: 'Ollama',
      description: 'Local Ollama native server',
      base_url: 'http://localhost:11434',
      api_key: null,
      compatible_with: 'ollama',
    },
  ];

  if (includeFakeProvider) {
    baseProviders.push({
      name: 'Fake LLM',
      description: 'Built-in deterministic scriptable provider for development and testing',
      base_url: 'fake://localhost',
      api_key: null,
      compatible_with: 'fake',
    });
  }

  for (const p of baseProviders) {
    await db('providers').insert(p).onConflict('name').ignore();
  }

  let fakeModelId: number | null = null;
  if (includeFakeProvider) {
    const fakeProvider = await db('providers').where({ name: 'Fake LLM' }).first();
    if (fakeProvider) {
      await db('models')
        .insert({
          provider: fakeProvider.id,
          type: 'llm',
          name: 'fake-llm',
          context_size: 128000,
          is_reasoner: 1,
          has_vision_capability: 0,
          trained_tool_calling: 1,
          description: 'Built-in simulated reasoning & tool-calling LLM for dev and testing',
        })
        .onConflict(['provider', 'name'])
        .ignore();
      const fakeModel = await db('models')
        .where({ provider: fakeProvider.id, name: 'fake-llm' })
        .first();
      fakeModelId = fakeModel ? fakeModel.id : null;
    }
  }

  // Seed default settings
  const defaultSettings: Array<{ key: string; value: unknown }> = [
    { key: 'engine_limits', value: DEFAULT_ENGINE_LIMITS },
    { key: 'search_provider', value: DEFAULT_SEARCH_PROVIDER },
    { key: 'workspace_root', value: { path: workspaceRoot } },
    { key: 'ui_preferences', value: DEFAULT_UI_PREFERENCES },
  ];

  for (const s of defaultSettings) {
    await db('settings')
      .insert({ key: s.key, value: JSON.stringify(s.value) })
      .onConflict('key')
      .ignore();
  }

  // Seed system memories_agent
  const existingMemoriesAgent = await db('agents').where({ name: 'memories_agent' }).first();
  if (!existingMemoriesAgent) {
    await db('agents').insert({
      name: 'memories_agent',
      description: 'System agent solely responsible for managing other agents memories via add_memory, search_memories, update_memory, and delete_memory.',
      system_prompt:
        'You are memories_agent, responsible solely for managing persistent memories on behalf of {{agent.name}} or the requesting agent. Use add_memory, search_memories, update_memory, and delete_memory accurately and concisely.',
      model: fakeModelId,
      temperature: 0.2,
      max_tokens: null,
      output_type: 'text',
      is_system: 1,
      is_subagent: 0,
    });
  }

  // Sync memory tools to memories_agent if already present in tools table
  const memAgent = await db('agents').where({ name: 'memories_agent' }).first();
  if (memAgent) {
    const memToolNames = ['add_memory', 'search_memories', 'update_memory', 'delete_memory'];
    const memTools = await db('tools').whereIn('name', memToolNames);
    for (const t of memTools) {
      await db('agents_tools')
        .insert({ agent: memAgent.id, tool: t.id })
        .onConflict(['agent', 'tool'])
        .ignore();
    }
  }

  // Optional starter orchestrator & team in dev so the user can test chat immediately
  if (includeDemoTeam && fakeModelId) {
    const existingStarter = await db('agents').where({ name: 'Coordinator' }).first();
    let coordinatorId = existingStarter?.id;
    if (!coordinatorId) {
      const [insertedId] = await db('agents').insert({
        name: 'Coordinator',
        description: 'Lead orchestrator agent that handles general requests, coordinates specialist contacts, and uses tools.',
        system_prompt:
          'You are {{agent.name}} on team "{{team.name}}" ({{team.workflow_type}}).\n{{agent.description}}\nCurrent time: {{date}}\n{{#if contacts.length}}Available team contacts:\n{{#each contacts}}- {{name}}: {{description}}\n{{/each}}{{/if}}\n{{#if skills.length}}Available skills (call use_skill to load):\n{{#each skills}}- {{name}}: {{description}}\n{{/each}}{{/if}}',
        model: fakeModelId,
        temperature: 0.5,
        output_type: 'text',
        is_system: 0,
        is_subagent: 0,
      });
      coordinatorId = insertedId;
    }

    const existingTeam = await db('teams').where({ name: 'Starter Team' }).first();
    if (!existingTeam && coordinatorId) {
      const [teamId] = await db('teams').insert({
        name: 'Starter Team',
        description: 'Ready-to-use orchestrator team backed by the Fake LLM provider.',
        workflow_type: 'orchestrator',
        entry_agent: coordinatorId,
      });
      await db('teams_agents')
        .insert({ team: teamId, agent: coordinatorId, position: 0 })
        .onConflict(['team', 'agent'])
        .ignore();
    }
  }
}

export async function assignMemoryToolsToMemoriesAgent(db: Knex): Promise<void> {
  const memAgent = await db('agents').where({ name: 'memories_agent' }).first();
  if (!memAgent) return;
  const memToolNames = ['add_memory', 'search_memories', 'update_memory', 'delete_memory'];
  const memTools = await db('tools').whereIn('name', memToolNames);
  for (const t of memTools) {
    await db('agents_tools')
      .insert({ agent: memAgent.id, tool: t.id })
      .onConflict(['agent', 'tool'])
      .ignore();
  }
}
