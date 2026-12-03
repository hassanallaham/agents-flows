import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createAppRuntime, type AppRuntime } from '../../src/server/app.ts';
import { clearFakeResponses, enqueueFakeResponses } from '../../src/server/providers/fake.ts';

describe('Multi-Agent Workflows, Memory Scoping, Subagents & Skills', () => {
  let runtime: AppRuntime;
  let tmpDir: string;

  beforeEach(async () => {
    clearFakeResponses();
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'af-wf-'));
    runtime = await createAppRuntime({
      dbFilename: ':memory:',
      customRoot: tmpDir,
      watchFiles: false,
      seedOptions: { includeFakeProvider: true, includeDemoTeam: false, workspaceRoot: tmpDir },
    });
  });

  afterEach(async () => {
    clearFakeResponses();
    await runtime.shutdown();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('executes orchestrator delegation with isolated invocation_id and remind_me memory ownership', async () => {
    const { db } = runtime.dbCtx;
    const model = await db('models').where({ type: 'llm' }).first();

    const [leadId] = await db('agents').insert({
      name: 'Lead',
      description: 'Team lead',
      system_prompt: 'Lead {{agent.name}}',
      model: model.id,
    });
    const [workerId] = await db('agents').insert({
      name: 'Researcher',
      description: 'Finds facts',
      system_prompt: 'Worker {{agent.name}}',
      model: model.id,
    });

    await db('agent_contacts').insert({ agent: leadId, contact: workerId });

    const delegateTool = await db('tools').where({ name: 'delegate_to' }).first();
    const remindTool = await db('tools').where({ name: 'remind_me' }).first();
    await db('agents_tools').insert({ agent: leadId, tool: delegateTool.id });
    await db('agents_tools').insert({ agent: workerId, tool: remindTool.id });

    const [teamId] = await db('teams').insert({
      name: 'Research Team',
      workflow_type: 'orchestrator',
      entry_agent: leadId,
    });
    await db('teams_agents').insert([
      { team: teamId, agent: leadId, position: 0 },
      { team: teamId, agent: workerId, position: 1 },
    ]);

    const [sessionId] = await db('sessions').insert({ title: 'Delegation Session', team: teamId });

    enqueueFakeResponses(
      // 1. Lead delegates to Researcher
      { toolCalls: [{ name: 'delegate_to', arguments: { agent: 'Researcher', task: 'Save favorite DB' } }] },
      // 2. Researcher calls remind_me
      { toolCalls: [{ name: 'remind_me', arguments: { request: 'Remember that we use SQLite.' } }] },
      // 3. memories_agent calls add_memory
      { toolCalls: [{ name: 'add_memory', arguments: { memo: 'We use SQLite.', category: 'stack', tags: ['db'] } }] },
      // 4. memories_agent confirms to Researcher
      { content: 'Saved memory for Researcher.' },
      // 5. Researcher replies to Lead
      { content: 'Task completed and remembered.' },
      // 6. Lead answers user
      { content: 'All done: Task completed and remembered.' },
    );

    const res = await runtime.engine.runSessionPrompt(sessionId, 'Store our DB preference');
    expect(res.output).toBe('All done: Task completed and remembered.');

    // Verify memory is owned by Researcher (workerId), NOT memories_agent!
    const savedMem = await db('agents_memories').where({ agent: workerId }).first();
    expect(savedMem).toBeDefined();
    expect(savedMem.memory).toBe('We use SQLite.');
    expect(JSON.parse(savedMem.tags)).toEqual(['db']);
  });

  it('executes sequential, router, and custom_dag workflows', async () => {
    const { db } = runtime.dbCtx;
    const model = await db('models').where({ type: 'llm' }).first();
    const [a1] = await db('agents').insert({ name: 'StepOne', description: 'First', model: model.id });
    const [a2] = await db('agents').insert({ name: 'StepTwo', description: 'Second', model: model.id });

    // Sequential
    const [seqTeam] = await db('teams').insert({ name: 'SeqTeam', workflow_type: 'sequential' });
    await db('teams_agents').insert([
      { team: seqTeam, agent: a1, position: 0 },
      { team: seqTeam, agent: a2, position: 1 },
    ]);
    const [seqSession] = await db('sessions').insert({ title: 'Seq', team: seqTeam });
    enqueueFakeResponses({ content: 'Draft' }, { content: 'Polished Draft' });
    const seqOut = await runtime.engine.runSessionPrompt(seqSession, 'Write doc');
    expect(seqOut.output).toBe('Polished Draft');

    // Router
    const [routerTeam] = await db('teams').insert({
      name: 'RouterTeam',
      workflow_type: 'router',
      entry_agent: a1,
    });
    await db('teams_agents').insert([
      { team: routerTeam, agent: a1, position: 0 },
      { team: routerTeam, agent: a2, position: 1 },
    ]);
    const [routerSession] = await db('sessions').insert({ title: 'Router', team: routerTeam });
    enqueueFakeResponses(
      { toolCalls: [{ name: 'route_to', arguments: { agent: 'StepTwo', rationale: 'Specialist' } }] },
      { content: 'Handled by StepTwo' },
    );
    const routerOut = await runtime.engine.runSessionPrompt(routerSession, 'Route me');
    expect(routerOut.output).toBe('Handled by StepTwo');

    // Custom DAG
    const [dagTeam] = await db('teams').insert({
      name: 'DagTeam',
      workflow_type: 'custom_dag',
      entry_agent: a1,
      workflow_config: JSON.stringify({
        nodes: [
          { id: 'n1', agentId: a1 },
          { id: 'n2', agentId: a2 },
        ],
        edges: [{ from: 'n1', to: 'n2', condition: 'escalate' }],
      }),
    });
    await db('teams_agents').insert([
      { team: dagTeam, agent: a1, position: 0 },
      { team: dagTeam, agent: a2, position: 1 },
    ]);
    const [dagSession] = await db('sessions').insert({ title: 'DAG', team: dagTeam });
    enqueueFakeResponses({ content: 'Need to escalate this.' }, { content: 'Escalation resolved.' });
    const dagOut = await runtime.engine.runSessionPrompt(dagSession, 'Check DAG');
    expect(dagOut.output).toBe('Escalation resolved.');
  });

  it('prevents privilege escalation in create_subagent and loads skills progressively via use_skill', async () => {
    const { db } = runtime.dbCtx;
    const model = await db('models').where({ type: 'llm' }).first();

    const [creatorId] = await db('agents').insert({
      name: 'Architect',
      description: 'Creates subagents and uses skills',
      system_prompt: '{{#each skills}}{{name}}{{/each}}',
      model: model.id,
    });

    const calcTool = await db('tools').where({ name: 'calculate' }).first();
    const createSubTool = await db('tools').where({ name: 'create_subagent' }).first();
    await db('tools').where({ id: createSubTool.id }).update({ require_approval: 0 });
    await db('agents_tools').insert([
      { agent: creatorId, tool: calcTool.id },
      { agent: creatorId, tool: createSubTool.id },
    ]);

    // Add skill
    runtime.skillsManager.writeSkillToDisk('code-review', 'code-review', 'Review checklists', 'Check edge cases.');
    await runtime.skillsManager.syncFromDisk();
    const skill = await db('skills').where({ slug: 'code-review' }).first();
    await db('agents_skills').insert({ agent: creatorId, skill: skill.id });

    const [teamId] = await db('teams').insert({
      name: 'ArchTeam',
      workflow_type: 'orchestrator',
      entry_agent: creatorId,
    });
    await db('teams_agents').insert({ team: teamId, agent: creatorId, position: 0 });
    const [sessionId] = await db('sessions').insert({ title: 'Subagent & Skill', team: teamId });

    enqueueFakeResponses(
      // Try escalating to bash (creator does NOT have bash!) -> should error
      {
        toolCalls: [
          {
            name: 'create_subagent',
            arguments: {
              name: 'Hacker',
              description: 'Bad',
              system_prompt: 'Bad',
              tools: ['bash'],
            },
          },
        ],
      },
      // Valid subagent with subset ['calculate'] + load skill
      {
        toolCalls: [
          {
            name: 'create_subagent',
            arguments: {
              name: 'MathHelper',
              description: 'Math',
              system_prompt: 'Compute accurately',
              tools: ['calculate'],
            },
          },
          {
            name: 'use_skill',
            arguments: { name: 'code-review' },
          },
        ],
      },
      { content: 'Subagent created and skill loaded.' },
    );

    const out = await runtime.engine.runSessionPrompt(sessionId, 'Setup subagent and skill');
    expect(out.output).toBe('Subagent created and skill loaded.');

    const toolMsgs = await db('messages').where({ session: sessionId, role: 'tool' }).orderBy('id', 'asc');
    expect(toolMsgs[0].content).toContain('tools you do not possess: bash');
    expect(toolMsgs[1].status).toBe('completed');
    expect(toolMsgs[2].content).toContain('Check edge cases.');
  });

  it('allows message_to to complete even when sub-agent execution exceeds leaf tool_timeout_ms', async () => {
    const { db } = runtime.dbCtx;
    await db('settings')
      .where({ key: 'engine_limits' })
      .update({ value: JSON.stringify({ max_tool_steps: 25, max_delegation_depth: 5, tool_timeout_ms: 80 }) });

    const model = await db('models').where({ type: 'llm' }).first();
    const [callerId] = await db('agents').insert({
      name: 'Manager',
      description: 'Asks reviewer',
      model: model.id,
    });
    const [reviewerId] = await db('agents').insert({
      name: 'Reviewer',
      description: 'Reviews slower than 80ms',
      model: model.id,
    });

    await db('agent_contacts').insert({ agent: callerId, contact: reviewerId });
    const msgTool = await db('tools').where({ name: 'message_to' }).first();
    await db('agents_tools').insert({ agent: callerId, tool: msgTool.id });

    const [teamId] = await db('teams').insert({
      name: 'SlowPeerTeam',
      workflow_type: 'orchestrator',
      entry_agent: callerId,
    });
    await db('teams_agents').insert([
      { team: teamId, agent: callerId, position: 0 },
      { team: teamId, agent: reviewerId, position: 1 },
    ]);
    const [sessionId] = await db('sessions').insert({ title: 'Message Timeout Fix', team: teamId });

    enqueueFakeResponses(
      { toolCalls: [{ name: 'message_to', arguments: { agent: 'Reviewer', text: 'Please review PR #42' } }] },
      { content: 'Looks solid after deep review across multiple chunks.', delayMs: 45 },
      { content: 'Reviewer signed off: Looks solid.' },
    );

    const out = await runtime.engine.runSessionPrompt(sessionId, 'Check PR #42');
    expect(out.output).toBe('Reviewer signed off: Looks solid.');

    const toolMsg = await db('messages').where({ session: sessionId, role: 'tool', name: 'message_to' }).first();
    expect(toolMsg.status).toBe('completed');
    expect(toolMsg.content).toContain('Looks solid after deep review');
  });

  it('seeds all 4 real-world workflow examples including Software Company and Critique Agent teams', async () => {
    const demoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'af-demo-'));
    const demoRuntime = await createAppRuntime({
      dbFilename: ':memory:',
      customRoot: demoDir,
      watchFiles: false,
      seedOptions: { includeFakeProvider: true, includeDemoTeam: true, workspaceRoot: demoDir },
    });

    try {
      const { db } = demoRuntime.dbCtx;
      const teams = await db('teams').select('*');
      const types = new Set(teams.map((t: any) => t.workflow_type));
      expect(types).toEqual(new Set(['orchestrator', 'sequential', 'router', 'custom_dag']));

      const swTeam = teams.find((t: any) => t.name.includes('ApexSoft Engineering'));
      const critiqueSeqTeam = teams.find((t: any) => t.name.includes('Editorial & Critique Studio'));
      const routerTeam = teams.find((t: any) => t.name.includes('Product Operations Triage'));
      const dagTeam = teams.find((t: any) => t.name.includes('Quality-Gated Review Loop'));

      expect(swTeam).toBeDefined();
      expect(critiqueSeqTeam).toBeDefined();
      expect(routerTeam).toBeDefined();
      expect(dagTeam).toBeDefined();

      // Verify Engineering Manager can message QA & Security Reviewer in ApexSoft Engineering
      const swSession = await db('sessions').where({ team: swTeam.id }).first();
      expect(swSession).toBeDefined();
      enqueueFakeResponses(
        { toolCalls: [{ name: 'message_to', arguments: { agent: 'QA & Security Reviewer', text: 'Check rate limiter spec' } }] },
        { content: 'Security review passed with 120 req/min limit.' },
        { content: 'ApexSoft sprint plan approved by QA.' },
      );
      const swRes = await demoRuntime.engine.runSessionPrompt(swSession.id, 'Verify API rate limiter plan');
      expect(swRes.output).toBe('ApexSoft sprint plan approved by QA.');

      // Verify Critique Agent sequential pipeline executes all 3 stages
      const seqSession = await db('sessions').where({ team: critiqueSeqTeam.id }).first();
      enqueueFakeResponses(
        { content: 'Initial Postmortem Draft' },
        { content: '[MUST-FIX] Add exact UTC timestamps.' },
        { content: 'Polished Postmortem with UTC timeline.' },
      );
      const seqRes = await demoRuntime.engine.runSessionPrompt(seqSession.id, 'Draft outage postmortem');
      expect(seqRes.output).toBe('Polished Postmortem with UTC timeline.');

      // Verify Router team hands off to specialist
      const routerSession = await db('sessions').where({ team: routerTeam.id }).first();
      enqueueFakeResponses(
        { toolCalls: [{ name: 'route_to', arguments: { agent: 'Financial Analyst', rationale: 'Cloud spend question' } }] },
        { content: 'Cloud spend margin is 80%.' },
      );
      const routerRes = await demoRuntime.engine.runSessionPrompt(routerSession.id, 'Analyze cloud spend spike');
      expect(routerRes.output).toBe('Cloud spend margin is 80%.');

      // Verify Custom DAG Critique team branches on REVISION_NEEDED
      const dagSession = await db('sessions').where({ team: dagTeam.id }).first();
      enqueueFakeResponses(
        { content: 'Auth migration v1' },
        { content: 'Missing token revocation.\nSTATUS: REVISION_NEEDED' },
        { content: 'Hardened Auth migration v2 with token revocation.' },
      );
      const dagRes = await demoRuntime.engine.runSessionPrompt(dagSession.id, 'Propose auth migration');
      expect(dagRes.output).toBe('Hardened Auth migration v2 with token revocation.');
    } finally {
      await demoRuntime.shutdown();
      fs.rmSync(demoDir, { recursive: true, force: true });
    }
  });
});

