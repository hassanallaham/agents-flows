import { Router } from 'express';
import type { Knex } from 'knex';
import { z } from 'zod';
import { asyncHandler } from './helpers.ts';

const bindingSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('provider_model'),
    providerId: z.number().int().positive(),
    modelId: z.number().int().positive(),
  }),
  z.object({
    kind: z.literal('model_agent'),
    modelId: z.number().int().positive().nullable(),
    agentId: z.number().int().positive(),
  }),
  z.object({
    kind: z.literal('tool_agent'),
    toolId: z.number().int().positive(),
    agentId: z.number().int().positive(),
  }),
  z.object({
    kind: z.literal('memory_agent'),
    agentId: z.number().int().positive(),
    name: z.string().trim().min(1).optional(),
    mode: z.enum(['persistent', 'session_buffer', 'hybrid']).optional(),
  }),
  z.object({
    kind: z.literal('embedder_memory'),
    embedderId: z.number().int().positive().nullable(),
    agentId: z.number().int().positive(),
  }),
  z.object({
    kind: z.literal('reranker_memory'),
    rerankerId: z.number().int().positive().nullable(),
    agentId: z.number().int().positive(),
  }),
  z.object({
    kind: z.literal('agent_team'),
    agentId: z.number().int().positive(),
    teamId: z.number().int().positive(),
    newEntryAgentId: z.number().int().positive().nullable().optional(),
  }),
  z.object({
    kind: z.literal('entry_agent_team'),
    agentId: z.number().int().positive(),
    teamId: z.number().int().positive(),
  }),
]);

export function createCanvasRouter(db: Knex): Router {
  const router = Router();

  router.post(
    '/sync-binding',
    asyncHandler(async (req, res) => {
      const body = bindingSchema.parse(req.body);

      if (body.kind === 'provider_model') {
        await db('models').where({ id: body.modelId }).update({ provider: body.providerId });
      } else if (body.kind === 'model_agent') {
        await db('agents').where({ id: body.agentId }).update({ model: body.modelId, updated_at: db.fn.now() });
      } else if (body.kind === 'tool_agent') {
        await db('agents_tools')
          .insert({ agent: body.agentId, tool: body.toolId })
          .onConflict(['agent', 'tool'])
          .ignore();
      } else if (body.kind === 'memory_agent') {
        await db('agents_memory_configs')
          .insert({
            agent: body.agentId,
            name: body.name || 'Semantic Memory Store',
            mode: body.mode || 'hybrid',
          })
          .onConflict('agent')
          .ignore();
      } else if (body.kind === 'embedder_memory') {
        const existing = await db('agents_memory_configs').where({ agent: body.agentId }).first();
        if (existing) {
          await db('agents_memory_configs')
            .where({ agent: body.agentId })
            .update({ embedder_model: body.embedderId, updated_at: db.fn.now() });
        } else {
          await db('agents_memory_configs').insert({
            agent: body.agentId,
            embedder_model: body.embedderId,
          });
        }
      } else if (body.kind === 'reranker_memory') {
        const existing = await db('agents_memory_configs').where({ agent: body.agentId }).first();
        if (existing) {
          await db('agents_memory_configs')
            .where({ agent: body.agentId })
            .update({ reranker_model: body.rerankerId, updated_at: db.fn.now() });
        } else {
          await db('agents_memory_configs').insert({
            agent: body.agentId,
            reranker_model: body.rerankerId,
          });
        }
      } else if (body.kind === 'agent_team') {
        const maxPos = await db('teams_agents').where({ team: body.teamId }).max('position as m').first();
        await db('teams_agents')
          .insert({ team: body.teamId, agent: body.agentId, position: Number(maxPos?.m ?? -1) + 1 })
          .onConflict(['team', 'agent'])
          .ignore();
      } else if (body.kind === 'entry_agent_team') {
        await db.transaction(async (trx) => {
          await trx('teams_agents')
            .insert({ team: body.teamId, agent: body.agentId, position: 0 })
            .onConflict(['team', 'agent'])
            .ignore();
          await trx('teams').where({ id: body.teamId }).update({ entry_agent: body.agentId, updated_at: trx.fn.now() });
        });
      }

      res.json({ data: { synced: true, kind: body.kind } });
    }),
  );

  router.delete(
    '/sync-binding',
    asyncHandler(async (req, res) => {
      const body = bindingSchema.parse(req.body);

      if (body.kind === 'model_agent') {
        await db('agents').where({ id: body.agentId }).update({ model: null, updated_at: db.fn.now() });
      } else if (body.kind === 'tool_agent') {
        await db('agents_tools').where({ agent: body.agentId, tool: body.toolId }).del();
      } else if (body.kind === 'memory_agent') {
        await db('agents_memory_configs').where({ agent: body.agentId }).del();
      } else if (body.kind === 'embedder_memory') {
        await db('agents_memory_configs')
          .where({ agent: body.agentId })
          .update({ embedder_model: null, updated_at: db.fn.now() });
      } else if (body.kind === 'reranker_memory') {
        await db('agents_memory_configs')
          .where({ agent: body.agentId })
          .update({ reranker_model: null, updated_at: db.fn.now() });
      } else if (body.kind === 'agent_team') {
        const team = await db('teams').where({ id: body.teamId }).first();
        if (!team) {
          res.status(404).json({ error: 'Team not found' });
          return;
        }
        if (team.entry_agent === body.agentId) {
          if (!body.newEntryAgentId || body.newEntryAgentId === body.agentId) {
            res.status(409).json({
              error: 'Cannot remove starting agent without reassigning entry_agent to another member.',
              code: 'REASSIGN_ENTRY_AGENT_REQUIRED',
            });
            return;
          }
          await db.transaction(async (trx) => {
            await trx('teams_agents')
              .insert({ team: body.teamId, agent: body.newEntryAgentId!, position: 0 })
              .onConflict(['team', 'agent'])
              .ignore();
            await trx('teams')
              .where({ id: body.teamId })
              .update({ entry_agent: body.newEntryAgentId!, updated_at: trx.fn.now() });
            await trx('teams_agents').where({ team: body.teamId, agent: body.agentId }).del();
          });
        } else {
          await db('teams_agents').where({ team: body.teamId, agent: body.agentId }).del();
        }
      }

      res.json({ data: { removed: true, kind: body.kind } });
    }),
  );

  return router;
}
