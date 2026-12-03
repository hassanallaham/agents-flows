import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createAppRuntime, type AppRuntime } from '../../src/server/app.ts';

describe('Express API Integration Routes', () => {
  let runtime: AppRuntime;
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'af-api-'));
    runtime = await createAppRuntime({
      dbFilename: ':memory:',
      customRoot: tmpDir,
      watchFiles: false,
      seedOptions: { includeFakeProvider: true, includeDemoTeam: true, workspaceRoot: tmpDir },
    });
  });

  afterEach(async () => {
    await runtime.shutdown();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('fetches and imports models from Fake LLM provider without overwriting existing specs', async () => {
    const providersRes = await request(runtime.app).get('/api/providers');
    expect(providersRes.status).toBe(200);
    const fakeProvider = providersRes.body.data.find((p: any) => p.compatible_with === 'fake');
    expect(fakeProvider).toBeDefined();

    const fetchRes = await request(runtime.app).post(`/api/providers/${fakeProvider.id}/fetch-models`);
    expect(fetchRes.status).toBe(200);
    expect(fetchRes.body.data.length).toBeGreaterThanOrEqual(2);

    const importRes = await request(runtime.app)
      .post(`/api/providers/${fakeProvider.id}/import-models`)
      .send({ models: fetchRes.body.data });
    expect(importRes.status).toBe(201);
    expect(importRes.body.data.inserted).toBeGreaterThanOrEqual(1);
    expect(importRes.body.data.skippedExisting).toBeGreaterThanOrEqual(1);
  });

  it('creates agent, previews Handlebars template, creates team & session, and streams SSE response', async () => {
    const modelsRes = await request(runtime.app).get('/api/models?type=llm');
    const llmId = modelsRes.body.data[0].id;

    const previewRes = await request(runtime.app)
      .post('/api/agents/preview-prompt')
      .send({
        system_prompt: 'Hello {{agent.name}} on {{team.name}}',
        agent_name: 'Writer',
      });
    expect(previewRes.status).toBe(200);
    expect(previewRes.body.data.rendered).toContain('Hello Writer');

    const agentRes = await request(runtime.app)
      .post('/api/agents')
      .send({
        name: 'Writer',
        description: 'Writes clear summaries',
        system_prompt: 'You are {{agent.name}}.',
        model: llmId,
      });
    expect(agentRes.status).toBe(201);

    const teamRes = await request(runtime.app)
      .post('/api/teams')
      .send({
        name: 'Editorial',
        workflow_type: 'orchestrator',
        entry_agent: agentRes.body.data.id,
        agents: [],
      });
    expect(teamRes.status).toBe(201);
    expect(teamRes.body.data.agents).toHaveLength(1);

    const sessionRes = await request(runtime.app)
      .post('/api/sessions')
      .send({ title: 'API SSE Test', team: teamRes.body.data.id });
    expect(sessionRes.status).toBe(201);

    const runRes = await request(runtime.app)
      .post(`/api/sessions/${sessionRes.body.data.id}/runs`)
      .send({ prompt: 'Summarize SQLite WAL mode' });

    expect(runRes.status).toBe(200);
    expect(runRes.headers['content-type']).toContain('text/event-stream');
    expect(runRes.text).toContain('event: run_started');
    expect(runRes.text).toContain('event: token');
    expect(runRes.text).toContain('event: done');
  });

  it('manages Knowledge Base categories, tags, articles, and settings', async () => {
    const catRes = await request(runtime.app).post('/api/kb/categories').send({ name: 'Architecture' });
    expect(catRes.status).toBe(201);

    const tagRes = await request(runtime.app).post('/api/kb/tags').send({ name: 'sqlite' });
    expect(tagRes.status).toBe(201);

    const artRes = await request(runtime.app)
      .post('/api/kb/articles')
      .send({
        title: 'WAL Mode Notes',
        content: '# WAL\nGreat concurrency.',
        category: catRes.body.data.id,
        tags: [tagRes.body.data.id],
      });
    expect(artRes.status).toBe(201);
    expect(artRes.body.data.tags).toHaveLength(1);

    const settingsPut = await request(runtime.app)
      .put('/api/settings/engine_limits')
      .send({ max_tool_steps: 30, max_delegation_depth: 6, tool_timeout_ms: 25000 });
    expect(settingsPut.status).toBe(200);

    const settingsGet = await request(runtime.app).get('/api/settings');
    expect(settingsGet.body.data.engine_limits.max_tool_steps).toBe(30);
  });
});
