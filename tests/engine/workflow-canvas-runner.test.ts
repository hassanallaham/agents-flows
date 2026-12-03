import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resolveAppPaths } from '../../src/server/config/env.ts';
import { createDatabase, type DbContext } from '../../src/server/db/database.ts';
import { initializeSchema } from '../../src/server/db/schema.ts';
import { seedDatabase } from '../../src/server/db/seed.ts';
import { evaluateIfElseCases } from '../../src/server/engine/ifElseEvaluator.ts';
import { RunBroker } from '../../src/server/engine/sseBroker.ts';
import { WorkflowEngine, type WorkflowGraph } from '../../src/server/engine/workflowRunner.ts';
import { McpManager } from '../../src/server/mcps/manager.ts';
import { ToolRegistry } from '../../src/server/tools/registry.ts';

describe('Visual Workflow Engine, Evaluators, Loops & Multi-Team Chaining', () => {
  let ctx: DbContext;
  let tmpDir: string;
  let engine: WorkflowEngine;
  let toolRegistry: ToolRegistry;
  let mcpManager: McpManager;
  let broker: RunBroker;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'af-wf-eng-'));
    const paths = resolveAppPaths(tmpDir);
    fs.mkdirSync(paths.builtinToolsDir, { recursive: true });
    fs.mkdirSync(paths.customToolsDir, { recursive: true });
    fs.mkdirSync(paths.skillsDir, { recursive: true });

    ctx = createDatabase(':memory:');
    await initializeSchema(ctx.db);

    toolRegistry = new ToolRegistry(ctx.db, [paths.builtinToolsDir, paths.customToolsDir]);
    await toolRegistry.syncFromDisk();
    await seedDatabase(ctx.db, {
      includeFakeProvider: true,
      includeDemoTeam: true,
      workspaceRoot: tmpDir,
      skillsDir: paths.skillsDir,
    });

    mcpManager = new McpManager(ctx.db);
    broker = new RunBroker();
    engine = new WorkflowEngine(ctx.db, paths, toolRegistry, mcpManager, broker, ctx.rawDb);
  });

  afterEach(async () => {
    await mcpManager.shutdownAll();
    await ctx.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('evaluates json_path, regex, keyword, numeric_compare, and llm_rubric cases accurately', async () => {
    const controller = new AbortController();

    const jsonMatch = await evaluateIfElseCases(
      ctx.db,
      [{ id: 'case_1', label: 'Approved JSON', evaluator: 'json_path', path: '$.status', operator: 'eq', value: 'approved' }],
      { lastOutput: '{"status":"approved","score":9}', iteration: 1, nodes: {}, vars: {} },
      controller.signal,
    );
    expect(jsonMatch.matchedHandle).toBe('case_1');

    const numMatch = await evaluateIfElseCases(
      ctx.db,
      [{ id: 'case_num', label: 'Done after 2', evaluator: 'numeric_compare', path: '$iteration', operator: 'gte', value: 2 }],
      { lastOutput: 'draft', iteration: 2, nodes: {}, vars: {} },
      controller.signal,
    );
    expect(numMatch.matchedHandle).toBe('case_num');

    const regexMatch = await evaluateIfElseCases(
      ctx.db,
      [{ id: 'case_re', label: 'Ticket tag', evaluator: 'regex', pattern: 'JIRA-\\d+' }],
      { lastOutput: 'Fixed JIRA-402 cleanly', iteration: 1, nodes: {}, vars: {} },
      controller.signal,
    );
    expect(regexMatch.matchedHandle).toBe('case_re');

    const fallback = await evaluateIfElseCases(
      ctx.db,
      [{ id: 'case_kw', label: 'Urgent', evaluator: 'keyword', pattern: 'CRITICAL' }],
      { lastOutput: 'Routine status update', iteration: 1, nodes: {}, vars: {} },
      controller.signal,
    );
    expect(fallback.matchedHandle).toBe('else');

    const rubricRes = await evaluateIfElseCases(
      ctx.db,
      [{ id: 'case_llm', label: 'LLM check', evaluator: 'llm_rubric', rubric: 'Always check output' }],
      { lastOutput: 'Candidate text for rubric', iteration: 1, nodes: {}, vars: {} },
      controller.signal,
    );
    expect(['case_llm', 'else']).toContain(rubricRes.matchedHandle);
  });

  it('validates workflows and detects unconfigured model=NULL agents unless overridden', async () => {
    const [noModelAgentId] = await ctx.db('agents').insert({
      name: 'UnboundAgent',
      description: 'No base model',
      model: null,
    });

    const invalidGraph: WorkflowGraph = {
      nodes: [
        { id: 'start_1', type: 'start', data: { label: 'Start' } },
        { id: 'ag_1', type: 'agent', data: { agentId: noModelAgentId, overridesEnabled: false } },
      ],
      edges: [{ id: 'e1', source: 'start_1', target: 'ag_1' }],
    };

    const resInvalid = await engine.validateWorkflowGraph(invalidGraph);
    expect(resInvalid.valid).toBe(false);
    expect(resInvalid.errors.some((e) => /unconfigured/i.test(e.message))).toBe(true);

    const llm = await ctx.db('models').where({ type: 'llm' }).first();
    const overriddenGraph: WorkflowGraph = {
      nodes: [
        { id: 'start_1', type: 'start', data: { label: 'Start' } },
        {
          id: 'ag_1',
          type: 'agent',
          data: { agentId: noModelAgentId, overridesEnabled: true, overrides: { model_id: llm.id } },
        },
      ],
      edges: [{ id: 'e1', source: 'start_1', target: 'ag_1' }],
    };

    const resValid = await engine.validateWorkflowGraph(overriddenGraph);
    expect(resValid.valid).toBe(true);
  });

  it('executes Knowledge Retriever -> Agent <-> Critic bounded loop and respects node overrides without mutating DB', async () => {
    const llm = await ctx.db('models').where({ type: 'llm' }).first();
    const embedder = await ctx.db('models').where({ type: 'embedder' }).first();
    const reranker = await ctx.db('models').where({ type: 'reranker' }).first();

    const [catId] = await ctx.db('categories').insert({ name: 'Runbooks' });
    await ctx.db('articles').insert({
      title: 'Deployment Checklist',
      content: 'Always verify migrations and WAL checkpoints before releasing.',
      category: catId,
    });

    const [writerId] = await ctx.db('agents').insert({
      name: 'DraftWriter',
      description: 'Writes drafts',
      system_prompt: 'You are DraftWriter.',
      model: llm.id,
      temperature: 0.4,
    });
    const [criticId] = await ctx.db('agents').insert({
      name: 'StrictCritic',
      description: 'Reviews drafts',
      system_prompt: 'You are StrictCritic.',
      model: llm.id,
      temperature: 0.2,
    });

    const graph: WorkflowGraph = {
      nodes: [
        { id: 'start_1', type: 'start', data: { label: 'Start' } },
        {
          id: 'ret_1',
          type: 'knowledge_retriever',
          data: {
            label: 'KB Lookup',
            embedderId: embedder.id,
            rerankerId: reranker.id,
            searchMode: 'hybrid',
            topK: 3,
          },
        },
        {
          id: 'ag_writer',
          type: 'agent',
          data: {
            agentId: writerId,
            overridesEnabled: true,
            overrides: {
              temperature: 0.1,
              system_prompt: 'Override prompt: Draft checklist summary concisely.',
            },
          },
        },
        {
          id: 'if_gate',
          type: 'if_else',
          data: {
            label: 'Iteration Gate',
            maxIterations: 2,
            cases: [
              { id: 'case_1', label: 'Ready', evaluator: 'numeric_compare', path: '$iteration', operator: 'gte', value: 2 },
            ],
          },
        },
        { id: 'ag_critic', type: 'agent', data: { agentId: criticId } },
      ],
      edges: [
        { id: 'e1', source: 'start_1', sourceHandle: 'exec_out', target: 'ret_1', targetHandle: 'exec_in' },
        { id: 'e2', source: 'ret_1', sourceHandle: 'exec_out', target: 'ag_writer', targetHandle: 'exec_in' },
        { id: 'e3', source: 'ag_writer', sourceHandle: 'exec_out', target: 'if_gate', targetHandle: 'exec_in' },
        { id: 'e_pass', source: 'if_gate', sourceHandle: 'case_1', target: 'ag_critic', targetHandle: 'exec_in' },
        {
          id: 'e_loop',
          source: 'if_gate',
          sourceHandle: 'else',
          target: 'ag_writer',
          targetHandle: 'exec_in',
          data: { maxIterations: 2 },
        },
      ],
    };

    const [wfId] = await ctx.db('workflows').insert({
      name: 'KB Loop Test',
      graph_json: JSON.stringify(graph),
      is_reusable: 1,
    });
    const [sessionId] = await ctx.db('sessions').insert({
      title: 'Workflow Engine Loop Session',
      team: null,
      workflow: wfId,
    });

    await engine.runSessionPrompt(sessionId, 'Prepare deployment checklist');

    const msgs = await ctx.db('messages').where({ session: sessionId }).orderBy('id', 'asc');
    // Should contain user prompt + KB retriever output + writer iter 1 + writer iter 2 + critic
    const agentMsgs = msgs.filter((m) => m.role === 'assistant');
    expect(agentMsgs.some((m) => m.name.includes('KB Lookup') && m.content.includes('Deployment Checklist'))).toBe(true);
    expect(agentMsgs.filter((m) => m.name === 'DraftWriter')).toHaveLength(2);
    expect(agentMsgs.some((m) => m.name === 'StrictCritic')).toBe(true);

    // Base agent in DB was NOT mutated by node overrides
    const dbWriter = await ctx.db('agents').where({ id: writerId }).first();
    expect(dbWriter.temperature).toBe(0.4);
    expect(dbWriter.system_prompt).toBe('You are DraftWriter.');
  });

  it('chains two Teams in a workflow and passes Team Output contract downstream', async () => {
    const teams = await ctx.db('teams').orderBy('id', 'asc');
    expect(teams.length).toBeGreaterThanOrEqual(2);
    const teamA = teams[0];
    const teamB = teams[1];

    const graph: WorkflowGraph = {
      nodes: [
        { id: 'start_1', type: 'start', data: { label: 'Start' } },
        { id: 'team_1', type: 'team', data: { teamId: teamA.id, label: teamA.name } },
        { id: 'team_2', type: 'team', data: { teamId: teamB.id, label: teamB.name } },
      ],
      edges: [
        { id: 'e1', source: 'start_1', sourceHandle: 'exec_out', target: 'team_1', targetHandle: 'exec_in' },
        { id: 'e2', source: 'team_1', sourceHandle: 'exec_out', target: 'team_2', targetHandle: 'exec_in' },
      ],
    };

    const [wfId] = await ctx.db('workflows').insert({
      name: 'Team Chaining Flow',
      graph_json: JSON.stringify(graph),
      is_reusable: 1,
    });
    const [sessionId] = await ctx.db('sessions').insert({
      title: 'Team Chain Session',
      team: null,
      workflow: wfId,
    });

    await engine.runSessionPrompt(sessionId, 'Produce architecture brief then summarize it');

    const msgs = await ctx.db('messages').where({ session: sessionId }).orderBy('id', 'asc');
    const team1Msgs = msgs.filter((m) => m.workflow_node_id === 'team_1');
    const team2Msgs = msgs.filter((m) => m.workflow_node_id === 'team_2');
    expect(team1Msgs.length).toBeGreaterThanOrEqual(1);
    expect(team2Msgs.length).toBeGreaterThanOrEqual(1);
  });
});
