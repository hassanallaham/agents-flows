import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import chokidar, { type FSWatcher } from 'chokidar';
import type { Knex } from 'knex';
import { BaseTool, zodSchemaToJsonSchema } from './BaseTool.ts';
import { assignMemoryToolsToMemoriesAgent } from '../db/seed.ts';
import { logger } from '../config/logger.ts';

export class ToolRegistry {
  private readonly db: Knex;
  private readonly directories: string[];
  private readonly tools = new Map<string, BaseTool>();
  private readonly fileMtimes = new Map<string, number>();
  private watcher: FSWatcher | null = null;

  constructor(db: Knex, directories: string[]) {
    this.db = db;
    this.directories = directories;
  }

  getTool(name: string): BaseTool | undefined {
    return this.tools.get(name);
  }

  listLoadedTools(): BaseTool[] {
    return [...this.tools.values()];
  }

  async syncFromDisk(): Promise<void> {
    const discovered = new Map<string, { instance: BaseTool; sourcePath: string }>();

    for (const dir of this.directories) {
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const files = fs
        .readdirSync(dir)
        .filter((f) => (f.endsWith('.ts') || f.endsWith('.js') || f.endsWith('.mjs')) && !f.endsWith('.d.ts'))
        .sort();

      for (const file of files) {
        const fullPath = path.join(dir, file);
        const mtime = fs.statSync(fullPath).mtimeMs;
        const prevMtime = this.fileMtimes.get(fullPath);
        const baseHref = pathToFileURL(fullPath).href;
        const fileUrl = prevMtime && prevMtime !== mtime ? `${baseHref}?t=${mtime}` : baseHref;
        this.fileMtimes.set(fullPath, mtime);
        try {
          const mod = (await import(/* @vite-ignore */ fileUrl)) as { default?: BaseTool };
          const instance = mod?.default;
          if (instance && typeof instance.execute === 'function' && instance.name && instance.inputsSchema) {
            discovered.set(instance.name, { instance, sourcePath: fullPath });
          }
        } catch (err) {
          logger.error('TOOLS', `Failed loading tool file ${fullPath}`, err);
        }
      }
    }

    this.tools.clear();
    for (const [name, entry] of discovered.entries()) {
      this.tools.set(name, entry.instance);
      const schemaJson = JSON.stringify(zodSchemaToJsonSchema(entry.instance.inputsSchema));

      const existing = await this.db('tools').where({ name }).first();
      if (existing) {
        await this.db('tools').where({ id: existing.id }).update({
          description: entry.instance.description,
          inputs_schema_json: schemaJson,
          source_path: entry.sourcePath,
        });
      } else {
        await this.db('tools').insert({
          name,
          description: entry.instance.description,
          inputs_schema_json: schemaJson,
          require_approval: entry.instance.requireApproval ? 1 : 0,
          is_enabled: 1,
          source_path: entry.sourcePath,
        });
      }
    }

    // Remove DB tool entries whose files no longer exist on disk
    const dbTools = await this.db('tools').select('id', 'name');
    for (const row of dbTools) {
      if (!discovered.has(row.name)) {
        await this.db('tools').where({ id: row.id }).del();
      }
    }

    await assignMemoryToolsToMemoriesAgent(this.db);
    logger.info('TOOLS', `Synced ${this.tools.size} tool(s) from disk`);
  }

  startWatching(): void {
    if (this.watcher) return;
    for (const dir of this.directories) {
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    }
    this.watcher = chokidar.watch(this.directories, {
      ignoreInitial: true,
      depth: 1,
    });
    const resync = () => {
      this.syncFromDisk().catch(() => {});
    };
    this.watcher.on('add', resync);
    this.watcher.on('change', resync);
    this.watcher.on('unlink', resync);
  }

  async stopWatching(): Promise<void> {
    if (this.watcher) {
      await this.watcher.close();
      this.watcher = null;
    }
  }
}
