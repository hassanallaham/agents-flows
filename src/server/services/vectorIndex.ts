import type Database from 'better-sqlite3';
import type { Knex } from 'knex';
import { logger } from '../config/logger.ts';
import { getLlmAdapter } from '../providers/index.ts';
import type { CompatibleWith, ModelConfig, ProviderConfig, RerankResult } from '../providers/types.ts';

export interface RetrievedChunk {
  chunk_id: number;
  article_id: number;
  article_title: string;
  category_name: string | null;
  chunk_index: number;
  content: string;
  score: number;
}

export interface RetrievedMemory {
  memory_id: number;
  agent: number;
  category: string | null;
  tags: string[];
  memory: string;
  score: number;
}

export function chunkMarkdownText(text: string, maxChars = 700, overlap = 120): string[] {
  const clean = (text || '').trim();
  if (!clean) return [];
  if (clean.length <= maxChars) return [clean];

  const chunks: string[] = [];
  let start = 0;
  while (start < clean.length) {
    let end = Math.min(clean.length, start + maxChars);
    if (end < clean.length) {
      const nl = clean.lastIndexOf('\n', end);
      const sp = clean.lastIndexOf(' ', end);
      if (nl > start + maxChars * 0.45) end = nl;
      else if (sp > start + maxChars * 0.45) end = sp;
    }
    const piece = clean.slice(start, end).trim();
    if (piece) chunks.push(piece);
    if (end >= clean.length) break;
    start = Math.max(start + 1, end - overlap);
  }
  return chunks;
}

async function resolveModelWithProvider(
  db: Knex,
  modelId: number | null | undefined,
  expectedType: 'embedder' | 'reranker',
): Promise<{ model: ModelConfig; provider: ProviderConfig } | null> {
  let model: ModelConfig | undefined;
  if (modelId) {
    model = (await db('models').where({ id: modelId }).first()) as ModelConfig | undefined;
  } else {
    model = (await db('models').where({ type: expectedType }).orderBy('id', 'asc').first()) as ModelConfig | undefined;
  }
  if (!model || model.type !== expectedType) return null;
  const provider = (await db('providers').where({ id: model.provider }).first()) as ProviderConfig | undefined;
  if (!provider) return null;
  return { model, provider };
}

async function generateEmbeddings(
  db: Knex,
  embedderModelId: number | null | undefined,
  texts: string[],
): Promise<{ model: ModelConfig; vectors: number[][] } | null> {
  if (texts.length === 0) return null;
  const resolved = await resolveModelWithProvider(db, embedderModelId, 'embedder');
  if (!resolved) return null;
  const adapter = getLlmAdapter(resolved.provider.compatible_with as CompatibleWith);
  if (!adapter.embed) {
    throw new Error(`Provider protocol "${resolved.provider.compatible_with}" does not support embeddings.`);
  }
  const vectors = await adapter.embed(resolved.provider, resolved.model, texts);
  if (vectors.length > 0 && vectors[0].length > 0 && resolved.model.dimensions !== vectors[0].length) {
    await db('models').where({ id: resolved.model.id }).update({ dimensions: vectors[0].length });
    resolved.model.dimensions = vectors[0].length;
  }
  return { model: resolved.model, vectors };
}

async function applyRerank(
  db: Knex,
  rerankerModelId: number | null | undefined,
  query: string,
  documents: string[],
): Promise<RerankResult[] | null> {
  if (!rerankerModelId || documents.length === 0) return null;
  const resolved = await resolveModelWithProvider(db, rerankerModelId, 'reranker');
  if (!resolved) return null;
  const adapter = getLlmAdapter(resolved.provider.compatible_with as CompatibleWith);
  if (adapter.rerank) {
    return adapter.rerank(resolved.provider, resolved.model, query, documents);
  }
  // Lexical fallback for protocols without native rerank endpoint
  const qTerms = query.toLowerCase().split(/\s+/).filter(Boolean);
  return documents
    .map((doc, index) => {
      const lower = doc.toLowerCase();
      const hits = qTerms.filter((t) => lower.includes(t)).length;
      return { index, score: qTerms.length ? hits / qTerms.length : 0 };
    })
    .sort((a, b) => b.score - a.score);
}

function isVecLoaded(rawDb: Database.Database): boolean {
  try {
    rawDb.prepare('SELECT vec_version()').get();
    return true;
  } catch {
    return false;
  }
}

