import { Router } from 'express';
import type { Knex } from 'knex';
import { z } from 'zod';
import { getLlmAdapter } from '../providers/index.ts';
import type { CompatibleWith, ProviderConfig } from '../providers/types.ts';
import { asyncHandler, parseId } from './helpers.ts';

const createProviderSchema = z.object({
  name: z.string().trim().min(1),
  description: z.string().nullable().optional(),
  base_url: z.string().trim().min(1),
  api_key: z.string().nullable().optional(),
  compatible_with: z.enum(['openai', 'anthropic', 'google', 'ollama', 'fake']),
});

const updateProviderSchema = createProviderSchema.partial();

const importModelsSchema = z.object({
  models: z
    .array(
      z.object({
        name: z.string().trim().min(1),
        type: z.enum(['llm', 'embedder', 'reranker']).default('llm'),
        context_size: z.number().int().positive().default(8192),
        is_reasoner: z.boolean().default(true),
        has_vision_capability: z.boolean().default(false),
        trained_tool_calling: z.boolean().default(true),
        description: z.string().nullable().optional(),
      }),
    )
    .min(1),
});

function sanitizeProvider(row: any) {
  const key = row.api_key as string | null;
  const masked = key ? `${key.slice(0, 4)}••••${key.slice(-4)}` : null;
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    base_url: row.base_url,
    compatible_with: row.compatible_with,
    has_api_key: Boolean(key),
    api_key_masked: masked,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export function createProvidersRouter(db: Knex): Router {
  const router = Router();

  router.get(
    '/',
    asyncHandler(async (req, res) => {
      const search = String(req.query.search || '').trim();
      const protocol = String(req.query.compatible_with || '').trim();
      let q = db('providers').orderBy('id', 'asc');
      if (search) {
        q = q.where((qb) => qb.where('name', 'like', `%${search}%`).orWhere('description', 'like', `%${search}%`));
      }
      if (protocol) {
        q = q.where({ compatible_with: protocol });
      }
      const rows = await q;
      res.json({ data: rows.map(sanitizeProvider) });
    }),
  );

  router.get(
    '/:id',
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const row = await db('providers').where({ id }).first();
      if (!row) {
        res.status(404).json({ error: 'Provider not found' });
        return;
      }
      res.json({ data: sanitizeProvider(row) });
    }),
  );

  router.post(
    '/',
    asyncHandler(async (req, res) => {
      const data = createProviderSchema.parse(req.body);
      const [id] = await db('providers').insert({
        name: data.name,
        description: data.description ?? null,
        base_url: data.base_url,
        api_key: data.api_key?.trim() || null,
        compatible_with: data.compatible_with,
      });
      const created = await db('providers').where({ id }).first();
      res.status(201).json({ data: sanitizeProvider(created) });
    }),
  );

  router.patch(
    '/:id',
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const existing = await db('providers').where({ id }).first();
      if (!existing) {
        res.status(404).json({ error: 'Provider not found' });
        return;
      }
      const data = updateProviderSchema.parse(req.body);
      const patch: Record<string, unknown> = { updated_at: db.fn.now() };
      if (data.name !== undefined) patch.name = data.name;
      if (data.description !== undefined) patch.description = data.description;
      if (data.base_url !== undefined) patch.base_url = data.base_url;
      if (data.compatible_with !== undefined) patch.compatible_with = data.compatible_with;
      if (data.api_key !== undefined) {
        patch.api_key = data.api_key === null ? null : data.api_key.trim() || null;
      }
      await db('providers').where({ id }).update(patch);
      const updated = await db('providers').where({ id }).first();
      res.json({ data: sanitizeProvider(updated) });
    }),
  );

  router.delete(
    '/:id',
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const count = await db('providers').where({ id }).del();
      if (!count) {
        res.status(404).json({ error: 'Provider not found' });
        return;
      }
      res.json({ data: { deleted: true, id } });
    }),
  );

  router.post(
    '/:id/fetch-models',
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const provider = (await db('providers').where({ id }).first()) as ProviderConfig | undefined;
      if (!provider) {
        res.status(404).json({ error: 'Provider not found' });
        return;
      }
      const adapter = getLlmAdapter(provider.compatible_with as CompatibleWith);
      const discovered = await adapter.listModels(provider);
      const existingRows = await db('models').where({ provider: id }).select('name');
      const existingNames = new Set(existingRows.map((r: any) => r.name));

      res.json({
        data: discovered.map((m) => ({
          ...m,
          already_imported: existingNames.has(m.name),
        })),
      });
    }),
  );

  router.post(
    '/:id/import-models',
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const provider = await db('providers').where({ id }).first();
      if (!provider) {
        res.status(404).json({ error: 'Provider not found' });
        return;
      }
      const { models } = importModelsSchema.parse(req.body);
      let inserted = 0;
      let skippedExisting = 0;

      for (const m of models) {
        const existing = await db('models').where({ provider: id, name: m.name }).first();
        if (existing) {
          // Preserve user-edited specs on existing models
          skippedExisting++;
          continue;
        }
        await db('models').insert({
          provider: id,
          name: m.name,
          type: m.type,
          context_size: m.context_size,
          is_reasoner: m.is_reasoner ? 1 : 0,
          has_vision_capability: m.has_vision_capability ? 1 : 0,
          trained_tool_calling: m.trained_tool_calling ? 1 : 0,
          description: m.description ?? null,
        });
        inserted++;
      }

      const allForProvider = await db('models').where({ provider: id }).orderBy('name', 'asc');
      res.status(201).json({ data: { inserted, skippedExisting, models: allForProvider } });
    }),
  );

  return router;
}
