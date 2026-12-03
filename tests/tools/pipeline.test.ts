import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createAppRuntime, type AppRuntime } from '../../src/server/app.ts';
import { clearFakeResponses, enqueueFakeResponses } from '../../src/server/providers/fake.ts';
import { validateKnowledgeSql } from '../../src/server/services/knowledgeSql.ts';

describe('6-Step Tool Pipeline, Approval Gate & Security Guards', () => {
  let runtime: AppRuntime;
  let tmpDir: string;

  beforeEach(async () => {
    clearFakeResponses();
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'af-tools-'));
    runtime = await createAppRuntime({
      dbFilename: ':memory:',
      customRoot: tmpDir,
      watchFiles: false,
      seedOptions: { includeFakeProvider: true, includeDemoTeam: true, workspaceRoot: tmpDir },
    });
  });

  afterEach(async () => {
    clearFakeResponses();
    await runtime.shutdown();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('blocks hallucinated tools and invalid Zod inputs in the 6-step pipeline', async () => {
    const { db } = runtime.dbCtx;
    const coord = await db('agents').where({ name: 'Coordinator' }).first();
    const calcTool = await db('tools').where({ name: 'calculate' }).first();
    await db('agents_tools').insert({ agent: coord.id, tool: calcTool.id });

    const team = await db('teams').where({ name: 'Starter Team' }).first();
    const [sessionId] = await db('sessions').insert({ title: 'Tool Guard Test', team: team.id });

    // Turn 1: Hallucinated tool -> Turn 2: Invalid Zod input -> Turn 3: Valid calculate -> Turn 4: Final answer
    enqueueFakeResponses(
      { toolCalls: [{ id: 'tc1', name: 'invented_tool', arguments: {} }] },
      { toolCalls: [{ id: 'tc2', name: 'calculate', arguments: {} }] },
      { toolCalls: [{ id: 'tc3', name: 'calculate', arguments: { expression: '6 * 7' } }] },
      { content: 'The answer is 42.' },
    );

    const result = await runtime.engine.runSessionPrompt(sessionId, 'Compute 6*7');
    expect(result.output).toBe('The answer is 42.');

    const msgs = await db('messages').where({ session: sessionId, role: 'tool' }).orderBy('id', 'asc');
    expect(msgs).toHaveLength(3);
    expect(msgs[0].content).toContain('Do not invent tools');
    expect(msgs[0].content).toContain('calculate');
    expect(msgs[1].content).toContain('Invalid inputs for tool "calculate"');
    expect(msgs[2].content).toBe('42');
  });

  it('pauses on require_approval tool and injects optional user note on approve/reject', async () => {
    const { db } = runtime.dbCtx;
    const coord = await db('agents').where({ name: 'Coordinator' }).first();
    const updateTool = await db('tools').where({ name: 'update_file' }).first();
    await db('agents_tools').insert({ agent: coord.id, tool: updateTool.id });

    const team = await db('teams').where({ name: 'Starter Team' }).first();
    const [sessionId] = await db('sessions').insert({ title: 'Approval Test', team: team.id });

    enqueueFakeResponses(
      {
        toolCalls: [
          {
            id: 'tc_write',
            name: 'update_file',
            arguments: { filePath: 'hello.txt', text: 'world' },
          },
        ],
      },
      { content: 'File updated with your note.' },
    );

    const runPromise = runtime.engine.runSessionPrompt(sessionId, 'Write hello.txt');

    // Poll until pending_approval message appears
    let pendingMsg: any = null;
    for (let i = 0; i < 40; i++) {
      pendingMsg = await db('messages')
        .where({ session: sessionId, status: 'pending_approval' })
        .first();
      if (pendingMsg) break;
      await new Promise((r) => setTimeout(r, 20));
    }

    expect(pendingMsg).toBeDefined();
    expect(pendingMsg.name).toBe('update_file');

    const resolved = runtime.broker.resolveApproval(sessionId, pendingMsg.id, {
      approved: true,
      note: 'Please verify formatting',
    });
    expect(resolved).toBe(true);

    const res = await runPromise;
    expect(res.output).toBe('File updated with your note.');
    expect(fs.readFileSync(path.join(tmpDir, 'hello.txt'), 'utf8')).toBe('world');

    const toolRow = await db('messages').where({ id: pendingMsg.id }).first();
    expect(toolRow.status).toBe('completed');
    expect(toolRow.approval_note).toBe('Please verify formatting');
    expect(toolRow.content).toContain('[User note: Please verify formatting]');
  });

  it('restricts knowledge_sql strictly to Knowledge Base tables', () => {
    expect(validateKnowledgeSql('SELECT * FROM articles JOIN categories ON articles.category = categories.id').isWrite).toBe(false);
    expect(validateKnowledgeSql("INSERT INTO tags (name) VALUES ('rag')").isWrite).toBe(true);
    expect(() => validateKnowledgeSql('SELECT api_key FROM providers')).toThrow(/forbidden/i);
    expect(() => validateKnowledgeSql('DROP TABLE sessions')).toThrow(/not allowed/i);
    expect(() => validateKnowledgeSql('PRAGMA table_info(agents)')).toThrow(/not allowed/i);
  });
});