function ensureVecTable(
  rawDb: Database.Database,
  tableName: 'vec_kb_chunks' | 'vec_agent_memories',
  dimensions: number,
  embedderModelId: number | null,
): boolean {
  if (!isVecLoaded(rawDb)) return false;

  const meta = rawDb
    .prepare('SELECT dimensions, embedder_model_id FROM vec_meta WHERE table_name = ?')
    .get(tableName) as { dimensions: number; embedder_model_id: number | null } | undefined;

  const exists = rawDb
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`)
    .get(tableName);

  if (exists && meta && meta.dimensions === dimensions) {
    return true;
  }

  if (exists) {
    rawDb.exec(`DROP TABLE IF EXISTS ${tableName};`);
  }

  rawDb.exec(`CREATE VIRTUAL TABLE ${tableName} USING vec0(embedding float[${dimensions}]);`);
  rawDb
    .prepare(
      `INSERT INTO vec_meta (table_name, dimensions, embedder_model_id, updated_at)
       VALUES (?, ?, ?, CURRENT_TIMESTAMP)
       ON CONFLICT(table_name) DO UPDATE SET
         dimensions = excluded.dimensions,
         embedder_model_id = excluded.embedder_model_id,
         updated_at = CURRENT_TIMESTAMP`,
    )
    .run(tableName, dimensions, embedderModelId);

  return true;
}

function lexicalScore(query: string, text: string): number {
  const qTerms = query
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 1);
  if (qTerms.length === 0) return 0;
  const lower = text.toLowerCase();
  let score = 0;
  for (const t of qTerms) {
    if (lower.includes(t)) score += 1;
  }
  if (query.trim().length > 3 && lower.includes(query.trim().toLowerCase())) {
    score += 1.5;
  }
  return Math.min(1, score / (qTerms.length + 1));
}

export async function reindexKnowledgeBase(
  db: Knex,
  rawDb: Database.Database,
  embedderModelId?: number | null,
): Promise<{ articlesIndexed: number; chunksIndexed: number; vectorEnabled: boolean }> {
  const articles = await db('articles').select('id', 'title', 'content');
  let chunksIndexed = 0;
  let vectorEnabled = false;

  const allInsertedIds: number[] = [];
  const allChunkTexts: string[] = [];

  await db.transaction(async (trx) => {
    await trx('kb_chunks').del();
    for (const art of articles) {
      const fullText = `${art.title}\n\n${art.content || ''}`.trim();
      const pieces = chunkMarkdownText(fullText);
      for (let i = 0; i < pieces.length; i++) {
        const [chunkId] = await trx('kb_chunks').insert({
          article_id: art.id,
          chunk_index: i,
          content: pieces[i],
          token_count: Math.max(1, Math.ceil(pieces[i].length / 4)),
          embedder_model_id: null,
        });
        allInsertedIds.push(chunkId);
        allChunkTexts.push(pieces[i]);
        chunksIndexed++;
      }
    }
  });

  if (allInsertedIds.length > 0) {
    const emb = await generateEmbeddings(db, embedderModelId, allChunkTexts);
    if (emb && emb.vectors.length === allInsertedIds.length) {
      const dims = emb.vectors[0].length;
      vectorEnabled = ensureVecTable(rawDb, 'vec_kb_chunks', dims, emb.model.id);
      if (vectorEnabled) {
        const insertVec = rawDb.prepare('INSERT INTO vec_kb_chunks(rowid, embedding) VALUES (CAST(? AS INTEGER), ?)');
        const tx = rawDb.transaction(() => {
          rawDb.exec('DELETE FROM vec_kb_chunks;');
          for (let i = 0; i < allInsertedIds.length; i++) {
            insertVec.run(allInsertedIds[i], Buffer.from(new Float32Array(emb.vectors[i]).buffer));
          }
        });
        tx();
        await db('kb_chunks').update({ embedder_model_id: emb.model.id });
      }
    }
  }

  logger.info(
    'VECTOR',
    `KB reindex complete: articles=${articles.length}, chunks=${chunksIndexed}, vector=${vectorEnabled}`,
  );
  return { articlesIndexed: articles.length, chunksIndexed, vectorEnabled };
}

export async function reindexAgentMemories(
  db: Knex,
  rawDb: Database.Database,
  agentId?: number | null,
  embedderModelId?: number | null,
): Promise<{ memoriesIndexed: number; vectorEnabled: boolean }> {
  let q = db('agents_memories').select('id', 'agent', 'memory');
  if (agentId) q = q.where({ agent: agentId });
  const rows = await q;
  if (rows.length === 0) {
    return { memoriesIndexed: 0, vectorEnabled: false };
  }

  let effectiveEmbedderId = embedderModelId ?? null;
  if (!effectiveEmbedderId && agentId) {
    const cfg = await db('agents_memory_configs').where({ agent: agentId }).first();
    effectiveEmbedderId = cfg?.embedder_model ?? null;
  }

  const emb = await generateEmbeddings(
    db,
    effectiveEmbedderId,
    rows.map((r: any) => r.memory),
  );
  if (!emb || emb.vectors.length === 0) {
    return { memoriesIndexed: 0, vectorEnabled: false };
  }

  const dims = emb.vectors[0].length;
  const vectorEnabled = ensureVecTable(rawDb, 'vec_agent_memories', dims, emb.model.id);
  if (vectorEnabled) {
    const delStmt = rawDb.prepare('DELETE FROM vec_agent_memories WHERE rowid = CAST(? AS INTEGER)');
    const insStmt = rawDb.prepare('INSERT INTO vec_agent_memories(rowid, embedding) VALUES (CAST(? AS INTEGER), ?)');
    const tx = rawDb.transaction(() => {
      for (let i = 0; i < rows.length; i++) {
        delStmt.run(rows[i].id);
        insStmt.run(rows[i].id, Buffer.from(new Float32Array(emb.vectors[i]).buffer));
      }
    });
    tx();
    await db('agents_memories')
      .whereIn(
        'id',
        rows.map((r: any) => r.id),
      )
      .update({ embedding_model_id: emb.model.id });
  }

  logger.info('VECTOR', `Memory reindex complete: memories=${rows.length}, vector=${vectorEnabled}`);
  return { memoriesIndexed: rows.length, vectorEnabled };
}

export async function searchKnowledgeBase(
  db: Knex,
  rawDb: Database.Database,
  params: {
    query: string;
    embedderModelId?: number | null;
    rerankerModelId?: number | null;
    categoryIds?: number[];
    tagIds?: number[];
    topK?: number;
    minScore?: number;
    mode?: 'vector' | 'lexical' | 'hybrid';
  },
): Promise<RetrievedChunk[]> {
  const topK = params.topK ?? 5;
  const minScore = params.minScore ?? 0;
  const mode = params.mode ?? 'hybrid';

  // Ensure chunks exist
  const chunkCountRow = await db('kb_chunks').count('* as cnt').first();
  if (Number(chunkCountRow?.cnt || 0) === 0) {
    await reindexKnowledgeBase(db, rawDb, params.embedderModelId);
  }

  let baseChunksQuery = db('kb_chunks')
    .join('articles', 'kb_chunks.article_id', 'articles.id')
    .leftJoin('categories', 'articles.category', 'categories.id')
    .select(
      'kb_chunks.id as chunk_id',
      'kb_chunks.article_id',
      'kb_chunks.chunk_index',
      'kb_chunks.content',
      'articles.title as article_title',
      'categories.name as category_name',
    );

  if (params.categoryIds && params.categoryIds.length > 0) {
    baseChunksQuery = baseChunksQuery.whereIn('articles.category', params.categoryIds);
  }
  if (params.tagIds && params.tagIds.length > 0) {
    baseChunksQuery = baseChunksQuery.whereExists(
      db('articles_tags')
        .whereRaw('articles_tags.article = articles.id')
        .whereIn('articles_tags.tag', params.tagIds),
    );
  }

  const candidateChunks = (await baseChunksQuery) as Array<Omit<RetrievedChunk, 'score'>>;
  if (candidateChunks.length === 0) return [];

  const vectorScores = new Map<number, number>();
  if (mode !== 'lexical') {
    const emb = await generateEmbeddings(db, params.embedderModelId, [params.query]);
    if (emb && emb.vectors[0] && isVecLoaded(rawDb)) {
      const vecMeta = rawDb.prepare('SELECT dimensions FROM vec_meta WHERE table_name = ?').get('vec_kb_chunks') as
        | { dimensions: number }
        | undefined;
      if (!vecMeta || vecMeta.dimensions !== emb.vectors[0].length) {
        await reindexKnowledgeBase(db, rawDb, emb.model.id);
      }
      const vecRows = rawDb
        .prepare('SELECT rowid, distance FROM vec_kb_chunks WHERE embedding MATCH ? ORDER BY distance LIMIT ?')
        .all(Buffer.from(new Float32Array(emb.vectors[0]).buffer), Math.min(50, candidateChunks.length * 2)) as Array<{
        rowid: number;
        distance: number;
      }>;
      for (const vr of vecRows) {
        const sim = Math.max(0, 1 / (1 + Number(vr.distance || 0)));
        vectorScores.set(Number(vr.rowid), sim);
      }
    }
  }

  let scored: RetrievedChunk[] = candidateChunks.map((c) => {
    const vScore = vectorScores.get(c.chunk_id) ?? 0;
    const lScore = lexicalScore(params.query, `${c.article_title}\n${c.content}`);
    const combined =
      mode === 'vector'
        ? vectorScores.size > 0
          ? vScore
          : lScore
        : mode === 'lexical'
          ? lScore
          : vectorScores.size > 0
            ? vScore * 0.55 + lScore * 0.45
            : lScore;
    return { ...c, score: Number(combined.toFixed(4)) };
  });

  scored.sort((a, b) => b.score - a.score);
  const pool = scored.slice(0, Math.max(topK * 3, 12));

  if (params.rerankerModelId && pool.length > 0) {
    const reranked = await applyRerank(
      db,
      params.rerankerModelId,
      params.query,
      pool.map((p) => `${p.article_title}\n${p.content}`),
    );
    if (reranked) {
      const rescored = reranked.map((r) => ({
        ...pool[r.index],
        score: Number((r.score * 0.7 + pool[r.index].score * 0.3).toFixed(4)),
      }));
      scored = rescored.sort((a, b) => b.score - a.score);
    }
  }

  return scored.filter((s) => s.score >= minScore).slice(0, topK);
}

export async function searchAgentMemoriesSemantic(
  db: Knex,
  rawDb: Database.Database,
  params: {
    agentId: number;
    query: string;
    embedderModelId?: number | null;
    rerankerModelId?: number | null;
    topK?: number;
  },
): Promise<RetrievedMemory[]> {
  const topK = params.topK ?? 5;
  const rows = await db('agents_memories').where({ agent: params.agentId }).select('*');
  if (rows.length === 0) return [];

  const vectorScores = new Map<number, number>();
  if (params.embedderModelId && isVecLoaded(rawDb)) {
    const needsReindex = rows.some((r: any) => r.embedding_model_id !== params.embedderModelId);
    if (needsReindex) {
      await reindexAgentMemories(db, rawDb, params.agentId, params.embedderModelId);
    }
    const emb = await generateEmbeddings(db, params.embedderModelId, [params.query]);
    if (emb && emb.vectors[0]) {
      const exists = rawDb
        .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'vec_agent_memories'`)
        .get();
      if (exists) {
        const vecRows = rawDb
          .prepare('SELECT rowid, distance FROM vec_agent_memories WHERE embedding MATCH ? ORDER BY distance LIMIT ?')
          .all(Buffer.from(new Float32Array(emb.vectors[0]).buffer), Math.min(50, rows.length * 3)) as Array<{
          rowid: number;
          distance: number;
        }>;
        for (const vr of vecRows) {
          vectorScores.set(Number(vr.rowid), Math.max(0, 1 / (1 + Number(vr.distance || 0))));
        }
      }
    }
  }

  let scored: RetrievedMemory[] = rows.map((r: any) => {
    const vScore = vectorScores.get(r.id) ?? 0;
    const lScore = lexicalScore(params.query, `${r.category || ''} ${r.memory}`);
    const score = vectorScores.size > 0 ? vScore * 0.6 + lScore * 0.4 : lScore;
    return {
      memory_id: r.id,
      agent: r.agent,
      category: r.category,
      tags: JSON.parse(r.tags || '[]'),
      memory: r.memory,
      score: Number(score.toFixed(4)),
    };
  });

  scored.sort((a, b) => b.score - a.score);
  const pool = scored.slice(0, Math.max(topK * 2, 10));

  if (params.rerankerModelId && pool.length > 0) {
    const reranked = await applyRerank(
      db,
      params.rerankerModelId,
      params.query,
      pool.map((p) => p.memory),
    );
    if (reranked) {
      scored = reranked
        .map((r) => ({ ...pool[r.index], score: Number((r.score * 0.7 + pool[r.index].score * 0.3).toFixed(4)) }))
        .sort((a, b) => b.score - a.score);
    }
  }

  return scored.slice(0, topK);
}
