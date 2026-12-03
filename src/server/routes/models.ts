import { Router } from 'express';
import type { Knex } from 'knex';
import { z } from 'zod';
import { asyncHandler, parseId } from './helpers.ts';

const createModelSchema = z.object({
  provider: z.number().int().positive(),
  type: z.enum(['llm', 'embedder', 'reranker']).default('llm'),
  name: z.string().trim().min(1),
  context_size: z.number().int().positive().default(8192),
  is_reasoner: z.boolean().default(true),
  has_vision_capability: z.boolean().default(false),
  trained_tool_calling: z.boolean().default(true),
  description: z.string().nullable().optional(),
});

const updateModelSchema = createModelSchema.partial();

export function createModelsRouter(db: Knex): Router {
  const router = Router();

  router.get(
    '/',
    asyncHandler(async (req, res) => {
      const search = String(req.query.search || '').trim();
      const providerId = req.query.provider ? Number(req.query.provider) : null;
      const type = String(req.query.type || '').trim();

      let q = db('models')
        .join('providers', 'models.provider', 'providers.id')
        .select(
          'models.*',
          'providers.name as provider_name',
          'providers.compatible_with as provider_protocol',
        )
        .orderBy('models.id', 'asc');

      if (search) {
        q = q.where((qb) =>
          qb.where('models.name', 'like', `%${search}%`).orWhere('models.description', 'like', `%${search}%`),
        );
      }
      if (providerId) {
        q = q.where('models.provider', providerId);
      }
      if (type) {
        q = q.where('models.type', type);
      }

      const rows = await q;
      res.json({ data: rows });
    }),
  );

  router.get(
    '/:id',
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const row = await db('models')
        .join('providers', 'models.provider', 'providers.id')
        .where('models.id', id)
        .select('models.*', 'providers.name as provider_name')
        .first();
      if (!row) {
        res.status(404).json({ error: 'Model not found' });
        return;
      }
      res.json({ data: row });
    }),
  );

  router.post(
    '/',
    asyncHandler(async (req, res) => {
      const data = createModelSchema.parse(req.body);
      const [id] = await db('models').insert({
        provider: data.provider,
        type: data.type,
        name: data.name,
        context_size: data.context_size,
        is_reasoner: data.is_reasoner ? 1 : 0,
        has_vision_capability: data.has_vision_capability ? 1 : 0,
        trained_tool_calling: data.trained_tool_calling ? 1 : 0,
        description: data.description ?? null,
      });
      const created = await db('models').where({ id }).first();
      res.status(201).json({ data: created });
    }),
  );

  router.patch(
    '/:id',
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const existing = await db('models').where({ id }).first();
      if (!existing) {
        res.status(404).json({ error: 'Model not found' });
        return;
      }
      const data = updateModelSchema.parse(req.body);
      const patch: Record<string, unknown> = {};
      if (data.provider !== undefined) patch.provider = data.provider;
      if (data.type !== undefined) patch.type = data.type;
      if (data.name !== undefined) patch.name = data.name;
      if (data.context_size !== undefined) patch.context_size = data.context_size;
      if (data.is_reasoner !== undefined) patch.is_reasoner = data.is_reasoner ? 1 : 0;
      if (data.has_vision_capability !== undefined) patch.has_vision_capability = data.has_vision_capability ? 1 : 0;
      if (data.trained_tool_calling !== undefined) patch.trained_tool_calling = data.trained_tool_calling ? 1 : 0;
      if (data.description !== undefined) patch.description = data.description;

      await db('models').where({ id }).update(patch);
      const updated = await db('models').where({ id }).first();
      res.json({ data: updated });
    }),
  );

  router.delete(
    '/:id',
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const count = await db('models').where({ id }).del();
      if (!count) {
        res.status(404).json({ error: 'Model not found' });
        return;
      }
      res.json({ data: { deleted: true, id } });
    }),
  );

  return router;
}
