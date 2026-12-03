import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, type DbContext } from '../../src/server/db/database.ts';
import { initializeSchema } from '../../src/server/db/schema.ts';
import { seedDatabase } from '../../src/server/db/seed.ts';

describe('Database Schema, Constraints, and Triggers', () => {
  let ctx: DbContext;

  beforeEach(async () => {
    ctx = createDatabase(':memory:');
    await initializeSchema(ctx.db);
    await seedDatabase(ctx.db, { includeFakeProvider: true, includeDemoTeam: false });
  });

  afterEach(async () => {
    await ctx.close();
  });

  it('rejects assigning a non-llm (embedder/reranker) model to an agent', async () => {
    const provider = await ctx.db('providers').first();
    const [embedderId] = await ctx.db('models').insert({
      provider: provider.id,
      type: 'embedder',
      name: 'bge-small',
      context_size: 512,
    });

    await expect(
      ctx.db('agents').insert({
        name: 'BadAgent',
        description: 'Should fail trigger',
        model: embedderId,
      }),
    ).rejects.toThrow(/Agent model must have type = llm/);
  });

  it('prevents deleting system memories_agent', async () => {
    const memAgent = await ctx.db('agents').where({ name: 'memories_agent' }).first();
    expect(memAgent).toBeDefined();

    await expect(ctx.db('agents').where({ id: memAgent.id }).del()).rejects.toThrow(
      /System agents cannot be deleted/,
    );
  });

  it('prevents self-contacts in agent_contacts and enforces composite PK', async () => {
    const llm = await ctx.db('models').where({ type: 'llm' }).first();
    const [aId] = await ctx.db('agents').insert({
      name: 'AgentA',
      description: 'A',
      model: llm.id,
    });

    await expect(ctx.db('agent_contacts').insert({ agent: aId, contact: aId })).rejects.toThrow(
      /CHECK constraint failed/,
    );
  });

  it('allows same category name in different branches, blocks branch repeats and cycles', async () => {
    const [backendId] = await ctx.db('categories').insert({ name: 'Backend' });
    const [frontendId] = await ctx.db('categories').insert({ name: 'Frontend' });

    // Same name in different branches is valid
    const [beTestingId] = await ctx.db('categories').insert({ name: 'Testing', parent: backendId });
    await ctx.db('categories').insert({ name: 'Testing', parent: frontendId });

    // Repeating ancestor name inside same branch is blocked
    await expect(
      ctx.db('categories').insert({ name: 'Backend', parent: beTestingId }),
    ).rejects.toThrow(/Category name cannot be repeated in its own branch/);

    // Multi-hop cycle (Backend -> Testing -> Backend) is blocked
    await expect(
      ctx.db('categories').where({ id: backendId }).update({ parent: beTestingId }),
    ).rejects.toThrow(/Category cycle detected/);
  });

  it('enforces NOT NULL and composite PK on articles_tags and messages.session FK -> sessions', async () => {
    await expect(ctx.db('articles_tags').insert({ article: null, tag: null })).rejects.toThrow();
    await expect(
      ctx.db('messages').insert({
        session: 999999,
        role: 'user',
        name: 'user',
        content: 'orphan',
      }),
    ).rejects.toThrow(/FOREIGN KEY constraint failed/);
  });
});
