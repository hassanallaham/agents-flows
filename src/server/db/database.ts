import knex, { type Knex } from 'knex';
import Database from 'better-sqlite3';
import * as sqliteVec from 'sqlite-vec';
import fs from 'node:fs';
import path from 'node:path';

export interface DbContext {
  db: Knex;
  rawDb: Database.Database;
  close: () => Promise<void>;
}

export function createDatabase(filename: string): DbContext {
  if (filename !== ':memory:') {
    const dir = path.dirname(filename);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  let capturedRawDb: Database.Database | null = null;

  const db = knex({
    client: 'better-sqlite3',
    connection: {
      filename,
    },
    useNullAsDefault: true,
    pool: {
      min: 1,
      max: 1,
      afterCreate: (conn: Database.Database, done: (err: Error | null, conn: Database.Database) => void) => {
        try {
          conn.pragma('foreign_keys = ON');
          conn.pragma('busy_timeout = 5000');
          if (filename !== ':memory:') {
            conn.pragma('journal_mode = WAL');
          }
          try {
            sqliteVec.load(conn);
          } catch {
            // sqlite-vec may be unavailable in restricted environments; v1 does not require vector queries
          }
          capturedRawDb = conn;
          done(null, conn);
        } catch (err) {
          done(err as Error, conn);
        }
      },
    },
  });

  // Trigger pool initialization immediately so rawDb is accessible synchronously after an initial query
  return {
    db,
    get rawDb(): Database.Database {
      if (!capturedRawDb) {
        throw new Error('Database connection not initialized yet. Run a query first.');
      }
      return capturedRawDb;
    },
    close: async () => {
      await db.destroy();
    },
  };
}
