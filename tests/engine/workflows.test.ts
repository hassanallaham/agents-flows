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
});
