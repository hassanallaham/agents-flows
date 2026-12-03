import { Router } from 'express';
import type { Knex } from 'knex';
import { z } from 'zod';
import { renderSystemPrompt } from '../engine/promptRenderer.ts';
import { asyncHandler, parseId } from './helpers.ts';

const mcpLinkSchema = z.object({
  mcp: z.number().int().positive(),
  allowed_tools: z.array(z.string()).nullable().optional(),
});

const agentSchema = z.object({
  name: z.string().trim().min(1),
  description: z.string().trim().min(1),
  system_prompt: z.string().default(''),
  model: z.number().int().positive().nullable().optional(),
  temperature: z.number().min(0).max(2).default(0.5),
  max_tokens: z.number().int().positive().nullable().optional(),
  top_p: z.number().min(0).max(1).nullable().optional(),
  top_k: z.number().int().positive().nullable().optional(),
  min_p: z.number().min(0).max(1).nullable().optional(),
  repeat_penalty: z.number().min(0).nullable().optional(),
  presence_penalty: z.number().min(-2).max(2).nullable().optional(),
  output_type: z.enum(['text', 'json']).default('text'),
  output_schema: z.string().nullable().optional(),
  contacts: z.array(z.number().int().positive()).optional(),
  tools: z.array(z.number().int().positive()).optional(),
  skills: z.array(z.number().int().positive()).optional(),
  mcps: z.array(mcpLinkSchema).optional(),
});

const updateAgentSchema = agentSchema.partial();

async function validateOutputSchema(outputType: string | undefined, outputSchema: string | null | undefined) {
  if (outputType === 'json') {
    if (!outputSchema || !outputSchema.trim()) {
      const err = new Error('output_schema is required when output_type is "json"');
      (err as any).status = 400;
      throw err;
    }
    try {
      JSON.parse(outputSchema);
    } catch {
      const err = new Error('output_schema must be valid JSON');
      (err as any).status = 400;
      throw err;
    }
  }
}

async function hydrateAgent(db: Knex, id: number) {
  const agent = await db('agents')
    .leftJoin('models', 'agents.model', 'models.id')
    .where('agents.id', id)
    .select('agents.*', 'models.name as model_name', 'models.type as model_type')
    .first();
  if (!agent) return null;

  const contacts = await db('agent_contacts')
    .join('agents', 'agent_contacts.contact', 'agents.id')
    .where('agent_contacts.agent', id)
    .select('agents.id', 'agents.name', 'agents.description');

  const tools = await db('agents_tools')
    .join('tools', 'agents_tools.tool', 'tools.id')
    .where('agents_tools.agent', id)
    .select('tools.id', 'tools.name', 'tools.description', 'tools.require_approval');

  const skills = await db('agents_skills')
    .join('skills', 'agents_skills.skill', 'skills.id')
    .where('agents_skills.agent', id)
    .select('skills.id', 'skills.name', 'skills.slug', 'skills.description', 'skills.has_scripts');

  const mcpsRows = await db('agents_mcps')
    .join('mcps', 'agents_mcps.mcp', 'mcps.id')
    .where('agents_mcps.agent', id)
    .select('mcps.id', 'mcps.name', 'mcps.transport', 'agents_mcps.allowed_tools');

  const memoryConfig = await db('agents_memory_configs').where({ agent: id }).first();

  return {
    ...agent,
    contacts,
    tools,
    skills,
    mcps: mcpsRows.map((m: any) => ({
      ...m,
      allowed_tools: m.allowed_tools ? JSON.parse(m.allowed_tools) : null,
    })),
    memory_config: memoryConfig || null,
  };
}

