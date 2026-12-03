import type { Knex } from 'knex';

const ALLOWED_KB_TABLES = new Set(['categories', 'tags', 'articles', 'articles_tags']);

const FORBIDDEN_KEYWORDS = [
  'PRAGMA',
  'ATTACH',
  'DETACH',
  'VACUUM',
  'CREATE',
  'DROP',
  'ALTER',
  'REINDEX',
  'ANALYZE',
  'REPLACE',
  'SAVEPOINT',
  'RELEASE',
  'ROLLBACK',
  'BEGIN',
  'COMMIT',
];

const FORBIDDEN_TABLES = [
  'providers',
  'models',
  'agents',
  'agent_contacts',
  'agents_memories',
  'teams',
  'teams_agents',
  'sessions',
  'messages',
  'tools',
  'agents_tools',
  'skills',
  'agents_skills',
  'mcps',
  'agents_mcps',
  'media_uploads',
  'settings',
  'sqlite_master',
  'sqlite_schema',
  'sqlite_temp_master',
  'sqlite_sequence',
];

function stripCommentsAndStrings(sql: string): string {
  return sql
    .replace(/--[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/'(?:''|[^'])*'/g, "''")
    .replace(/"(?:""|[^"])*"/g, '""');
}

export function validateKnowledgeSql(rawSql: string): { isWrite: boolean; cleanSql: string } {
  const cleanSql = rawSql.trim().replace(/;+\s*$/, '');
  if (!cleanSql) {
    throw new Error('SQL query cannot be empty.');
  }

  const stripped = stripCommentsAndStrings(cleanSql);

  // Reject multi-statement queries
  if (stripped.includes(';')) {
    throw new Error('Only a single SQL statement is allowed per knowledge_sql call.');
  }

  const upper = stripped.toUpperCase();
  const firstWord = upper.trimStart().split(/\s+/)[0];
  if (!['SELECT', 'WITH', 'INSERT', 'UPDATE', 'DELETE'].includes(firstWord)) {
    throw new Error(`Statement type "${firstWord}" is not allowed in knowledge_sql.`);
  }

  for (const kw of FORBIDDEN_KEYWORDS) {
    const regex = new RegExp(`\\b${kw}\\b`, 'i');
    if (regex.test(stripped)) {
      throw new Error(`Forbidden SQL keyword "${kw}" in knowledge_sql.`);
    }
  }

  // Block any reference to non-KB tables (outside string literals)
  for (const tbl of FORBIDDEN_TABLES) {
    const regex = new RegExp(`\\b${tbl}\\b`, 'i');
    if (regex.test(stripped)) {
      throw new Error(`Access to table "${tbl}" is forbidden. knowledge_sql may only access categories, tags, articles, and articles_tags.`);
    }
  }

  // Extract explicit table targets in FROM / JOIN / INTO / UPDATE
  const cteNames = new Set<string>();
  const cteMatches = stripped.matchAll(/\b(?:WITH|,)\s*([a-zA-Z_][a-zA-Z0-9_]*)\s+AS\s*\(/gi);
  for (const m of cteMatches) {
    cteNames.add(m[1].toLowerCase());
  }

  const tableMatches = stripped.matchAll(/\b(?:FROM|JOIN|INTO|UPDATE)\s+([a-zA-Z_][a-zA-Z0-9_]*)/gi);
  for (const m of tableMatches) {
    const ident = m[1].toLowerCase();
    if (!ALLOWED_KB_TABLES.has(ident) && !cteNames.has(ident)) {
      throw new Error(`Table "${ident}" is not in the Knowledge Base allowlist (categories, tags, articles, articles_tags).`);
    }
  }

  const isWrite = /\b(INSERT|UPDATE|DELETE)\b/i.test(stripped);
  return { isWrite, cleanSql };
}

export async function runKnowledgeSql(db: Knex, rawSql: string): Promise<{ isWrite: boolean; rows?: unknown[]; changes?: number }> {
  const { isWrite, cleanSql } = validateKnowledgeSql(rawSql);
  const result = await db.raw(cleanSql);
  if (isWrite) {
    const changes = typeof result?.changes === 'number' ? result.changes : 0;
    return { isWrite: true, changes };
  }
  const rows = Array.isArray(result) ? result : [];
  return { isWrite: false, rows };
}
