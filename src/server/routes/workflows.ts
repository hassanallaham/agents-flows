import { Router } from 'express';
import type { Knex } from 'knex';
import { z } from 'zod';
import type { RunBroker } from '../engine/sseBroker.ts';
import type { WorkflowEngine, WorkflowGraph } from '../engine/workflowRunner.ts';
import { asyncHandler, parseId } from './helpers.ts';

const workflowSchema = z.object({
  name: z.string().trim().min(1),
  description: z.string().nullable().optional(),
  graph_json: z.union([z.string(), z.record(z.string(), z.any())]),
  input_schema: z.string().nullable().optional(),
  is_reusable: z.boolean().default(true),
  is_template: z.boolean().default(false),
});

function parseGraph(raw: string | Record<string, any>): WorkflowGraph {
  const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (!parsed || !Array.isArray(parsed.nodes) || !Array.isArray(parsed.edges)) {
    const err = new Error('graph_json must contain nodes and edges arrays');
    (err as any).status = 400;
    throw err;
  }
  return parsed as WorkflowGraph;
}

export function createWorkflowsRouter(
  db: Knex,
  engine: WorkflowEngine,
  broker: RunBroker,
): Router {
  const router = Router();

  router.get(
    '/',
    asyncHandler(async (req, res) => {
      const search = String(req.query.search || '').trim();
      const isReusable = req.query.is_reusable;
      const isTemplate = req.query.is_template;

      let q = db('workflows').orderBy('updated_at', 'desc').orderBy('id', 'asc');
      if (search) {
        q = q.where((qb) => qb.where('name', 'like', `%${search}%`).orWhere('description', 'like', `%${search}%`));
      }
      if (isReusable === '0' || isReusable === '1') {
        q = q.where('is_reusable', Number(isReusable));
      }
      if (isTemplate === '0' || isTemplate === '1') {
        q = q.where('is_template', Number(isTemplate));
      }
      const rows = await q;
      res.json({ data: rows });
    }),
  );

  router.post(
    '/validate-graph',
    asyncHandler(async (req, res) => {
      const body = z.object({ graph: z.union([z.string(), z.record(z.string(), z.any())]) }).parse(req.body);
      const graph = parseGraph(body.graph);
      const result = await engine.validateWorkflowGraph(graph);
      res.json({ data: result });
    }),
  );

  router.get(
    '/:id',
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const row = await db('workflows').where({ id }).first();
      if (!row) {
        res.status(404).json({ error: 'Workflow not found' });
        return;
      }
      res.json({ data: row });
    }),
  );

  router.post(
    '/',
    asyncHandler(async (req, res) => {
      const data = workflowSchema.parse(req.body);
      const graph = parseGraph(data.graph_json);
      if (data.input_schema) JSON.parse(data.input_schema);

      const [id] = await db('workflows').insert({
        name: data.name,
        description: data.description ?? null,
        graph_json: JSON.stringify(graph),
        input_schema: data.input_schema ?? null,
        is_reusable: data.is_reusable ? 1 : 0,
        is_template: data.is_template ? 1 : 0,
        version: 1,
      });
      res.status(201).json({ data: await db('workflows').where({ id }).first() });
    }),
  );

  router.patch(
    '/:id',
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const existing = await db('workflows').where({ id }).first();
      if (!existing) {
        res.status(404).json({ error: 'Workflow not found' });
        return;
      }
      const data = workflowSchema.partial().parse(req.body);
      const patch: Record<string, unknown> = { updated_at: db.fn.now() };
      if (data.name !== undefined) patch.name = data.name;
      if (data.description !== undefined) patch.description = data.description;
      if (data.graph_json !== undefined) {
        const graph = parseGraph(data.graph_json);
        patch.graph_json = JSON.stringify(graph);
        patch.version = Number(existing.version || 1) + 1;
      }
      if (data.input_schema !== undefined) {
        if (data.input_schema) JSON.parse(data.input_schema);
        patch.input_schema = data.input_schema;
      }
      if (data.is_reusable !== undefined) patch.is_reusable = data.is_reusable ? 1 : 0;
      if (data.is_template !== undefined) patch.is_template = data.is_template ? 1 : 0;

      await db('workflows').where({ id }).update(patch);
      res.json({ data: await db('workflows').where({ id }).first() });
    }),
  );

  router.delete(
    '/:id',
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const count = await db('workflows').where({ id }).del();
      if (!count) {
        res.status(404).json({ error: 'Workflow not found' });
        return;
      }
      res.json({ data: { deleted: true, id } });
    }),
  );

  router.post(
    '/:id/clone',
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const existing = await db('workflows').where({ id }).first();
      if (!existing) {
        res.status(404).json({ error: 'Workflow not found' });
        return;
      }
      const requestedName = z.object({ name: z.string().trim().optional() }).parse(req.body || {}).name;
      let cloneName = requestedName || `${existing.name} (Copy)`;
      const collision = await db('workflows').where({ name: cloneName }).first();
      if (collision) {
        cloneName = `${cloneName} ${Date.now().toString().slice(-4)}`;
      }
      const [newId] = await db('workflows').insert({
        name: cloneName,
        description: existing.description,
        graph_json: existing.graph_json,
        input_schema: existing.input_schema,
        is_reusable: existing.is_reusable,
        is_template: 0,
        version: 1,
      });
      res.status(201).json({ data: await db('workflows').where({ id: newId }).first() });
    }),
  );

  router.post(
    '/:id/validate',
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const existing = await db('workflows').where({ id }).first();
      if (!existing) {
        res.status(404).json({ error: 'Workflow not found' });
        return;
      }
      const graph = parseGraph(existing.graph_json);
      const result = await engine.validateWorkflowGraph(graph);
      res.json({ data: result });
    }),
  );

  // Run a workflow directly in an auto-created or provided session and stream SSE
  router.post(
    '/:id/run',
    asyncHandler(async (req, res) => {
      const workflowId = parseId(req.params.id);
      const workflow = await db('workflows').where({ id: workflowId }).first();
      if (!workflow) {
        res.status(404).json({ error: 'Workflow not found' });
        return;
      }
      const { prompt, sessionId: requestedSessionId } = z
        .object({
          prompt: z.string().trim().min(1),
          sessionId: z.number().int().positive().optional(),
        })
        .parse(req.body);

      let sessionId = requestedSessionId;
      if (!sessionId) {
        const [newSid] = await db('sessions').insert({
          title: `Canvas Run: ${workflow.name}`,
          description: `Executed from Visual Studio for workflow #${workflow.id}`,
          team: null,
          workflow: workflow.id,
        });
        sessionId = newSid;
      }

      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      res.write(`event: session_bound\ndata: ${JSON.stringify({ sessionId, workflowId })}\n\n`);
      broker.attachSubscriber(sessionId, res);

      try {
        await engine.runSessionPrompt(sessionId, prompt);
      } catch (err: any) {
        if (!res.writableEnded) {
          res.write(`event: error\ndata: ${JSON.stringify({ message: err.message || String(err) })}\n\n`);
          res.end();
        }
      }
    }),
  );

  return router;
}
