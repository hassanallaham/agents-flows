import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import type { Knex } from 'knex';
import multer from 'multer';
import { z } from 'zod';
import type Database from 'better-sqlite3';
import type { AppPaths } from '../config/env.ts';
import { fetchUrlAsMarkdown } from '../services/fetchUrl.ts';
import { hashMemoryText, resolveWithinWorkspace } from '../services/security.ts';
import { reindexAgentMemories, reindexKnowledgeBase, searchKnowledgeBase } from '../services/vectorIndex.ts';
import { asyncHandler, parseId } from './helpers.ts';

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });

export function createMemoriesKbSettingsRouters(
  db: Knex,
  paths: AppPaths,
  rawDb: Database.Database | null = null,
): { memoriesRouter: Router; kbRouter: Router; settingsRouter: Router } {
  // --- MEMORIES ---
  const memoriesRouter = Router();
  const memorySchema = z.object({
    agent: z.number().int().positive(),
    category: z.string().nullable().optional(),
    tags: z.array(z.string()).default([]),
    memory: z.string().trim().min(1),
  });

  memoriesRouter.get(
    '/',
    asyncHandler(async (req, res) => {
      const agentId = req.query.agent ? Number(req.query.agent) : null;
      const category = String(req.query.category || '').trim();
      const search = String(req.query.search || '').trim();
      const tag = String(req.query.tag || '').trim().toLowerCase();

      let q = db('agents_memories')
        .join('agents', 'agents_memories.agent', 'agents.id')
        .select('agents_memories.*', 'agents.name as agent_name')
        .orderBy('agents_memories.updated_at', 'desc');

      if (agentId) q = q.where('agents_memories.agent', agentId);
      if (category) q = q.where('agents_memories.category', category);
      if (search) q = q.where('agents_memories.memory', 'like', `%${search}%`);

      const rows = await q;
      const mapped = rows
        .map((r: any) => ({ ...r, tags: JSON.parse(r.tags || '[]') as string[] }))
        .filter((r: any) => (!tag ? true : r.tags.includes(tag)));

      res.json({ data: mapped });
    }),
  );

  memoriesRouter.post(
    '/',
    asyncHandler(async (req, res) => {
      const data = memorySchema.parse(req.body);
      const normalizedTags = data.tags.map((t) => t.trim().toLowerCase()).filter(Boolean);
      const [id] = await db('agents_memories').insert({
        agent: data.agent,
        category: data.category?.trim() || null,
        tags: JSON.stringify(normalizedTags),
        memory: data.memory,
        memory_hash: hashMemoryText(data.memory),
      });
      const row = await db('agents_memories').where({ id }).first();
      res.status(201).json({ data: { ...row, tags: JSON.parse(row.tags || '[]') } });
    }),
  );

  memoriesRouter.patch(
    '/:id',
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const existing = await db('agents_memories').where({ id }).first();
      if (!existing) {
        res.status(404).json({ error: 'Memory not found' });
        return;
      }
      const data = memorySchema.partial().parse(req.body);
      const patch: Record<string, unknown> = { updated_at: db.fn.now() };
      if (data.agent !== undefined) patch.agent = data.agent;
      if (data.category !== undefined) patch.category = data.category?.trim() || null;
      if (data.tags !== undefined) {
        patch.tags = JSON.stringify(data.tags.map((t) => t.trim().toLowerCase()).filter(Boolean));
      }
      if (data.memory !== undefined) {
        patch.memory = data.memory;
        patch.memory_hash = hashMemoryText(data.memory);
      }
      await db('agents_memories').where({ id }).update(patch);
      const updated = await db('agents_memories').where({ id }).first();
      res.json({ data: { ...updated, tags: JSON.parse(updated.tags || '[]') } });
    }),
  );

  memoriesRouter.delete(
    '/:id',
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const count = await db('agents_memories').where({ id }).del();
      if (!count) {
        res.status(404).json({ error: 'Memory not found' });
        return;
      }
      res.json({ data: { deleted: true, id } });
    }),
  );

  memoriesRouter.get(
    '/configs',
    asyncHandler(async (_req, res) => {
      const rows = await db('agents_memory_configs')
        .join('agents', 'agents_memory_configs.agent', 'agents.id')
        .leftJoin('models as emb', 'agents_memory_configs.embedder_model', 'emb.id')
        .leftJoin('models as rer', 'agents_memory_configs.reranker_model', 'rer.id')
        .select(
          'agents_memory_configs.*',
          'agents.name as agent_name',
          'emb.name as embedder_name',
          'rer.name as reranker_name',
        )
        .orderBy('agents_memory_configs.id', 'asc');
      res.json({ data: rows });
    }),
  );

  memoriesRouter.post(
    '/reindex',
    asyncHandler(async (req, res) => {
      if (!rawDb) {
        res.status(503).json({ error: 'Vector database handle is not available.' });
        return;
      }
      const body = z
        .object({
          agentId: z.number().int().positive().optional(),
          embedderModelId: z.number().int().positive().optional(),
        })
        .parse(req.body || {});
      const result = await reindexAgentMemories(db, rawDb, body.agentId, body.embedderModelId);
      res.json({ data: result });
    }),
  );

  // --- KNOWLEDGE BASE ---
  const kbRouter = Router();

  kbRouter.get(
    '/categories',
    asyncHandler(async (req, res) => {
      const search = String(req.query.search || '').trim();
      let q = db('categories').orderBy('name', 'asc');
      if (search) q = q.where('name', 'like', `%${search}%`);
      const rows = await q;
      res.json({ data: rows });
    }),
  );

  kbRouter.post(
    '/categories',
    asyncHandler(async (req, res) => {
      const data = z
        .object({
          name: z.string().trim().min(1),
          description: z.string().nullable().optional(),
          parent: z.number().int().positive().nullable().optional(),
        })
        .parse(req.body);
      const [id] = await db('categories').insert({
        name: data.name,
        description: data.description ?? null,
        parent: data.parent ?? null,
      });
      res.status(201).json({ data: await db('categories').where({ id }).first() });
    }),
  );

  kbRouter.patch(
    '/categories/:id',
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const data = z
        .object({
          name: z.string().trim().min(1).optional(),
          description: z.string().nullable().optional(),
          parent: z.number().int().positive().nullable().optional(),
        })
        .parse(req.body);
      const count = await db('categories').where({ id }).update(data);
      if (!count) {
        res.status(404).json({ error: 'Category not found' });
        return;
      }
      res.json({ data: await db('categories').where({ id }).first() });
    }),
  );

  kbRouter.delete(
    '/categories/:id',
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const count = await db('categories').where({ id }).del();
      if (!count) {
        res.status(404).json({ error: 'Category not found' });
        return;
      }
      res.json({ data: { deleted: true, id } });
    }),
  );

  kbRouter.get(
    '/tags',
    asyncHandler(async (req, res) => {
      const search = String(req.query.search || '').trim();
      let q = db('tags').orderBy('name', 'asc');
      if (search) q = q.where('name', 'like', `%${search}%`);
      res.json({ data: await q });
    }),
  );

  kbRouter.post(
    '/tags',
    asyncHandler(async (req, res) => {
      const data = z
        .object({
          name: z.string().trim().min(1),
          description: z.string().nullable().optional(),
        })
        .parse(req.body);
      const [id] = await db('tags').insert({ name: data.name, description: data.description ?? null });
      res.status(201).json({ data: await db('tags').where({ id }).first() });
    }),
  );

  kbRouter.patch(
    '/tags/:id',
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const data = z
        .object({
          name: z.string().trim().min(1).optional(),
          description: z.string().nullable().optional(),
        })
        .parse(req.body);
      const count = await db('tags').where({ id }).update(data);
      if (!count) {
        res.status(404).json({ error: 'Tag not found' });
        return;
      }
      res.json({ data: await db('tags').where({ id }).first() });
    }),
  );

  kbRouter.delete(
    '/tags/:id',
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const count = await db('tags').where({ id }).del();
      if (!count) {
        res.status(404).json({ error: 'Tag not found' });
        return;
      }
      res.json({ data: { deleted: true, id } });
    }),
  );

  async function hydrateArticles(rows: any[]) {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const links = await db('articles_tags')
      .join('tags', 'articles_tags.tag', 'tags.id')
      .whereIn('articles_tags.article', ids)
      .select('articles_tags.article', 'tags.id', 'tags.name');
    const tagMap = new Map<number, Array<{ id: number; name: string }>>();
    for (const l of links) {
      const arr = tagMap.get(l.article) || [];
      arr.push({ id: l.id, name: l.name });
      tagMap.set(l.article, arr);
    }
    return rows.map((r) => ({ ...r, tags: tagMap.get(r.id) || [] }));
  }

  kbRouter.get(
    '/articles',
    asyncHandler(async (req, res) => {
      const search = String(req.query.search || '').trim();
      const category = req.query.category ? Number(req.query.category) : null;
      const tagId = req.query.tag ? Number(req.query.tag) : null;

      let q = db('articles')
        .leftJoin('categories', 'articles.category', 'categories.id')
        .select('articles.*', 'categories.name as category_name')
        .orderBy('articles.updated_at', 'desc');

      if (search) {
        q = q.where((qb) => qb.where('articles.title', 'like', `%${search}%`).orWhere('articles.content', 'like', `%${search}%`));
      }
      if (category) {
        q = q.where('articles.category', category);
      }
      if (tagId) {
        q = q.whereExists(
          db('articles_tags').whereRaw('articles_tags.article = articles.id').andWhere('articles_tags.tag', tagId),
        );
      }

      const rows = await q;
      res.json({ data: await hydrateArticles(rows) });
    }),
  );

  kbRouter.get(
    '/articles/:id',
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const row = await db('articles')
        .leftJoin('categories', 'articles.category', 'categories.id')
        .where('articles.id', id)
        .select('articles.*', 'categories.name as category_name')
        .first();
      if (!row) {
        res.status(404).json({ error: 'Article not found' });
        return;
      }
      const [hydrated] = await hydrateArticles([row]);
      res.json({ data: hydrated });
    }),
  );

  const articleSchema = z.object({
    title: z.string().trim().min(1),
    content: z.string().nullable().optional(),
    category: z.number().int().positive().nullable().optional(),
    source_type: z.enum(['manual', 'markdown', 'pdf', 'html']).default('manual'),
    source_uri: z.string().nullable().optional(),
    tags: z.array(z.number().int().positive()).optional(),
  });

  kbRouter.post(
    '/articles',
    asyncHandler(async (req, res) => {
      const data = articleSchema.parse(req.body);
      const id = await db.transaction(async (trx) => {
        const [artId] = await trx('articles').insert({
          title: data.title,
          content: data.content ?? null,
          category: data.category ?? null,
          source_type: data.source_type,
          source_uri: data.source_uri ?? null,
        });
        for (const tagId of data.tags || []) {
          await trx('articles_tags').insert({ article: artId, tag: tagId }).onConflict(['article', 'tag']).ignore();
        }
        return artId;
      });
      const row = await db('articles').where({ id }).first();
      const [hydrated] = await hydrateArticles([row]);
      res.status(201).json({ data: hydrated });
    }),
  );

  kbRouter.patch(
    '/articles/:id',
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const existing = await db('articles').where({ id }).first();
      if (!existing) {
        res.status(404).json({ error: 'Article not found' });
        return;
      }
      const data = articleSchema.partial().parse(req.body);
      await db.transaction(async (trx) => {
        const patch: Record<string, unknown> = { updated_at: trx.fn.now() };
        if (data.title !== undefined) patch.title = data.title;
        if (data.content !== undefined) patch.content = data.content;
        if (data.category !== undefined) patch.category = data.category;
        if (data.source_type !== undefined) patch.source_type = data.source_type;
        if (data.source_uri !== undefined) patch.source_uri = data.source_uri;
        await trx('articles').where({ id }).update(patch);

        if (data.tags !== undefined) {
          await trx('articles_tags').where({ article: id }).del();
          for (const tagId of data.tags) {
            await trx('articles_tags').insert({ article: id, tag: tagId }).onConflict(['article', 'tag']).ignore();
          }
        }
      });
      const row = await db('articles').where({ id }).first();
      const [hydrated] = await hydrateArticles([row]);
      res.json({ data: hydrated });
    }),
  );

  kbRouter.delete(
    '/articles/:id',
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const count = await db('articles').where({ id }).del();
      if (!count) {
        res.status(404).json({ error: 'Article not found' });
        return;
      }
      res.json({ data: { deleted: true, id } });
    }),
  );

  kbRouter.post(
    '/articles/import-url',
    asyncHandler(async (req, res) => {
      const body = z
        .object({
          url: z.string().url(),
          category: z.number().int().positive().nullable().optional(),
          tags: z.array(z.number().int().positive()).optional(),
        })
        .parse(req.body);

      const fetched = await fetchUrlAsMarkdown(body.url);
      const uniqueTitle = `${fetched.title} (${new Date().toISOString().slice(0, 10)})`;
      const id = await db.transaction(async (trx) => {
        const [artId] = await trx('articles').insert({
          title: uniqueTitle,
          content: fetched.markdown,
          category: body.category ?? null,
          source_type: 'html',
          source_uri: fetched.url,
        });
        for (const tagId of body.tags || []) {
          await trx('articles_tags').insert({ article: artId, tag: tagId }).onConflict(['article', 'tag']).ignore();
        }
        return artId;
      });
      const row = await db('articles').where({ id }).first();
      const [hydrated] = await hydrateArticles([row]);
      res.status(201).json({ data: hydrated });
    }),
  );

  kbRouter.get(
    '/uploads',
    asyncHandler(async (_req, res) => {
      const rows = await db('media_uploads').orderBy('created_at', 'desc');
      res.json({ data: rows });
    }),
  );

  kbRouter.post(
    '/uploads',
    upload.single('file'),
    asyncHandler(async (req, res) => {
      if (!req.file) {
        res.status(400).json({ error: 'No file uploaded' });
        return;
      }
      if (!fs.existsSync(paths.uploadsDir)) {
        fs.mkdirSync(paths.uploadsDir, { recursive: true });
      }
      const safeName = `${Date.now()}_${path.basename(req.file.originalname).replace(/[^a-zA-Z0-9._-]/g, '_')}`;
      const storagePath = resolveWithinWorkspace(paths.uploadsDir, safeName);
      fs.writeFileSync(storagePath, req.file.buffer);

      let articleId: number | null = null;
      const ext = path.extname(req.file.originalname).toLowerCase();
      if (ext === '.md' || ext === '.markdown' || ext === '.txt') {
        const text = req.file.buffer.toString('utf8');
        const baseTitle = path.basename(req.file.originalname, ext);
        const existingTitle = await db('articles').where({ title: baseTitle }).first();
        const finalTitle = existingTitle ? `${baseTitle} (${Date.now()})` : baseTitle;
        const [id] = await db('articles').insert({
          title: finalTitle,
          content: text,
          source_type: 'markdown',
          source_uri: safeName,
        });
        articleId = id;
      }

      const [uploadId] = await db('media_uploads').insert({
        filename: req.file.originalname,
        mime_type: req.file.mimetype || 'application/octet-stream',
        storage_path: storagePath,
        size_bytes: req.file.size,
        article_id: articleId,
      });

      res.status(201).json({
        data: {
          upload: await db('media_uploads').where({ id: uploadId }).first(),
          article_id: articleId,
        },
      });
    }),
  );

  kbRouter.post(
    '/reindex',
    asyncHandler(async (req, res) => {
      if (!rawDb) {
        res.status(503).json({ error: 'Vector database handle is not available.' });
        return;
      }
      const { embedderModelId } = z
        .object({ embedderModelId: z.number().int().positive().optional() })
        .parse(req.body || {});
      const result = await reindexKnowledgeBase(db, rawDb, embedderModelId);
      res.json({ data: result });
    }),
  );

  kbRouter.post(
    '/search',
    asyncHandler(async (req, res) => {
      if (!rawDb) {
        res.status(503).json({ error: 'Vector database handle is not available.' });
        return;
      }
      const body = z
        .object({
          query: z.string().trim().min(1),
          embedderModelId: z.number().int().positive().nullable().optional(),
          rerankerModelId: z.number().int().positive().nullable().optional(),
          categoryIds: z.array(z.number().int().positive()).optional(),
          tagIds: z.array(z.number().int().positive()).optional(),
          topK: z.number().int().positive().max(25).default(5),
          minScore: z.number().min(0).max(1).default(0),
          mode: z.enum(['vector', 'lexical', 'hybrid']).default('hybrid'),
        })
        .parse(req.body);
      const hits = await searchKnowledgeBase(db, rawDb, body);
      res.json({ data: hits });
    }),
  );

  // --- SETTINGS ---
  const settingsRouter = Router();

  settingsRouter.get(
    '/',
    asyncHandler(async (_req, res) => {
      const rows = await db('settings').select('*');
      const map: Record<string, unknown> = {};
      for (const r of rows) {
        try {
          map[r.key] = JSON.parse(r.value);
        } catch {
          map[r.key] = r.value;
        }
      }
      res.json({ data: map });
    }),
  );

  settingsRouter.put(
    '/:key',
    asyncHandler(async (req, res) => {
      const key = String(req.params.key).trim();
      const valueStr = JSON.stringify(req.body ?? {});
      await db('settings')
        .insert({ key, value: valueStr, updated_at: db.fn.now() })
        .onConflict('key')
        .merge({ value: valueStr, updated_at: db.fn.now() });
      res.json({ data: { key, value: req.body } });
    }),
  );

  return { memoriesRouter, kbRouter, settingsRouter };
}
