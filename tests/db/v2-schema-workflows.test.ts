import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, type DbContext } from '../../src/server/db/database.ts';
import { initializeSchema } from '../../src/server/db/schema.ts';
import { seedDatabase } from '../../src/server/db/seed.ts';
import {
  reindexAgentMemories,
  reindexKnowledgeBase,
  searchAgentMemoriesSemantic,
  searchKnowledgeBase,
} from '../../src/server/services/vectorIndex.ts';

describe('v2 Database Schema, Constraints & Vector Indexing', () => {
  let ctx: DbContext;

  beforeEach(async () => {
    ctx = createDatabase(':memory:');
    await initializeSchema(ctx.db);
    await seedDatabase(ctx.db, { includeFakeProvider: true, includeDemoTeam: true });
  });

  afterEach(async () => {
    await ctx.close();
  });

  it('enforces 1:1 agents_memory_configs and embedder/reranker type triggers', async () => {
    const llm = await ctx.db('models').where({ type: 'llm' }).first();
    const embedder = await ctx.db('models').where({ type: 'embedder' }).first();
    const reranker = await ctx.db('models').where({ type: 'reranker' }).first();
    expect(embedder).toBeDefined();
    expect(reranker).toBeDefined();

    const [agentId] = await ctx.db('agents').insert({
      name: 'MemoryTester',
      description: 'Tests 1:1 memory config',
      model: llm.id,
    });

    await ctx.db('agents_memory_configs').insert({
      agent: agentId,
      name: 'Semantic Store',
      mode: 'hybrid',
      embedder_model: embedder.id,
      reranker_model: reranker.id,
    });

    // 1:1 unique constraint on agent
    await expect(
      ctx.db('agents_memory_configs').insert({
        agent: agentId,
        name: 'Duplicate Store',
      }),
    ).rejects.toThrow(/UNIQUE constraint failed/);

    // Reject assigning LLM as embedder_model
    await expect(
      ctx.db('agents_memory_configs').where({ agent: agentId }).update({ embedder_model: llm.id }),
    ).rejects.toThrow(/embedder_model must have type = embedder/);

    // Reject assigning LLM as reranker_model
    await expect(
      ctx.db('agents_memory_configs').where({ agent: agentId }).update({ reranker_model: llm.id }),
    ).rejects.toThrow(/reranker_model must have type = reranker/);
  });

  it('allows sessions to target either a team OR a workflow and blocks orphan sessions', async () => {
    const team = await ctx.db('teams').first();
    const wf = await ctx.db('workflows').first();
    expect(team).toBeDefined();
    expect(wf).toBeDefined();

    const [sTeam] = await ctx.db('sessions').insert({
      title: 'Team Target Session',
      team: team.id,
      workflow: null,
    });
    expect(sTeam).toBeGreaterThan(0);

    const [sWf] = await ctx.db('sessions').insert({
      title: 'Workflow Target Session',
      team: null,
      workflow: wf.id,
    });
    expect(sWf).toBeGreaterThan(0);

    await expect(
      ctx.db('sessions').insert({
        title: 'Invalid Empty Session',
        team: null,
        workflow: null,
      }),
    ).rejects.toThrow(/CHECK constraint failed/);
  });

  it('chunks KB articles, indexes vectors into sqlite-vec, and retrieves & reranks results', async () => {
    const [catId] = await ctx.db('categories').insert({ name: 'Database' });
    await ctx.db('articles').insert({
      title: 'SQLite Vector Indexing Guide',
      content:
        '# Overview\nUse sqlite-vec virtual tables to run fast vector similarity search locally inside SQLite without external services.\n\n# Reranking\nApply cross-encoder reranking after top-K retrieval.',
      category: catId,
    });

    const embedder = await ctx.db('models').where({ type: 'embedder' }).first();
    const reranker = await ctx.db('models').where({ type: 'reranker' }).first();

    const idxRes = await reindexKnowledgeBase(ctx.db, ctx.rawDb, embedder.id);
    expect(idxRes.articlesIndexed).toBeGreaterThanOrEqual(1);
    expect(idxRes.chunksIndexed).toBeGreaterThanOrEqual(1);
    expect(idxRes.vectorEnabled).toBe(true);

    const hits = await searchKnowledgeBase(ctx.db, ctx.rawDb, {
      query: 'sqlite-vec vector similarity search',
      embedderModelId: embedder.id,
      rerankerModelId: reranker.id,
      topK: 3,
      mode: 'hybrid',
    });

    expect(hits.length).toBeGreaterThanOrEqual(1);
    expect(hits[0].article_title).toContain('SQLite Vector Indexing');
  });

  it('indexes agent memories into vec_agent_memories and performs semantic recall', async () => {
    const llm = await ctx.db('models').where({ type: 'llm' }).first();
    const embedder = await ctx.db('models').where({ type: 'embedder' }).first();
    const reranker = await ctx.db('models').where({ type: 'reranker' }).first();

    const [agentId] = await ctx.db('agents').insert({
      name: 'MemRecallAgent',
      description: 'Recall test',
      model: llm.id,
    });
    await ctx.db('agents_memories').insert([
      {
        agent: agentId,
        category: 'architecture',
        memory: 'All database writes must stay inside Knex transactions.',
        memory_hash: 'hash_db_tx_1',
      },
      {
        agent: agentId,
        category: 'style',
        memory: 'Use concise changelog headings for release notes.',
        memory_hash: 'hash_changelog_2',
      },
    ]);

    const res = await reindexAgentMemories(ctx.db, ctx.rawDb, agentId, embedder.id);
    expect(res.memoriesIndexed).toBe(2);
    expect(res.vectorEnabled).toBe(true);

    const hits = await searchAgentMemoriesSemantic(ctx.db, ctx.rawDb, {
      agentId,
      query: 'database transactions',
      embedderModelId: embedder.id,
      rerankerModelId: reranker.id,
      topK: 2,
    });
    expect(hits).toHaveLength(2);
    expect(hits[0].memory).toContain('Knex transactions');
  });
});
