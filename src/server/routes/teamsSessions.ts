import { Router } from 'express';
import type { Knex } from 'knex';
import { z } from 'zod';
import type { RunBroker } from '../engine/sseBroker.ts';
import type { WorkflowEngine } from '../engine/workflowRunner.ts';
import { asyncHandler, parseId } from './helpers.ts';

const teamAgentItemSchema = z.object({
  agent: z.number().int().positive(),
  position: z.number().int().min(0).default(0),
});

const teamSchema = z.object({
  name: z.string().trim().min(1),
  description: z.string().nullable().optional(),
  workflow_type: z.enum(['orchestrator', 'sequential', 'router', 'custom_dag']).default('orchestrator'),
  entry_agent: z.number().int().positive().nullable().optional(),
  workflow_config: z.string().nullable().optional(),
  output_contract: z.enum(['last_message', 'entry_agent_final', 'structured_json']).default('last_message'),
  output_schema: z.string().nullable().optional(),
  canvas_layout: z.string().nullable().optional(),
  agents: z.array(teamAgentItemSchema).default([]),
});

async function hydrateTeam(db: Knex, id: number) {
  const team = await db('teams')
    .leftJoin('agents as ea', 'teams.entry_agent', 'ea.id')
    .where('teams.id', id)
    .select('teams.*', 'ea.name as entry_agent_name')
    .first();
  if (!team) return null;

  const members = await db('teams_agents')
    .join('agents', 'teams_agents.agent', 'agents.id')
    .where('teams_agents.team', id)
    .orderBy('teams_agents.position', 'asc')
    .select('agents.id', 'agents.name', 'agents.description', 'teams_agents.position');

  return {
    ...team,
    agents: members,
  };
}