export function createAgentsRouter(db: Knex): Router {
  const router = Router();

  router.get(
    '/',
    asyncHandler(async (req, res) => {
      const search = String(req.query.search || '').trim();
      const modelId = req.query.model ? Number(req.query.model) : null;
      const includeSubagents = req.query.is_subagent;

      let q = db('agents')
        .leftJoin('models', 'agents.model', 'models.id')
        .select('agents.*', 'models.name as model_name')
        .orderBy('agents.is_system', 'desc')
        .orderBy('agents.id', 'asc');

      if (search) {
        q = q.where((qb) => qb.where('agents.name', 'like', `%${search}%`).orWhere('agents.description', 'like', `%${search}%`));
      }
      if (modelId) {
        q = q.where('agents.model', modelId);
      }
      if (includeSubagents === '0' || includeSubagents === '1') {
        q = q.where('agents.is_subagent', Number(includeSubagents));
      }

      const rows = await q;
      res.json({ data: rows });
    }),
  );

  router.post(
    '/preview-prompt',
    asyncHandler(async (req, res) => {
      const body = z
        .object({
          system_prompt: z.string(),
          agent_name: z.string().default('Agent'),
          agent_description: z.string().default(''),
          team_id: z.number().int().positive().nullable().optional(),
          contacts: z.array(z.number().int().positive()).default([]),
          skills: z.array(z.number().int().positive()).default([]),
          tools: z.array(z.number().int().positive()).default([]),
          output_schema: z.string().nullable().optional(),
        })
        .parse(req.body);

      const team = body.team_id
        ? await db('teams').where({ id: body.team_id }).first()
        : { id: 0, name: 'Sample Team', description: null, workflow_type: 'orchestrator' };

      const contacts = body.contacts.length
        ? await db('agents').whereIn('id', body.contacts).select('name', 'description')
        : [];
      const skills = body.skills.length
        ? await db('skills').whereIn('id', body.skills).select('name', 'description', 'has_scripts')
        : [];
      const tools = body.tools.length
        ? await db('tools').whereIn('id', body.tools).select('name', 'description')
        : [];

      const rendered = renderSystemPrompt(body.system_prompt, {
        date: new Date().toISOString(),
        agent: { id: 0, name: body.agent_name, description: body.agent_description },
        team: team || { id: 0, name: 'Sample Team', description: null, workflow_type: 'orchestrator' },
        contacts,
        teamMembers: contacts,
        skills: skills.map((s: any) => ({ ...s, has_scripts: Boolean(s.has_scripts) })),
        tools,
        outputSchema: body.output_schema ?? null,
      });

      res.json({ data: { rendered } });
    }),
  );

  router.get(
    '/:id',
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const agent = await hydrateAgent(db, id);
      if (!agent) {
        res.status(404).json({ error: 'Agent not found' });
        return;
      }
      res.json({ data: agent });
    }),
  );

  router.post(
    '/',
    asyncHandler(async (req, res) => {
      const data = agentSchema.parse(req.body);
      await validateOutputSchema(data.output_type, data.output_schema);

      const createdId = await db.transaction(async (trx) => {
        const [id] = await trx('agents').insert({
          name: data.name,
          description: data.description,
          system_prompt: data.system_prompt,
          model: data.model ?? null,
          temperature: data.temperature,
          max_tokens: data.max_tokens ?? null,
          top_p: data.top_p ?? null,
          top_k: data.top_k ?? null,
          min_p: data.min_p ?? null,
          repeat_penalty: data.repeat_penalty ?? null,
          presence_penalty: data.presence_penalty ?? null,
          output_type: data.output_type,
          output_schema: data.output_schema ?? null,
        });

        for (const contactId of data.contacts || []) {
          await trx('agent_contacts').insert({ agent: id, contact: contactId }).onConflict(['agent', 'contact']).ignore();
        }
        for (const toolId of data.tools || []) {
          await trx('agents_tools').insert({ agent: id, tool: toolId }).onConflict(['agent', 'tool']).ignore();
        }
        for (const skillId of data.skills || []) {
          await trx('agents_skills').insert({ agent: id, skill: skillId }).onConflict(['agent', 'skill']).ignore();
        }
        for (const m of data.mcps || []) {
          await trx('agents_mcps')
            .insert({
              agent: id,
              mcp: m.mcp,
              allowed_tools: m.allowed_tools ? JSON.stringify(m.allowed_tools) : null,
            })
            .onConflict(['agent', 'mcp'])
            .ignore();
        }

        return id;
      });

      const hydrated = await hydrateAgent(db, createdId);
      res.status(201).json({ data: hydrated });
    }),
  );

  router.patch(
    '/:id',
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const existing = await db('agents').where({ id }).first();
      if (!existing) {
        res.status(404).json({ error: 'Agent not found' });
        return;
      }

      const data = updateAgentSchema.parse(req.body);
      const nextOutputType = data.output_type ?? existing.output_type;
      const nextOutputSchema = data.output_schema !== undefined ? data.output_schema : existing.output_schema;
      await validateOutputSchema(nextOutputType, nextOutputSchema);

      await db.transaction(async (trx) => {
        const patch: Record<string, unknown> = { updated_at: trx.fn.now() };
        if (data.name !== undefined) patch.name = data.name;
        if (data.description !== undefined) patch.description = data.description;
        if (data.system_prompt !== undefined) patch.system_prompt = data.system_prompt;
        if (data.model !== undefined) patch.model = data.model;
        if (data.temperature !== undefined) patch.temperature = data.temperature;
        if (data.max_tokens !== undefined) patch.max_tokens = data.max_tokens;
        if (data.top_p !== undefined) patch.top_p = data.top_p;
        if (data.top_k !== undefined) patch.top_k = data.top_k;
        if (data.min_p !== undefined) patch.min_p = data.min_p;
        if (data.repeat_penalty !== undefined) patch.repeat_penalty = data.repeat_penalty;
        if (data.presence_penalty !== undefined) patch.presence_penalty = data.presence_penalty;
        if (data.output_type !== undefined) patch.output_type = data.output_type;
        if (data.output_schema !== undefined) patch.output_schema = data.output_schema;

        await trx('agents').where({ id }).update(patch);

        if (data.contacts !== undefined) {
          await trx('agent_contacts').where({ agent: id }).del();
          for (const contactId of data.contacts) {
            await trx('agent_contacts').insert({ agent: id, contact: contactId }).onConflict(['agent', 'contact']).ignore();
          }
        }
        if (data.tools !== undefined) {
          await trx('agents_tools').where({ agent: id }).del();
          for (const toolId of data.tools) {
            await trx('agents_tools').insert({ agent: id, tool: toolId }).onConflict(['agent', 'tool']).ignore();
          }
        }
        if (data.skills !== undefined) {
          await trx('agents_skills').where({ agent: id }).del();
          for (const skillId of data.skills) {
            await trx('agents_skills').insert({ agent: id, skill: skillId }).onConflict(['agent', 'skill']).ignore();
          }
        }
        if (data.mcps !== undefined) {
          await trx('agents_mcps').where({ agent: id }).del();
          for (const m of data.mcps) {
            await trx('agents_mcps')
              .insert({
                agent: id,
                mcp: m.mcp,
                allowed_tools: m.allowed_tools ? JSON.stringify(m.allowed_tools) : null,
              })
              .onConflict(['agent', 'mcp'])
              .ignore();
          }
        }
      });

      const hydrated = await hydrateAgent(db, id);
      res.json({ data: hydrated });
    }),
  );

  router.delete(
    '/:id',
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const count = await db('agents').where({ id }).del();
      if (!count) {
        res.status(404).json({ error: 'Agent not found' });
        return;
      }
      res.json({ data: { deleted: true, id } });
    }),
  );

  router.get(
    '/:id/memory-config',
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const agent = await db('agents').where({ id }).first();
      if (!agent) {
        res.status(404).json({ error: 'Agent not found' });
        return;
      }
      const cfg = await db('agents_memory_configs').where({ agent: id }).first();
      res.json({
        data: cfg || {
          agent: id,
          name: 'Default Memory',
          mode: 'persistent',
          max_entries: 200,
          top_k: 5,
          auto_recall: 1,
          embedder_model: null,
          reranker_model: null,
        },
      });
    }),
  );

  router.put(
    '/:id/memory-config',
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const agent = await db('agents').where({ id }).first();
      if (!agent) {
        res.status(404).json({ error: 'Agent not found' });
        return;
      }
      const body = z
        .object({
          name: z.string().trim().min(1).default('Semantic Memory Store'),
          mode: z.enum(['persistent', 'session_buffer', 'hybrid']).default('persistent'),
          max_entries: z.number().int().positive().default(200),
          top_k: z.number().int().positive().default(5),
          auto_recall: z.boolean().default(true),
          embedder_model: z.number().int().positive().nullable().optional(),
          reranker_model: z.number().int().positive().nullable().optional(),
        })
        .parse(req.body);

      await db('agents_memory_configs')
        .insert({
          agent: id,
          name: body.name,
          mode: body.mode,
          max_entries: body.max_entries,
          top_k: body.top_k,
          auto_recall: body.auto_recall ? 1 : 0,
          embedder_model: body.embedder_model ?? null,
          reranker_model: body.reranker_model ?? null,
        })
        .onConflict('agent')
        .merge({
          name: body.name,
          mode: body.mode,
          max_entries: body.max_entries,
          top_k: body.top_k,
          auto_recall: body.auto_recall ? 1 : 0,
          embedder_model: body.embedder_model ?? null,
          reranker_model: body.reranker_model ?? null,
          updated_at: db.fn.now(),
        });

      res.json({ data: await db('agents_memory_configs').where({ agent: id }).first() });
    }),
  );

  return router;
}
