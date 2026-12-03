import fs from 'node:fs';
import { Router } from 'express';
import type { Knex } from 'knex';
import multer from 'multer';
import { z } from 'zod';
import type { McpManager } from '../mcps/manager.ts';
import { listSkillFiles, slugifySkillName, type SkillsManager } from '../skills/manager.ts';
import type { ToolRegistry } from '../tools/registry.ts';
import { asyncHandler, parseId } from './helpers.ts';

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024 } });

export function createCapabilitiesRouter(
  db: Knex,
  toolRegistry: ToolRegistry,
  skillsManager: SkillsManager,
  mcpManager: McpManager,
): { toolsRouter: Router; skillsRouter: Router; mcpsRouter: Router } {
  const toolsRouter = Router();

  toolsRouter.get(
    '/',
    asyncHandler(async (req, res) => {
      const search = String(req.query.search || '').trim();
      const approval = req.query.require_approval;
      let q = db('tools').orderBy('name', 'asc');
      if (search) {
        q = q.where((qb) => qb.where('name', 'like', `%${search}%`).orWhere('description', 'like', `%${search}%`));
      }
      if (approval === '0' || approval === '1') {
        q = q.where('require_approval', Number(approval));
      }
      const rows = await q;
      res.json({ data: rows });
    }),
  );

  toolsRouter.get(
    '/:id',
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const row = await db('tools').where({ id }).first();
      if (!row) {
        res.status(404).json({ error: 'Tool not found' });
        return;
      }
      res.json({ data: row });
    }),
  );

  toolsRouter.patch(
    '/:id',
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const body = z
        .object({
          require_approval: z.boolean().optional(),
          is_enabled: z.boolean().optional(),
        })
        .parse(req.body);
      const patch: Record<string, unknown> = {};
      if (body.require_approval !== undefined) patch.require_approval = body.require_approval ? 1 : 0;
      if (body.is_enabled !== undefined) patch.is_enabled = body.is_enabled ? 1 : 0;
      const count = await db('tools').where({ id }).update(patch);
      if (!count) {
        res.status(404).json({ error: 'Tool not found' });
        return;
      }
      res.json({ data: await db('tools').where({ id }).first() });
    }),
  );

  toolsRouter.post(
    '/resync',
    asyncHandler(async (_req, res) => {
      await toolRegistry.syncFromDisk();
      const rows = await db('tools').orderBy('name', 'asc');
      res.json({ data: rows });
    }),
  );

  // --- SKILLS ---
  const skillsRouter = Router();
  const skillBodySchema = z.object({
    name: z.string().trim().min(1),
    slug: z.string().trim().optional(),
    description: z.string().trim().min(1),
    instructions: z.string().min(1),
  });

  skillsRouter.get(
    '/',
    asyncHandler(async (req, res) => {
      const search = String(req.query.search || '').trim();
      let q = db('skills').orderBy('name', 'asc');
      if (search) {
        q = q.where((qb) => qb.where('name', 'like', `%${search}%`).orWhere('description', 'like', `%${search}%`));
      }
      const rows = await q;
      res.json({
        data: rows.map((r: any) => ({
          ...r,
          files: listSkillFiles(r.folder_path),
        })),
      });
    }),
  );

  skillsRouter.get(
    '/:id',
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const row = await db('skills').where({ id }).first();
      if (!row) {
        res.status(404).json({ error: 'Skill not found' });
        return;
      }
      res.json({ data: { ...row, files: listSkillFiles(row.folder_path) } });
    }),
  );

  skillsRouter.post(
    '/',
    asyncHandler(async (req, res) => {
      const data = skillBodySchema.parse(req.body);
      const slug = slugifySkillName(data.slug || data.name);
      const folderPath = skillsManager.writeSkillToDisk(slug, data.name, data.description, data.instructions);
      const [id] = await db('skills').insert({
        name: data.name,
        slug,
        description: data.description,
        instructions: data.instructions,
        folder_path: folderPath,
        has_scripts: 0,
      });
      res.status(201).json({ data: await db('skills').where({ id }).first() });
    }),
  );

  skillsRouter.patch(
    '/:id',
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const existing = await db('skills').where({ id }).first();
      if (!existing) {
        res.status(404).json({ error: 'Skill not found' });
        return;
      }
      const data = skillBodySchema.partial().parse(req.body);
      const nextName = data.name ?? existing.name;
      const nextDesc = data.description ?? existing.description;
      const nextInst = data.instructions ?? existing.instructions;
      const folderPath = skillsManager.writeSkillToDisk(existing.slug, nextName, nextDesc, nextInst);

      await db('skills').where({ id }).update({
        name: nextName,
        description: nextDesc,
        instructions: nextInst,
        folder_path: folderPath,
        updated_at: db.fn.now(),
      });
      res.json({ data: await db('skills').where({ id }).first() });
    }),
  );

  skillsRouter.delete(
    '/:id',
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const existing = await db('skills').where({ id }).first();
      if (!existing) {
        res.status(404).json({ error: 'Skill not found' });
        return;
      }
      await db('skills').where({ id }).del();
      if (existing.folder_path && fs.existsSync(existing.folder_path)) {
        fs.rmSync(existing.folder_path, { recursive: true, force: true });
      }
      res.json({ data: { deleted: true, id } });
    }),
  );

  skillsRouter.post(
    '/import-url',
    asyncHandler(async (req, res) => {
      const { url } = z.object({ url: z.string().url() }).parse(req.body);
      const skill = await skillsManager.importFromUrl(url);
      res.status(201).json({ data: skill });
    }),
  );

  skillsRouter.post(
    '/upload',
    upload.single('file'),
    asyncHandler(async (req, res) => {
      if (!req.file) {
        res.status(400).json({ error: 'No file uploaded' });
        return;
      }
      const skill = await skillsManager.importFromUpload(req.file.originalname, req.file.buffer);
      res.status(201).json({ data: skill });
    }),
  );

  // --- MCPS ---
  const mcpsRouter = Router();
  const mcpSchema = z.object({
    name: z.string().trim().min(1),
    description: z.string().nullable().optional(),
    transport: z.enum(['stdio', 'streamable_http', 'sse']),
    command: z.string().nullable().optional(),
    args: z.array(z.string()).default([]),
    env: z.record(z.string(), z.string()).default({}),
    url: z.string().nullable().optional(),
    headers: z.record(z.string(), z.string()).default({}),
    is_enabled: z.boolean().default(true),
    require_approval: z.boolean().default(false),
  });

  mcpsRouter.get(
    '/',
    asyncHandler(async (req, res) => {
      const search = String(req.query.search || '').trim();
      const transport = String(req.query.transport || '').trim();
      let q = db('mcps').orderBy('name', 'asc');
      if (search) {
        q = q.where((qb) => qb.where('name', 'like', `%${search}%`).orWhere('description', 'like', `%${search}%`));
      }
      if (transport) {
        q = q.where({ transport });
      }
      const rows = await q;
      res.json({
        data: rows.map((r: any) => ({
          ...r,
          args: JSON.parse(r.args || '[]'),
          env: JSON.parse(r.env || '{}'),
          headers: JSON.parse(r.headers || '{}'),
          cached_tools: JSON.parse(r.cached_tools || '[]'),
        })),
      });
    }),
  );

  mcpsRouter.get(
    '/:id',
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const r = await db('mcps').where({ id }).first();
      if (!r) {
        res.status(404).json({ error: 'MCP not found' });
        return;
      }
      res.json({
        data: {
          ...r,
          args: JSON.parse(r.args || '[]'),
          env: JSON.parse(r.env || '{}'),
          headers: JSON.parse(r.headers || '{}'),
          cached_tools: JSON.parse(r.cached_tools || '[]'),
        },
      });
    }),
  );

  mcpsRouter.post(
    '/',
    asyncHandler(async (req, res) => {
      const data = mcpSchema.parse(req.body);
      if (data.transport === 'stdio' && !data.command) {
        res.status(400).json({ error: 'command is required when transport = stdio' });
        return;
      }
      if (data.transport !== 'stdio' && !data.url) {
        res.status(400).json({ error: 'url is required for streamable_http / sse transports' });
        return;
      }
      const [id] = await db('mcps').insert({
        name: data.name,
        description: data.description ?? null,
        transport: data.transport,
        command: data.command ?? null,
        args: JSON.stringify(data.args),
        env: JSON.stringify(data.env),
        url: data.url ?? null,
        headers: JSON.stringify(data.headers),
        is_enabled: data.is_enabled ? 1 : 0,
        require_approval: data.require_approval ? 1 : 0,
      });
      const created = await db('mcps').where({ id }).first();
      res.status(201).json({
        data: {
          ...created,
          args: JSON.parse(created.args),
          env: JSON.parse(created.env),
          headers: JSON.parse(created.headers),
          cached_tools: JSON.parse(created.cached_tools),
        },
      });
    }),
  );

  mcpsRouter.patch(
    '/:id',
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const existing = await db('mcps').where({ id }).first();
      if (!existing) {
        res.status(404).json({ error: 'MCP not found' });
        return;
      }
      const data = mcpSchema.partial().parse(req.body);
      const patch: Record<string, unknown> = { updated_at: db.fn.now() };
      if (data.name !== undefined) patch.name = data.name;
      if (data.description !== undefined) patch.description = data.description;
      if (data.transport !== undefined) patch.transport = data.transport;
      if (data.command !== undefined) patch.command = data.command;
      if (data.args !== undefined) patch.args = JSON.stringify(data.args);
      if (data.env !== undefined) patch.env = JSON.stringify(data.env);
      if (data.url !== undefined) patch.url = data.url;
      if (data.headers !== undefined) patch.headers = JSON.stringify(data.headers);
      if (data.is_enabled !== undefined) patch.is_enabled = data.is_enabled ? 1 : 0;
      if (data.require_approval !== undefined) patch.require_approval = data.require_approval ? 1 : 0;

      await db('mcps').where({ id }).update(patch);
      await mcpManager.closeClient(id);
      const updated = await db('mcps').where({ id }).first();
      res.json({
        data: {
          ...updated,
          args: JSON.parse(updated.args),
          env: JSON.parse(updated.env),
          headers: JSON.parse(updated.headers),
          cached_tools: JSON.parse(updated.cached_tools),
        },
      });
    }),
  );

  mcpsRouter.delete(
    '/:id',
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      await mcpManager.closeClient(id);
      const count = await db('mcps').where({ id }).del();
      if (!count) {
        res.status(404).json({ error: 'MCP not found' });
        return;
      }
      res.json({ data: { deleted: true, id } });
    }),
  );

  mcpsRouter.post(
    '/:id/sync',
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const tools = await mcpManager.testAndSyncTools(id);
      res.json({ data: { tools } });
    }),
  );

  return { toolsRouter, skillsRouter, mcpsRouter };
}