export function createTeamsAndSessionsRouters(
  db: Knex,
  engine: WorkflowEngine,
  broker: RunBroker,
): { teamsRouter: Router; sessionsRouter: Router } {
  const teamsRouter = Router();

  teamsRouter.get(
    '/',
    asyncHandler(async (req, res) => {
      const search = String(req.query.search || '').trim();
      const workflow = String(req.query.workflow_type || '').trim();
      let q = db('teams')
        .leftJoin('agents as ea', 'teams.entry_agent', 'ea.id')
        .select('teams.*', 'ea.name as entry_agent_name')
        .orderBy('teams.id', 'asc');
      if (search) {
        q = q.where((qb) => qb.where('teams.name', 'like', `%${search}%`).orWhere('teams.description', 'like', `%${search}%`));
      }
      if (workflow) {
        q = q.where('teams.workflow_type', workflow);
      }
      const rows = await q;
      const counts = await db('teams_agents').select('team').count('* as cnt').groupBy('team');
      const countMap = new Map<number, number>(counts.map((c: any) => [c.team, Number(c.cnt)]));
      res.json({
        data: rows.map((r: any) => ({ ...r, agent_count: countMap.get(r.id) || 0 })),
      });
    }),
  );

  teamsRouter.get(
    '/:id',
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const team = await hydrateTeam(db, id);
      if (!team) {
        res.status(404).json({ error: 'Team not found' });
        return;
      }
      res.json({ data: team });
    }),
  );

  teamsRouter.post(
    '/',
    asyncHandler(async (req, res) => {
      const data = teamSchema.parse(req.body);
      if ((data.workflow_type === 'orchestrator' || data.workflow_type === 'router') && !data.entry_agent) {
        res.status(400).json({ error: `entry_agent is required for workflow_type "${data.workflow_type}"` });
        return;
      }
      if (data.workflow_config) {
        JSON.parse(data.workflow_config);
      }

      if (data.output_schema) {
        JSON.parse(data.output_schema);
      }

      const teamId = await db.transaction(async (trx) => {
        const [id] = await trx('teams').insert({
          name: data.name,
          description: data.description ?? null,
          workflow_type: data.workflow_type,
          entry_agent: data.entry_agent ?? null,
          workflow_config: data.workflow_config ?? null,
          output_contract: data.output_contract,
          output_schema: data.output_schema ?? null,
          canvas_layout: data.canvas_layout ?? null,
        });

        const members = [...data.agents];
        if (data.entry_agent && !members.some((m) => m.agent === data.entry_agent)) {
          members.unshift({ agent: data.entry_agent, position: 0 });
        }

        for (let i = 0; i < members.length; i++) {
          await trx('teams_agents')
            .insert({
              team: id,
              agent: members[i].agent,
              position: members[i].position ?? i,
            })
            .onConflict(['team', 'agent'])
            .merge();
        }

        return id;
      });

      res.status(201).json({ data: await hydrateTeam(db, teamId) });
    }),
  );

  teamsRouter.patch(
    '/:id',
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const existing = await db('teams').where({ id }).first();
      if (!existing) {
        res.status(404).json({ error: 'Team not found' });
        return;
      }
      const data = teamSchema.partial().parse(req.body);
      const nextWorkflow = data.workflow_type ?? existing.workflow_type;
      const nextEntry = data.entry_agent !== undefined ? data.entry_agent : existing.entry_agent;

      if ((nextWorkflow === 'orchestrator' || nextWorkflow === 'router') && !nextEntry) {
        res.status(400).json({ error: `entry_agent is required for workflow_type "${nextWorkflow}"` });
        return;
      }
      if (data.workflow_config) {
        JSON.parse(data.workflow_config);
      }

      await db.transaction(async (trx) => {
        const patch: Record<string, unknown> = { updated_at: trx.fn.now() };
        if (data.name !== undefined) patch.name = data.name;
        if (data.description !== undefined) patch.description = data.description;
        if (data.workflow_type !== undefined) patch.workflow_type = data.workflow_type;
        if (data.entry_agent !== undefined) patch.entry_agent = data.entry_agent;
        if (data.workflow_config !== undefined) patch.workflow_config = data.workflow_config;
        if (data.output_contract !== undefined) patch.output_contract = data.output_contract;
        if (data.output_schema !== undefined) {
          if (data.output_schema) JSON.parse(data.output_schema);
          patch.output_schema = data.output_schema;
        }
        if (data.canvas_layout !== undefined) patch.canvas_layout = data.canvas_layout;

        await trx('teams').where({ id }).update(patch);

        if (data.agents !== undefined) {
          await trx('teams_agents').where({ team: id }).del();
          const members = [...data.agents];
          if (nextEntry && !members.some((m) => m.agent === nextEntry)) {
            members.unshift({ agent: nextEntry, position: 0 });
          }
          for (let i = 0; i < members.length; i++) {
            await trx('teams_agents')
              .insert({
                team: id,
                agent: members[i].agent,
                position: members[i].position ?? i,
              })
              .onConflict(['team', 'agent'])
              .merge();
          }
        } else if (nextEntry) {
          await trx('teams_agents')
            .insert({ team: id, agent: nextEntry, position: 0 })
            .onConflict(['team', 'agent'])
            .ignore();
        }
      });

      res.json({ data: await hydrateTeam(db, id) });
    }),
  );

  teamsRouter.delete(
    '/:id',
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const count = await db('teams').where({ id }).del();
      if (!count) {
        res.status(404).json({ error: 'Team not found' });
        return;
      }
      res.json({ data: { deleted: true, id } });
    }),
  );

  // --- SESSIONS ---
  const sessionsRouter = Router();
  const sessionCreateSchema = z
    .object({
      title: z.string().trim().min(1),
      description: z.string().nullable().optional(),
      team: z.number().int().positive().nullable().optional(),
      workflow: z.number().int().positive().nullable().optional(),
    })
    .refine((d) => Boolean(d.team || d.workflow), {
      message: 'Session must target either a team or a workflow.',
    });

  const sessionUpdateSchema = z.object({
    title: z.string().trim().min(1).optional(),
    description: z.string().nullable().optional(),
    team: z.number().int().positive().nullable().optional(),
    workflow: z.number().int().positive().nullable().optional(),
  });

  sessionsRouter.get(
    '/',
    asyncHandler(async (req, res) => {
      const search = String(req.query.search || '').trim();
      const teamId = req.query.team ? Number(req.query.team) : null;
      const workflowId = req.query.workflow ? Number(req.query.workflow) : null;
      let q = db('sessions')
        .leftJoin('teams', 'sessions.team', 'teams.id')
        .leftJoin('workflows', 'sessions.workflow', 'workflows.id')
        .select(
          'sessions.*',
          'teams.name as team_name',
          'teams.workflow_type',
          'workflows.name as workflow_name',
        )
        .orderBy('sessions.updated_at', 'desc')
        .orderBy('sessions.id', 'desc');
      if (search) {
        q = q.where((qb) => qb.where('sessions.title', 'like', `%${search}%`).orWhere('sessions.description', 'like', `%${search}%`));
      }
      if (teamId) {
        q = q.where('sessions.team', teamId);
      }
      if (workflowId) {
        q = q.where('sessions.workflow', workflowId);
      }
      res.json({ data: await q });
    }),
  );

  sessionsRouter.get(
    '/:id',
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const session = await db('sessions')
        .leftJoin('teams', 'sessions.team', 'teams.id')
        .leftJoin('workflows', 'sessions.workflow', 'workflows.id')
        .where('sessions.id', id)
        .select(
          'sessions.*',
          'teams.name as team_name',
          'teams.workflow_type',
          'workflows.name as workflow_name',
        )
        .first();
      if (!session) {
        res.status(404).json({ error: 'Session not found' });
        return;
      }
      const messages = await db('messages').where({ session: id }).orderBy('id', 'asc');
      res.json({ data: { ...session, messages } });
    }),
  );

  sessionsRouter.post(
    '/',
    asyncHandler(async (req, res) => {
      const data = sessionCreateSchema.parse(req.body);
      const [id] = await db('sessions').insert({
        title: data.title,
        description: data.description ?? null,
        team: data.team ?? null,
        workflow: data.workflow ?? null,
      });
      const created = await db('sessions').where({ id }).first();
      res.status(201).json({ data: created });
    }),
  );

  sessionsRouter.patch(
    '/:id',
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const data = sessionUpdateSchema.parse(req.body);
      const patch: Record<string, unknown> = { updated_at: db.fn.now() };
      if (data.title !== undefined) patch.title = data.title;
      if (data.description !== undefined) patch.description = data.description;
      if (data.team !== undefined) patch.team = data.team;
      if (data.workflow !== undefined) patch.workflow = data.workflow;
      const count = await db('sessions').where({ id }).update(patch);
      if (!count) {
        res.status(404).json({ error: 'Session not found' });
        return;
      }
      res.json({ data: await db('sessions').where({ id }).first() });
    }),
  );

  sessionsRouter.delete(
    '/:id',
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      broker.stopRun(id);
      const count = await db('sessions').where({ id }).del();
      if (!count) {
        res.status(404).json({ error: 'Session not found' });
        return;
      }
      res.json({ data: { deleted: true, id } });
    }),
  );

  sessionsRouter.post(
    '/:id/runs',
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const { prompt } = z.object({ prompt: z.string().trim().min(1) }).parse(req.body);
      const session = await db('sessions').where({ id }).first();
      if (!session) {
        res.status(404).json({ error: 'Session not found' });
        return;
      }

      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      broker.attachSubscriber(id, res);
      const runPromise = engine.runSessionPrompt(id, prompt);

      try {
        await runPromise;
      } catch (err: any) {
        if (!res.writableEnded) {
          res.write(`event: error\ndata: ${JSON.stringify({ message: err.message || String(err) })}\n\n`);
          res.end();
        }
      }
    }),
  );

  sessionsRouter.get(
    '/:id/events',
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      if (!broker.isRunning(id)) {
        res.write(`event: done\ndata: ${JSON.stringify({ sessionId: id, status: 'idle' })}\n\n`);
        res.end();
        return;
      }

      broker.attachSubscriber(id, res);
    }),
  );

  sessionsRouter.post(
    '/:id/messages/:messageId/approve',
    asyncHandler(async (req, res) => {
      const sessionId = parseId(req.params.id);
      const messageId = parseId(req.params.messageId);
      const body = z
        .object({
          approved: z.boolean(),
          note: z.string().optional(),
        })
        .parse(req.body);

      const resolved = broker.resolveApproval(sessionId, messageId, body);
      if (!resolved) {
        res.status(404).json({ error: 'No pending approval found for this message in an active run.' });
        return;
      }
      res.json({ data: { resolved: true, messageId, approved: body.approved } });
    }),
  );

  sessionsRouter.post(
    '/:id/stop',
    asyncHandler(async (req, res) => {
      const sessionId = parseId(req.params.id);
      const stopped = broker.stopRun(sessionId);
      res.json({ data: { stopped } });
    }),
  );

  return { teamsRouter, sessionsRouter };
}
