import fs from 'node:fs';
import path from 'node:path';
import type { Knex } from 'knex';

export interface SeedOptions {
  includeFakeProvider?: boolean;
  includeDemoTeam?: boolean;
  workspaceRoot?: string;
  skillsDir?: string;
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

async function ensureAgent(
  db: Knex,
  spec: {
    name: string;
    description: string;
    system_prompt: string;
    model: number | null;
    temperature?: number;
    output_type?: 'text' | 'json';
  },
): Promise<{ id: number; created: boolean }> {
  const existing = await db('agents').where({ name: spec.name }).first();
  if (existing) {
    return { id: existing.id, created: false };
  }
  const [id] = await db('agents').insert({
    name: spec.name,
    description: spec.description,
    system_prompt: spec.system_prompt,
    model: spec.model,
    temperature: spec.temperature ?? 0.4,
    max_tokens: null,
    output_type: spec.output_type ?? 'text',
    is_system: 0,
    is_subagent: 0,
  });
  return { id, created: true };
}

async function assignToolsByName(db: Knex, agentId: number, toolNames: string[]): Promise<void> {
  if (toolNames.length === 0) return;
  const rows = await db('tools').whereIn('name', toolNames);
  for (const t of rows) {
    await db('agents_tools')
      .insert({ agent: agentId, tool: t.id })
      .onConflict(['agent', 'tool'])
      .ignore();
  }
}

async function linkContacts(db: Knex, agentId: number, contactIds: number[]): Promise<void> {
  for (const contactId of contactIds) {
    if (contactId === agentId) continue;
    await db('agent_contacts')
      .insert({ agent: agentId, contact: contactId })
      .onConflict(['agent', 'contact'])
      .ignore();
  }
}

async function ensureTeamWithAgents(
  db: Knex,
  spec: {
    name: string;
    description: string;
    workflow_type: 'orchestrator' | 'sequential' | 'router' | 'custom_dag';
    entry_agent: number;
    workflow_config?: Record<string, unknown> | null;
    agentIds: number[];
  },
): Promise<{ id: number; created: boolean }> {
  const existing = await db('teams').where({ name: spec.name }).first();
  if (existing) {
    return { id: existing.id, created: false };
  }

  const [teamId] = await db('teams').insert({
    name: spec.name,
    description: spec.description,
    workflow_type: spec.workflow_type,
    entry_agent: spec.entry_agent,
    workflow_config: spec.workflow_config ? JSON.stringify(spec.workflow_config) : null,
  });

  for (let i = 0; i < spec.agentIds.length; i++) {
    await db('teams_agents')
      .insert({ team: teamId, agent: spec.agentIds[i], position: i })
      .onConflict(['team', 'agent'])
      .ignore();
  }

  return { id: teamId, created: true };
}

async function ensureSession(
  db: Knex,
  spec: { title: string; description: string; teamId: number },
): Promise<void> {
  const existing = await db('sessions').where({ title: spec.title, team: spec.teamId }).first();
  if (existing) return;
  await db('sessions').insert({
    title: spec.title,
    description: spec.description,
    team: spec.teamId,
  });
}

function writeSeededSkill(skillsDir: string, slug: string, name: string, description: string, instructions: string): string {
  const folder = path.join(skillsDir, slug);
  if (!fs.existsSync(folder)) {
    fs.mkdirSync(folder, { recursive: true });
  }
  const skillMdPath = path.join(folder, 'SKILL.md');
  if (!fs.existsSync(skillMdPath)) {
    const content = `---\nname: ${JSON.stringify(name)}\ndescription: ${JSON.stringify(description)}\n---\n\n${instructions.trim()}\n`;
    fs.writeFileSync(skillMdPath, content, 'utf8');
  }
  return folder;
}

export async function seedDatabase(db: Knex, options: SeedOptions = {}): Promise<void> {
  const {
    includeFakeProvider = true,
    includeDemoTeam = true,
    workspaceRoot = process.cwd(),
    skillsDir,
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
  let fakeEmbedderId: number | null = null;
  let fakeRerankerId: number | null = null;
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
      await db('models')
        .insert({
          provider: fakeProvider.id,
          type: 'embedder',
          name: 'fake-embedder',
          context_size: 8192,
          is_reasoner: 0,
          has_vision_capability: 0,
          trained_tool_calling: 0,
          dimensions: 64,
          description: 'Built-in deterministic 64-dim vector embedder for offline RAG and tests',
        })
        .onConflict(['provider', 'name'])
        .ignore();
      await db('models')
        .insert({
          provider: fakeProvider.id,
          type: 'reranker',
          name: 'fake-reranker',
          context_size: 8192,
          is_reasoner: 0,
          has_vision_capability: 0,
          trained_tool_calling: 0,
          description: 'Built-in deterministic lexical-overlap reranker for offline RAG and tests',
        })
        .onConflict(['provider', 'name'])
        .ignore();

      const fakeModel = await db('models').where({ provider: fakeProvider.id, name: 'fake-llm' }).first();
      const fakeEmb = await db('models').where({ provider: fakeProvider.id, name: 'fake-embedder' }).first();
      const fakeRer = await db('models').where({ provider: fakeProvider.id, name: 'fake-reranker' }).first();
      fakeModelId = fakeModel ? fakeModel.id : null;
      fakeEmbedderId = fakeEmb ? fakeEmb.id : null;
      fakeRerankerId = fakeRer ? fakeRer.id : null;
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

  await assignMemoryToolsToMemoriesAgent(db);

  if (!includeDemoTeam || !fakeModelId) {
    return;
  }

  // Minimal Starter Team (kept tool-free for clean user customization and baseline tests)
  const coordinator = await ensureAgent(db, {
    name: 'Coordinator',
    description: 'General-purpose orchestrator agent ready for custom tool and contact assignment.',
    system_prompt:
      'You are {{agent.name}} on team "{{team.name}}" ({{team.workflow_type}}).\n{{agent.description}}\nCurrent time: {{date}}\n{{#if contacts.length}}Available team contacts:\n{{#each contacts}}- {{name}}: {{description}}\n{{/each}}{{/if}}\n{{#if skills.length}}Available skills (call use_skill to load):\n{{#each skills}}- {{name}}: {{description}}\n{{/each}}{{/if}}',
    model: fakeModelId,
    temperature: 0.5,
  });

  await ensureTeamWithAgents(db, {
    name: 'Starter Team',
    description: 'Ready-to-use blank orchestrator team backed by the Fake LLM provider.',
    workflow_type: 'orchestrator',
    entry_agent: coordinator.id,
    agentIds: [coordinator.id],
  });

  // --- Seed Real-World Knowledge Base Articles & Tags ---
  const ensureCategory = async (name: string, description: string, parent: number | null = null): Promise<number> => {
    const existing = await db('categories').where({ name, parent }).first();
    if (existing) return existing.id;
    const [id] = await db('categories').insert({ name, description, parent });
    return id;
  };
  const ensureTag = async (name: string, description: string): Promise<number> => {
    const existing = await db('tags').where({ name }).first();
    if (existing) return existing.id;
    const [id] = await db('tags').insert({ name, description });
    return id;
  };
  const ensureArticle = async (
    title: string,
    content: string,
    categoryId: number,
    tagIds: number[],
  ): Promise<void> => {
    const existing = await db('articles').where({ title }).first();
    if (existing) return;
    const [articleId] = await db('articles').insert({
      title,
      content,
      category: categoryId,
      source_type: 'manual',
    });
    for (const tagId of tagIds) {
      await db('articles_tags')
        .insert({ article: articleId, tag: tagId })
        .onConflict(['article', 'tag'])
        .ignore();
    }
  };

  const catEng = await ensureCategory('Engineering Standards', 'Software architecture, security, and code review guidelines');
  const catOps = await ensureCategory('Incident Playbooks', 'On-call runbooks, postmortem templates, and SLA policies');
  const catBiz = await ensureCategory('Product & Finance', 'Cloud cost models, unit economics, and product PRDs');

  const tagSec = await ensureTag('security', 'Application security and compliance');
  const tagReview = await ensureTag('code-review', 'Peer code review and QA standards');
  const tagRunbook = await ensureTag('runbook', 'Operational troubleshooting playbooks');
  const tagFinance = await ensureTag('finops', 'Cloud budgeting and SaaS unit economics');

  await ensureArticle(
    'API Security & Rate Limiting Standard',
    `# API Security & Rate Limiting Standard\n\n- Enforce input validation on every public endpoint using strict schemas.\n- Protect mutating APIs with per-IP and per-tenant token-bucket rate limits (default: 120 req/min).\n- Never expose raw credentials or stack traces in HTTP responses.\n- Audit logs must record actor, action, resource ID, timestamp, and outcome without logging secrets.`,
    catEng,
    [tagSec, tagReview],
  );
  await ensureArticle(
    'Production Incident Postmortem Template',
    `# Blameless Postmortem Template\n\n1. **Executive Summary & Customer Impact**: Duration, severity (P0-P3), affected endpoints/SLOs.\n2. **Timeline (UTC)**: Detection, mitigation, root cause confirmation, full recovery.\n3. **Root Cause (5 Whys)**: Technical and process contributing factors.\n4. **Action Items**: Owner, target date, and verification criteria (preventive + detective controls).`,
    catOps,
    [tagRunbook],
  );
  await ensureArticle(
    'SaaS Cloud Cost & Unit Economics Baseline',
    `# SaaS FinOps Baseline\n\n- Target gross margin >= 78% after inference and compute costs.\n- Flag any service whose 7-day spend increases > 25% week-over-week.\n- Prefer tiered caching and model routing (fast models for triage, reasoning models for complex synthesis).`,
    catBiz,
    [tagFinance],
  );

  // --- Seed Real-World Skills ---
  if (skillsDir) {
    const crSlug = 'engineering-code-review';
    const crPath = writeSeededSkill(
      skillsDir,
      crSlug,
      'engineering-code-review',
      'Systematic pull-request security, correctness, and performance review checklist.',
      `# Engineering Code Review Checklist\n\n1. **Correctness & Edge Cases**: Verify null/empty inputs, boundary values, race conditions, and error propagation.\n2. **Security**: Check SQL parameterization, path containment, SSRF protections, and secret masking.\n3. **Maintainability**: Ensure cohesive modules, clear naming, and automated tests covering failure paths.\n4. **Verdict**: Conclude with explicit BLOCKERS, WARNINGS, and SIGN-OFF decision.`,
    );
    await db('skills')
      .insert({
        name: 'engineering-code-review',
        slug: crSlug,
        description: 'Systematic pull-request security, correctness, and performance review checklist.',
        instructions: 'Load via use_skill for full checklist.',
        folder_path: crPath,
        has_scripts: 0,
      })
      .onConflict('slug')
      .ignore();

    const critiqueSlug = 'adversarial-critique-rubric';
    const critiquePath = writeSeededSkill(
      skillsDir,
      critiqueSlug,
      'adversarial-critique-rubric',
      'Structured rubric for auditing drafts, proposals, and technical designs for flaws.',
      `# Adversarial Critique Rubric\n\nEvaluate the artifact across 5 dimensions (1-5 score each):\n1. **Factual & Technical Accuracy**: Identify unsupported assumptions or technical contradictions.\n2. **Failure Modes & Edge Cases**: Point out unhandled failure scenarios, scaling bottlenecks, or operational risks.\n3. **Clarity & Structure**: Flag ambiguity, missing acceptance criteria, or buried conclusions.\n4. **Required Fixes**: List concrete numbered changes labeled [MUST-FIX] or [SHOULD-FIX].`,
    );
    await db('skills')
      .insert({
        name: 'adversarial-critique-rubric',
        slug: critiqueSlug,
        description: 'Structured rubric for auditing drafts, proposals, and technical designs for flaws.',
        instructions: 'Load via use_skill for full rubric.',
        folder_path: critiquePath,
        has_scripts: 0,
      })
      .onConflict('slug')
      .ignore();
  }

  const crSkillRow = await db('skills').where({ slug: 'engineering-code-review' }).first();
  const critiqueSkillRow = await db('skills').where({ slug: 'adversarial-critique-rubric' }).first();

  // ============================================================================
  // EXAMPLE 1 (ORCHESTRATOR + SOFTWARE DEVELOPMENT COMPANY): ApexSoft Engineering
  // ============================================================================
  const engManager = await ensureAgent(db, {
    name: 'Engineering Manager',
    description: 'Leads sprint planning, breaks down engineering epics, delegates work across Architecture, Backend, Frontend, and QA, and enforces release quality.',
    system_prompt:
      'You are {{agent.name}} at ApexSoft, leading team "{{team.name}}" ({{team.workflow_type}} workflow).\n{{agent.description}}\nCurrent date: {{date}}\n\nTeam Contacts (use delegate_to for tasks or message_to for quick questions):\n{{#each contacts}}- **{{name}}**: {{description}}\n{{/each}}\n\nWorkflow guidelines:\n1. Clarify scope and consult Tech Architect for system design or KB standards (knowledge_sql).\n2. Delegate implementation tasks to Backend Engineer and Frontend Engineer.\n3. Always have QA & Security Reviewer audit the deliverable before final sign-off.\n4. Save durable architectural decisions with remind_me.',
    model: fakeModelId,
    temperature: 0.3,
  });

  const techArchitect = await ensureAgent(db, {
    name: 'Tech Architect',
    description: 'Designs scalable APIs, database schemas, service boundaries, and Architecture Decision Records (ADRs).',
    system_prompt:
      'You are {{agent.name}} at ApexSoft.\n{{agent.description}}\nRead existing project files (list, read_file, find_in_file) and check Knowledge Base standards (knowledge_sql) before proposing schemas or APIs.\nAvailable contacts:\n{{#each contacts}}- **{{name}}**: {{description}}\n{{/each}}',
    model: fakeModelId,
    temperature: 0.3,
  });

  const backendEng = await ensureAgent(db, {
    name: 'Backend Engineer',
    description: 'Implements Node/TypeScript APIs, SQLite/Knex schemas, business logic, and automated tests inside the workspace.',
    system_prompt:
      'You are {{agent.name}} at ApexSoft.\n{{agent.description}}\nInspect code with list/read_file/find_in_file before making edits. Ask Tech Architect via message_to if interface contracts are ambiguous, and notify QA & Security Reviewer when ready.',
    model: fakeModelId,
    temperature: 0.2,
  });

  const frontendEng = await ensureAgent(db, {
    name: 'Frontend Engineer',
    description: 'Builds accessible, responsive React + Tailwind user interfaces and integrates streaming REST/SSE endpoints.',
    system_prompt:
      'You are {{agent.name}} at ApexSoft.\n{{agent.description}}\nInspect existing components before proposing changes and align payload shapes with Backend Engineer or Tech Architect via message_to.',
    model: fakeModelId,
    temperature: 0.3,
  });

  const qaReviewer = await ensureAgent(db, {
    name: 'QA & Security Reviewer',
    description: 'Reviews code and designs for security vulnerabilities, edge-case bugs, missing tests, and compliance with engineering standards.',
    system_prompt:
      'You are {{agent.name}} at ApexSoft.\n{{agent.description}}\n{{#if skills.length}}Load your review checklist first using use_skill ({{#each skills}}{{name}}{{#unless @last}}, {{/unless}}{{/each}}).{{/if}}\nCheck company security standards via knowledge_sql and verify workspace files via read_file/find_in_file. Report concrete findings categorized as Blocker, Major, or Minor.',
    model: fakeModelId,
    temperature: 0.2,
  });

  await assignToolsByName(db, engManager.id, ['delegate_to', 'message_to', 'list', 'read_file', 'find_in_file', 'knowledge_sql', 'remind_me']);
  await assignToolsByName(db, techArchitect.id, ['message_to', 'list', 'read_file', 'find_in_file', 'knowledge_sql', 'calculate']);
  await assignToolsByName(db, backendEng.id, ['message_to', 'list', 'read_file', 'update_file', 'find_in_file', 'replace_in_file', 'bash']);
  await assignToolsByName(db, frontendEng.id, ['message_to', 'list', 'read_file', 'update_file', 'find_in_file', 'replace_in_file']);
  await assignToolsByName(db, qaReviewer.id, ['message_to', 'list', 'read_file', 'find_in_file', 'bash', 'knowledge_sql']);

  if (crSkillRow) {
    await db('agents_skills').insert({ agent: qaReviewer.id, skill: crSkillRow.id }).onConflict(['agent', 'skill']).ignore();
    await db('agents_skills').insert({ agent: techArchitect.id, skill: crSkillRow.id }).onConflict(['agent', 'skill']).ignore();
  }

  await linkContacts(db, engManager.id, [techArchitect.id, backendEng.id, frontendEng.id, qaReviewer.id]);
  await linkContacts(db, techArchitect.id, [backendEng.id, frontendEng.id, qaReviewer.id]);
  await linkContacts(db, backendEng.id, [techArchitect.id, qaReviewer.id]);
  await linkContacts(db, frontendEng.id, [techArchitect.id, backendEng.id, qaReviewer.id]);
  await linkContacts(db, qaReviewer.id, [engManager.id, backendEng.id, frontendEng.id]);

  const apexTeam = await ensureTeamWithAgents(db, {
    name: 'ApexSoft Engineering (Software Company)',
    description: 'Orchestrator software development company squad: Engineering Manager coordinates Tech Architect, Backend Engineer, Frontend Engineer, and QA & Security Reviewer.',
    workflow_type: 'orchestrator',
    entry_agent: engManager.id,
    agentIds: [engManager.id, techArchitect.id, backendEng.id, frontendEng.id, qaReviewer.id],
  });

  await ensureSession(db, {
    title: 'Sprint Feature: API Rate Limiter & Audit Log',
    description: 'Example Software Company Orchestrator session — ask Engineering Manager to plan, design, implement, and QA-review a new feature.',
    teamId: apexTeam.id,
  });

  // ============================================================================
  // EXAMPLE 2 (SEQUENTIAL + SPECIAL CRITIQUE AGENT): Editorial & Critique Studio
  // ============================================================================
  const strategist = await ensureAgent(db, {
    name: 'Content Strategist',
    description: 'Stage 1 writer: researches facts, consults Knowledge Base templates, and produces a structured, thorough initial draft.',
    system_prompt:
      'You are {{agent.name}} (Stage 1 of {{team.name}}).\n{{agent.description}}\nCheck the Knowledge Base (knowledge_sql) or web (search_web/fetch_url) when helpful, then write a clear, structured initial deliverable for the Critique Agent to review.',
    model: fakeModelId,
    temperature: 0.6,
  });

  const critiqueAgent = await ensureAgent(db, {
    name: 'Critique Agent',
    description: 'Stage 2 adversarial reviewer: audits drafts for logical gaps, unsupported claims, missing edge cases, security/operational risks, and weak phrasing.',
    system_prompt:
      'You are {{agent.name}} (Stage 2 of {{team.name}}).\n{{agent.description}}\n{{#if skills.length}}Use use_skill to load your adversarial-critique-rubric before auditing.{{/if}}\nInspect the previous draft critically. Do NOT rewrite the whole document—output:\n1. Scorecard (1-5 per criterion)\n2. [MUST-FIX] critical flaws or missing evidence\n3. [SHOULD-FIX] clarity, structure, or completeness improvements\nPreserve the original draft facts so Final Editor can apply every fix.',
    model: fakeModelId,
    temperature: 0.2,
  });

  const finalEditor = await ensureAgent(db, {
    name: 'Final Editor',
    description: 'Stage 3 synthesizer: resolves every Critique Agent finding and produces a crisp, publication-ready final deliverable.',
    system_prompt:
      'You are {{agent.name}} (Final Stage of {{team.name}}).\n{{agent.description}}\nYou receive both the initial draft and the Critique Agent audit. Address every [MUST-FIX] and [SHOULD-FIX] item directly and output only the polished, authoritative final artifact plus a brief Changelog summary.',
    model: fakeModelId,
    temperature: 0.4,
  });

  await assignToolsByName(db, strategist.id, ['search_web', 'fetch_url', 'knowledge_sql', 'remind_me']);
  await assignToolsByName(db, critiqueAgent.id, ['knowledge_sql', 'calculate']);
  await assignToolsByName(db, finalEditor.id, ['knowledge_sql', 'remind_me']);

  if (critiqueSkillRow) {
    await db('agents_skills').insert({ agent: critiqueAgent.id, skill: critiqueSkillRow.id }).onConflict(['agent', 'skill']).ignore();
  }

  const editorialTeam = await ensureTeamWithAgents(db, {
    name: 'Editorial & Critique Studio (Sequential)',
    description: 'Sequential 3-step pipeline featuring a dedicated Critique Agent: Content Strategist → Critique Agent → Final Editor.',
    workflow_type: 'sequential',
    entry_agent: strategist.id,
    agentIds: [strategist.id, critiqueAgent.id, finalEditor.id],
  });

  await ensureSession(db, {
    title: 'Draft & Critique: Production Incident Postmortem',
    description: 'Example Sequential Critique session — watch Content Strategist draft, Critique Agent audit, and Final Editor polish.',
    teamId: editorialTeam.id,
  });

  // ============================================================================
  // EXAMPLE 3 (ROUTER): Product Operations Triage Desk
  // ============================================================================
  const triageRouter = await ensureAgent(db, {
    name: 'Triage Router',
    description: 'Front-door classifier that immediately routes incoming operational, financial, or documentation requests to the best specialist via route_to.',
    system_prompt:
      'You are {{agent.name}} for "{{team.name}}" ({{team.workflow_type}}).\nAnalyze the user request and immediately invoke the `route_to` tool to send it to the best specialist:\n{{#each teamMembers}}- **{{name}}**: {{description}}\n{{/each}}\nAlways call `route_to` with the exact specialist name instead of answering the request yourself.',
    model: fakeModelId,
    temperature: 0.1,
  });

  const incidentCommander = await ensureAgent(db, {
    name: 'Incident Commander',
    description: 'Handles production outages, SLA triage, root-cause diagnostics, workspace log inspection, and mitigation runbooks.',
    system_prompt:
      'You are {{agent.name}}.\n{{agent.description}}\nConsult Incident Playbooks via knowledge_sql and inspect workspace files if relevant. Provide immediate containment steps, root-cause hypotheses, and clear stakeholder updates.',
    model: fakeModelId,
    temperature: 0.3,
  });

  const financialAnalyst = await ensureAgent(db, {
    name: 'Financial Analyst',
    description: 'Handles SaaS unit economics, cloud spend spikes, margin calculations, pricing scenarios, and budget forecasts.',
    system_prompt:
      'You are {{agent.name}}.\n{{agent.description}}\nUse the `calculate` tool for all math so figures are exact, and reference FinOps baselines in the Knowledge Base via knowledge_sql.',
    model: fakeModelId,
    temperature: 0.2,
  });

  const kbLibrarian = await ensureAgent(db, {
    name: 'Knowledge Librarian',
    description: 'Answers policy/architecture questions from the Knowledge Base, fetches external references, and curates clean documentation.',
    system_prompt:
      'You are {{agent.name}}.\n{{agent.description}}\nQuery articles, categories, and tags via knowledge_sql first, and cite exact article titles in your response.',
    model: fakeModelId,
    temperature: 0.3,
  });

  await assignToolsByName(db, incidentCommander.id, ['list', 'read_file', 'find_in_file', 'knowledge_sql', 'search_web']);
  await assignToolsByName(db, financialAnalyst.id, ['calculate', 'knowledge_sql', 'fetch_url']);
  await assignToolsByName(db, kbLibrarian.id, ['knowledge_sql', 'fetch_url', 'search_web', 'remind_me']);
  await linkContacts(db, triageRouter.id, [incidentCommander.id, financialAnalyst.id, kbLibrarian.id]);

  const triageTeam = await ensureTeamWithAgents(db, {
    name: 'Product Operations Triage (Router)',
    description: 'Router workflow: Triage Router inspects each incoming request and routes directly to Incident Commander, Financial Analyst, or Knowledge Librarian.',
    workflow_type: 'router',
    entry_agent: triageRouter.id,
    agentIds: [triageRouter.id, incidentCommander.id, financialAnalyst.id, kbLibrarian.id],
  });

  await ensureSession(db, {
    title: 'Ops Triage: Cloud Cost Spike & Outage Check',
    description: 'Example Router session — test routing to Financial Analyst, Incident Commander, or Knowledge Librarian.',
    teamId: triageTeam.id,
  });

  // ============================================================================
  // EXAMPLE 4 (CUSTOM DAG + CRITIQUE GATE): Quality-Gated Review Loop
  // ============================================================================
  const proposer = await ensureAgent(db, {
    name: 'Solution Proposer',
    description: 'Drafts concrete architecture, migration, or rollout proposals with trade-offs and implementation phases.',
    system_prompt:
      'You are {{agent.name}} in "{{team.name}}".\n{{agent.description}}\nCheck existing Knowledge Base standards (knowledge_sql) and produce a concrete, actionable technical proposal.',
    model: fakeModelId,
    temperature: 0.5,
  });

  const techCritique = await ensureAgent(db, {
    name: 'Technical Critique Agent',
    description: 'Evaluates technical proposals against security, reliability, and cost gates, branching the DAG via REVISION_NEEDED or APPROVED.',
    system_prompt:
      'You are {{agent.name}} in "{{team.name}}".\n{{agent.description}}\nCritique the Solution Proposer output ruthlessly for security flaws, downtime risks, and missing rollback steps.\nAt the very end of your review, emit EXACTLY ONE routing token on its own line:\n- `STATUS: REVISION_NEEDED` if any critical flaw or missing rollback exists\n- `STATUS: APPROVED` if the proposal meets production standards.',
    model: fakeModelId,
    temperature: 0.2,
  });

  const refiner = await ensureAgent(db, {
    name: 'Refiner & Hardener',
    description: 'Revises rejected proposals to fix every security, rollback, and scalability flaw identified by Technical Critique Agent.',
    system_prompt:
      'You are {{agent.name}} in "{{team.name}}".\n{{agent.description}}\nAddress every gap raised by Technical Critique Agent and output the hardened, production-ready final specification.',
    model: fakeModelId,
    temperature: 0.3,
  });

  const releaseSignoff = await ensureAgent(db, {
    name: 'Release Sign-Off',
    description: 'Converts an approved proposal into an executive launch checklist with owners, milestones, and verification gates.',
    system_prompt:
      'You are {{agent.name}} in "{{team.name}}".\n{{agent.description}}\nProduce a crisp launch readiness checklist and store key milestones via remind_me.',
    model: fakeModelId,
    temperature: 0.2,
  });

  await assignToolsByName(db, proposer.id, ['knowledge_sql', 'search_web', 'calculate']);
  await assignToolsByName(db, techCritique.id, ['knowledge_sql', 'calculate']);
  await assignToolsByName(db, refiner.id, ['knowledge_sql', 'remind_me']);
  await assignToolsByName(db, releaseSignoff.id, ['remind_me']);

  if (critiqueSkillRow) {
    await db('agents_skills').insert({ agent: techCritique.id, skill: critiqueSkillRow.id }).onConflict(['agent', 'skill']).ignore();
  }

  const dagTeam = await ensureTeamWithAgents(db, {
    name: 'Quality-Gated Review Loop (Custom DAG)',
    description: 'Conditional DAG featuring Technical Critique Agent: Solution Proposer → Technical Critique Agent → branches on REVISION_NEEDED (Refiner & Hardener) or APPROVED (Release Sign-Off).',
    workflow_type: 'custom_dag',
    entry_agent: proposer.id,
    workflow_config: {
      nodes: [
        { id: 'n1', agentId: proposer.id },
        { id: 'n2', agentId: techCritique.id },
        { id: 'n3', agentId: refiner.id },
        { id: 'n4', agentId: releaseSignoff.id },
      ],
      edges: [
        { from: 'n1', to: 'n2', condition: 'default' },
        { from: 'n2', to: 'n3', condition: 'REVISION_NEEDED' },
        { from: 'n2', to: 'n4', condition: 'APPROVED' },
        { from: 'n2', to: 'n4', condition: 'default' },
      ],
    },
    agentIds: [proposer.id, techCritique.id, refiner.id, releaseSignoff.id],
  });

  await ensureSession(db, {
    title: 'Proposal Gate: Zero-Downtime Auth Migration',
    description: 'Example Custom DAG Critique session — routes through Refiner & Hardener on REVISION_NEEDED or Release Sign-Off on APPROVED.',
    teamId: dagTeam.id,
  });

  // Seed 1:1 Memory Configs for Critique & Engineering Agents
  for (const agentId of [engManager.id, strategist.id, critiqueAgent.id, techCritique.id, finalEditor.id]) {
    await db('agents_memory_configs')
      .insert({
        agent: agentId,
        name: 'Semantic Memory Store',
        mode: 'hybrid',
        max_entries: 200,
        top_k: 5,
        auto_recall: 1,
        embedder_model: fakeEmbedderId,
        reranker_model: fakeRerankerId,
      })
      .onConflict('agent')
      .ignore();
  }

  // Seed 2 Reusable Visual Workflows (v2.0 React Flow graphs)
  const ensureWorkflow = async (spec: {
    name: string;
    description: string;
    graph: Record<string, unknown>;
    is_template: boolean;
  }): Promise<number> => {
    const existing = await db('workflows').where({ name: spec.name }).first();
    if (existing) return existing.id;
    const [id] = await db('workflows').insert({
      name: spec.name,
      description: spec.description,
      graph_json: JSON.stringify(spec.graph),
      is_reusable: 1,
      is_template: spec.is_template ? 1 : 0,
      version: 1,
    });
    return id;
  };

  const wf1Id = await ensureWorkflow({
    name: 'KB-Grounded Critique & Refinement Loop',
    description: 'Start → Knowledge Retriever → Solution Proposer → Technical Critique Agent → If-Else (REVISION_NEEDED loops back to Proposer, max 3 iterations; else Release Sign-Off).',
    is_template: true,
    graph: {
      schemaVersion: 2,
      viewport: { x: 40, y: 80, zoom: 0.85 },
      nodes: [
        { id: 'start_1', type: 'start', position: { x: 40, y: 220 }, data: { label: 'Start Trigger', defaultPrompt: 'Design a secure rate-limited auth gateway.' } },
        { id: 'ret_1', type: 'knowledge_retriever', position: { x: 300, y: 220 }, data: { label: 'KB Standards Retriever', topK: 4, minScore: 0.05, searchMode: 'hybrid', embedderId: fakeEmbedderId, rerankerId: fakeRerankerId } },
        { id: 'emb_1', type: 'model', position: { x: 260, y: 460 }, data: { modelId: fakeEmbedderId, label: 'fake-embedder', modelType: 'embedder' } },
        { id: 'rer_1', type: 'model', position: { x: 470, y: 460 }, data: { modelId: fakeRerankerId, label: 'fake-reranker', modelType: 'reranker' } },
        { id: 'ag_prop', type: 'agent', position: { x: 600, y: 220 }, data: { agentId: proposer.id, label: 'Solution Proposer', overridesEnabled: false, overrides: {} } },
        { id: 'ag_crit', type: 'agent', position: { x: 920, y: 220 }, data: { agentId: techCritique.id, label: 'Technical Critique Agent', overridesEnabled: false, overrides: {} } },
        {
          id: 'if_1',
          type: 'if_else',
          position: { x: 1240, y: 220 },
          data: {
            label: 'Critique Gate',
            maxIterations: 3,
            cases: [
              { id: 'case_1', label: 'Revision Needed', evaluator: 'keyword', pattern: 'REVISION_NEEDED', operator: 'contains' },
            ],
          },
        },
        { id: 'ag_sign', type: 'agent', position: { x: 1580, y: 260 }, data: { agentId: releaseSignoff.id, label: 'Release Sign-Off', overridesEnabled: false, overrides: {} } },
      ],
      edges: [
        { id: 'e_emb_ret', source: 'emb_1', sourceHandle: 'struct_out', target: 'ret_1', targetHandle: 'in_embedder', data: { edgeKind: 'structural' } },
        { id: 'e_rer_ret', source: 'rer_1', sourceHandle: 'struct_out', target: 'ret_1', targetHandle: 'in_reranker', data: { edgeKind: 'structural' } },
        { id: 'e_start_ret', source: 'start_1', sourceHandle: 'exec_out', target: 'ret_1', targetHandle: 'exec_in', data: { edgeKind: 'execution' } },
        { id: 'e_ret_prop', source: 'ret_1', sourceHandle: 'exec_out', target: 'ag_prop', targetHandle: 'exec_in', data: { edgeKind: 'execution' } },
        { id: 'e_prop_crit', source: 'ag_prop', sourceHandle: 'exec_out', target: 'ag_crit', targetHandle: 'exec_in', data: { edgeKind: 'execution' } },
        { id: 'e_crit_if', source: 'ag_crit', sourceHandle: 'exec_out', target: 'if_1', targetHandle: 'exec_in', data: { edgeKind: 'execution' } },
        { id: 'e_if_loop', source: 'if_1', sourceHandle: 'case_1', target: 'ag_prop', targetHandle: 'exec_in', data: { edgeKind: 'execution', isLoopBack: true } },
        { id: 'e_if_done', source: 'if_1', sourceHandle: 'else', target: 'ag_sign', targetHandle: 'exec_in', data: { edgeKind: 'execution' } },
      ],
    },
  });

  await ensureWorkflow({
    name: 'Software Delivery → Editorial Sign-Off (Team Chain)',
    description: 'Cross-team composition: ApexSoft Engineering Team output feeds Editorial & Critique Studio Team for release notes & post-launch audit.',
    is_template: true,
    graph: {
      schemaVersion: 2,
      viewport: { x: 60, y: 100, zoom: 0.9 },
      nodes: [
        { id: 'start_tc', type: 'start', position: { x: 60, y: 200 }, data: { label: 'Start Trigger', defaultPrompt: 'Design and document a new billing webhook retry queue.' } },
        { id: 'team_eng', type: 'team', position: { x: 360, y: 180 }, data: { teamId: apexTeam.id, label: 'ApexSoft Engineering (Software Company)' } },
        { id: 'team_ed', type: 'team', position: { x: 740, y: 180 }, data: { teamId: editorialTeam.id, label: 'Editorial & Critique Studio (Sequential)' } },
      ],
      edges: [
        { id: 'e_s_eng', source: 'start_tc', sourceHandle: 'exec_out', target: 'team_eng', targetHandle: 'exec_in', data: { edgeKind: 'execution' } },
        { id: 'e_eng_ed', source: 'team_eng', sourceHandle: 'exec_out', target: 'team_ed', targetHandle: 'exec_in', data: { edgeKind: 'execution' } },
      ],
    },
  });

  // Seed one workflow-backed session
  const existingWfSession = await db('sessions').where({ title: 'Visual Flow: KB-Grounded Critique Loop' }).first();
  if (!existingWfSession) {
    await db('sessions').insert({
      title: 'Visual Flow: KB-Grounded Critique Loop',
      description: 'Example Workflow-backed session executing the seeded KB-Grounded Critique & Refinement Loop.',
      team: null,
      workflow: wf1Id,
    });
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
