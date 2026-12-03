import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Edge, Node } from '@xyflow/react';
import { detectCycleEdgeIds, validateCanvasConnection } from '../../src/client/workflow/graphRules.ts';
import { createAppRuntime, type AppRuntime } from '../../src/server/app.ts';

describe('Workflows API, Canvas Edge Binding Safeguards, Memory Config & KB Search', () => {
  let runtime: AppRuntime;
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'af-wf-api-'));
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

  it('validates client canvas connection rules and cycle edge detection', () => {
    const nodes: Node[] = [
      { id: 'p1', type: 'provider', position: { x: 0, y: 0 }, data: { providerId: 1 } },
      { id: 'm_llm', type: 'model', position: { x: 0, y: 100 }, data: { modelId: 1, modelType: 'llm' } },
      { id: 'm_emb', type: 'model', position: { x: 200, y: 100 }, data: { modelId: 2, modelType: 'embedder' } },
      { id: 'a1', type: 'agent', position: { x: 0, y: 200 }, data: { agentId: 1 } },
      { id: 'a2', type: 'agent', position: { x: 300, y: 200 }, data: { agentId: 2 } },
      { id: 'mem1', type: 'memory', position: { x: 0, y: 350 }, data: { agentId: 1 } },
    ];
    const edges: Edge[] = [
      { id: 'e_exec_1', source: 'a1', sourceHandle: 'exec_out', target: 'a2', targetHandle: 'exec_in' },
      { id: 'e_exec_2', source: 'a2', sourceHandle: 'exec_out', target: 'a1', targetHandle: 'exec_in' },
    ];

    // Embedder cannot wire into Agent's in_model port
    const badModel = validateCanvasConnection(
      { source: 'm_emb', sourceHandle: 'struct_out', target: 'a1', targetHandle: 'in_model' },
      nodes,
      edges,
    );
    expect(badModel.valid).toBe(false);

    // Embedder CAN wire into Memory's in_embedder port
    const okEmb = validateCanvasConnection(
      { source: 'm_emb', sourceHandle: 'struct_out', target: 'mem1', targetHandle: 'in_embedder' },
      nodes,
      edges,
    );
    expect(okEmb.valid).toBe(true);
    expect(okEmb.edgeKind).toBe('structural');

    // Cycle detection finds the back-edge on execution ports
    const backEdges = detectCycleEdgeIds(nodes, edges);
    expect(backEdges.size).toBe(1);
  });

  it('supports Workflows CRUD, clone, validate, and direct SSE workflow run', async () => {
    const listRes = await request(runtime.app).get('/api/workflows');
    expect(listRes.status).toBe(200);
    expect(listRes.body.data.length).toBeGreaterThanOrEqual(2);

    const firstWf = listRes.body.data[0];
    const cloneRes = await request(runtime.app).post(`/api/workflows/${firstWf.id}/clone`).send({ name: 'Cloned Studio Flow' });
    expect(cloneRes.status).toBe(201);
    expect(cloneRes.body.data.name).toBe('Cloned Studio Flow');

    const valRes = await request(runtime.app).post(`/api/workflows/${cloneRes.body.data.id}/validate`);
    expect(valRes.status).toBe(200);
    expect(valRes.body.data.valid).toBe(true);

    const runRes = await request(runtime.app)
      .post(`/api/workflows/${cloneRes.body.data.id}/run`)
      .send({ prompt: 'Run cloned flow smoke check' });
    expect(runRes.status).toBe(200);
    expect(runRes.headers['content-type']).toContain('text/event-stream');
    expect(runRes.text).toContain('event: session_bound');
    expect(runRes.text).toContain('event: node_started');
    expect(runRes.text).toContain('event: node_completed');
    expect(runRes.text).toContain('event: done');
  });

  it('guards entry_agent removal with 409 REASSIGN_ENTRY_AGENT_REQUIRED and unbinds agent LLM to NULL', async () => {
    const llmRes = await request(runtime.app).get('/api/models?type=llm');
    const llmId = llmRes.body.data[0].id;

    const ag1 = (
      await request(runtime.app)
        .post('/api/agents')
        .send({ name: 'LeadCanvas', description: 'Lead', model: llmId })
    ).body.data;
    const ag2 = (
      await request(runtime.app)
        .post('/api/agents')
        .send({ name: 'BackupCanvas', description: 'Backup', model: llmId })
    ).body.data;

    const team = (
      await request(runtime.app)
        .post('/api/teams')
        .send({
          name: 'Canvas Guard Team',
          workflow_type: 'orchestrator',
          entry_agent: ag1.id,
          agents: [
            { agent: ag1.id, position: 0 },
            { agent: ag2.id, position: 1 },
          ],
        })
    ).body.data;

    // Deleting starting agent without newEntryAgentId returns 409
    const blocked = await request(runtime.app)
      .delete('/api/canvas/sync-binding')
      .send({ kind: 'agent_team', agentId: ag1.id, teamId: team.id });
    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe('REASSIGN_ENTRY_AGENT_REQUIRED');

    // Reassigning to BackupCanvas succeeds
    const reassigned = await request(runtime.app)
      .delete('/api/canvas/sync-binding')
      .send({ kind: 'agent_team', agentId: ag1.id, teamId: team.id, newEntryAgentId: ag2.id });
    expect(reassigned.status).toBe(200);

    const updatedTeam = (await request(runtime.app).get(`/api/teams/${team.id}`)).body.data;
    expect(updatedTeam.entry_agent).toBe(ag2.id);

    // Deleting Model -> Agent binding leaves agents.model = NULL
    const unbound = await request(runtime.app)
      .delete('/api/canvas/sync-binding')
      .send({ kind: 'model_agent', modelId: null, agentId: ag1.id });
    expect(unbound.status).toBe(200);

    const agentAfter = (await request(runtime.app).get(`/api/agents/${ag1.id}`)).body.data;
    expect(agentAfter.model).toBeNull();
  });

  it('manages agent memory-config and KB vector reindex + search endpoints', async () => {
    const agents = (await request(runtime.app).get('/api/agents')).body.data.filter((a: any) => !a.is_system);
    const embedders = (await request(runtime.app).get('/api/models?type=embedder')).body.data;
    const rerankers = (await request(runtime.app).get('/api/models?type=reranker')).body.data;

    const putMem = await request(runtime.app)
      .put(`/api/agents/${agents[0].id}/memory-config`)
      .send({
        name: 'Vector Memory',
        mode: 'hybrid',
        max_entries: 150,
        top_k: 4,
        auto_recall: true,
        embedder_model: embedders[0].id,
        reranker_model: rerankers[0].id,
      });
    expect(putMem.status).toBe(200);
    expect(putMem.body.data.top_k).toBe(4);

    await request(runtime.app)
      .post('/api/kb/articles')
      .send({ title: 'API Spec Doc', content: 'Endpoints return JSON data envelopes with deterministic status codes.' });

    const reindex = await request(runtime.app).post('/api/kb/reindex').send({ embedderModelId: embedders[0].id });
    expect(reindex.status).toBe(200);
    expect(reindex.body.data.vectorEnabled).toBe(true);

    const searchRes = await request(runtime.app).post('/api/kb/search').send({
      query: 'JSON data envelopes',
      embedderModelId: embedders[0].id,
      rerankerModelId: rerankers[0].id,
      topK: 3,
      mode: 'hybrid',
    });
    expect(searchRes.status).toBe(200);
    expect(searchRes.body.data.length).toBeGreaterThanOrEqual(1);
    expect(searchRes.body.data[0].article_title).toBe('API Spec Doc');
  });
});
