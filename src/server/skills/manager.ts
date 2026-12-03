import fs from 'node:fs';
import path from 'node:path';
import chokidar, { type FSWatcher } from 'chokidar';
import AdmZip from 'adm-zip';
import type { Knex } from 'knex';
import { assertSafePublicUrl, resolveWithinWorkspace } from '../services/security.ts';
import { logger } from '../config/logger.ts';

export interface ParsedSkill {
  name: string;
  slug: string;
  description: string;
  instructions: string;
  folder_path: string;
  has_scripts: boolean;
}

export function slugifySkillName(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'skill';
}

export function parseSkillMarkdown(raw: string, fallbackSlug: string): { name: string; description: string; instructions: string } {
  const trimmed = raw.trim();
  const fmMatch = trimmed.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  let name = fallbackSlug;
  let description = 'Custom agent skill';
  let instructions = trimmed;

  if (fmMatch) {
    const yamlBlock = fmMatch[1];
    instructions = fmMatch[2].trim();
    const nameMatch = yamlBlock.match(/^name:\s*["']?(.+?)["']?\s*$/m);
    if (nameMatch) name = nameMatch[1].trim();
    const descMatch = yamlBlock.match(/^description:\s*["']?(.+?)["']?\s*$/m);
    if (descMatch) description = descMatch[1].trim();
  }

  return { name, description, instructions };
}

export function listSkillFiles(folderPath: string | null): { scripts: string[]; references: string[] } {
  if (!folderPath || !fs.existsSync(folderPath)) {
    return { scripts: [], references: [] };
  }
  const readDirFiles = (sub: string): string[] => {
    const full = path.join(folderPath, sub);
    if (!fs.existsSync(full) || !fs.statSync(full).isDirectory()) return [];
    return fs.readdirSync(full).filter((f) => fs.statSync(path.join(full, f)).isFile());
  };
  return {
    scripts: readDirFiles('scripts'),
    references: readDirFiles('references'),
  };
}

export class SkillsManager {
  private readonly db: Knex;
  private readonly skillsDir: string;
  private watcher: FSWatcher | null = null;

  constructor(db: Knex, skillsDir: string) {
    this.db = db;
    this.skillsDir = skillsDir;
  }

  async syncFromDisk(): Promise<void> {
    if (!fs.existsSync(this.skillsDir)) {
      fs.mkdirSync(this.skillsDir, { recursive: true });
    }

    const entries = fs.readdirSync(this.skillsDir, { withFileTypes: true });
    const discoveredSlugs = new Set<string>();

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const slug = entry.name;
      const folderPath = path.join(this.skillsDir, slug);
      const skillFile = path.join(folderPath, 'SKILL.md');
      if (!fs.existsSync(skillFile)) continue;

      const raw = fs.readFileSync(skillFile, 'utf8');
      const parsed = parseSkillMarkdown(raw, slug);
      const files = listSkillFiles(folderPath);
      const hasScripts = files.scripts.length > 0 ? 1 : 0;

      discoveredSlugs.add(slug);

      const existing = await this.db('skills').where({ slug }).first();
      if (existing) {
        await this.db('skills').where({ id: existing.id }).update({
          name: parsed.name,
          description: parsed.description,
          instructions: parsed.instructions,
          folder_path: folderPath,
          has_scripts: hasScripts,
          updated_at: this.db.fn.now(),
        });
      } else {
        await this.db('skills')
          .insert({
            name: parsed.name,
            slug,
            description: parsed.description,
            instructions: parsed.instructions,
            folder_path: folderPath,
            has_scripts: hasScripts,
          })
          .onConflict('name')
          .ignore();
      }
    }

    // Remove disk-backed skills whose folder was deleted
    const diskRows = await this.db('skills').whereNotNull('folder_path');
    for (const row of diskRows) {
      if (!discoveredSlugs.has(row.slug) && !fs.existsSync(path.join(this.skillsDir, row.slug, 'SKILL.md'))) {
        await this.db('skills').where({ id: row.id }).del();
      }
    }
    logger.info('SKILLS', `Synced ${discoveredSlugs.size} skill(s) from disk`);
  }

  startWatching(): void {
    if (this.watcher) return;
    if (!fs.existsSync(this.skillsDir)) {
      fs.mkdirSync(this.skillsDir, { recursive: true });
    }
    this.watcher = chokidar.watch(this.skillsDir, {
      ignoreInitial: true,
      depth: 2,
    });
    const resync = () => {
      this.syncFromDisk().catch(() => {});
    };
    this.watcher.on('add', resync);
    this.watcher.on('change', resync);
    this.watcher.on('unlink', resync);
    this.watcher.on('unlinkDir', resync);
  }

  async stopWatching(): Promise<void> {
    if (this.watcher) {
      await this.watcher.close();
      this.watcher = null;
    }
  }

  writeSkillToDisk(slug: string, name: string, description: string, instructions: string): string {
    const safeSlug = slugifySkillName(slug || name);
    const folderPath = resolveWithinWorkspace(this.skillsDir, safeSlug);
    if (!fs.existsSync(folderPath)) {
      fs.mkdirSync(folderPath, { recursive: true });
    }
    const content = `---\nname: ${JSON.stringify(name)}\ndescription: ${JSON.stringify(description)}\n---\n\n${instructions.trim()}\n`;
    fs.writeFileSync(path.join(folderPath, 'SKILL.md'), content, 'utf8');
    return folderPath;
  }

  async importFromUrl(urlString: string): Promise<Record<string, unknown>> {
    const safeUrl = assertSafePublicUrl(urlString);
    const res = await fetch(safeUrl.toString());
    if (!res.ok) {
      throw new Error(`Failed to fetch skill from URL (${res.status})`);
    }
    const raw = await res.text();
    const fallbackSlug = slugifySkillName(path.basename(safeUrl.pathname, '.md') || 'imported-skill');
    const parsed = parseSkillMarkdown(raw, fallbackSlug);
    const slug = slugifySkillName(parsed.name);
    const folderPath = this.writeSkillToDisk(slug, parsed.name, parsed.description, parsed.instructions);

    const existing = await this.db('skills').where({ slug }).first();
    if (existing) {
      await this.db('skills').where({ id: existing.id }).update({
        name: parsed.name,
        description: parsed.description,
        instructions: parsed.instructions,
        folder_path: folderPath,
        source_url: safeUrl.toString(),
        updated_at: this.db.fn.now(),
      });
      return this.db('skills').where({ id: existing.id }).first();
    }

    const [id] = await this.db('skills').insert({
      name: parsed.name,
      slug,
      description: parsed.description,
      instructions: parsed.instructions,
      folder_path: folderPath,
      source_url: safeUrl.toString(),
      has_scripts: 0,
    });
    return this.db('skills').where({ id }).first();
  }

  async importFromUpload(filename: string, buffer: Buffer): Promise<Record<string, unknown>> {
    const ext = path.extname(filename).toLowerCase();
    if (ext === '.zip') {
      const zip = new AdmZip(buffer);
      const entries = zip.getEntries();
      const skillEntry = entries.find((e) => path.basename(e.entryName) === 'SKILL.md');
      if (!skillEntry) {
        throw new Error('Uploaded zip archive must contain a SKILL.md file.');
      }
      const rawSkill = skillEntry.getData().toString('utf8');
      const baseSlug = slugifySkillName(path.basename(filename, '.zip'));
      const parsed = parseSkillMarkdown(rawSkill, baseSlug);
      const slug = slugifySkillName(parsed.name);
      const targetDir = resolveWithinWorkspace(this.skillsDir, slug);
      fs.mkdirSync(targetDir, { recursive: true });

      // Determine root prefix inside zip if nested in a top-level folder
      const prefix = path.dirname(skillEntry.entryName);
      for (const entry of entries) {
        if (entry.isDirectory) continue;
        let rel = entry.entryName;
        if (prefix && prefix !== '.' && rel.startsWith(prefix + '/')) {
          rel = rel.slice(prefix.length + 1);
        }
        const dest = resolveWithinWorkspace(targetDir, rel);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, entry.getData());
      }

      await this.syncFromDisk();
      return this.db('skills').where({ slug }).first();
    }

    // Plain Markdown upload
    const raw = buffer.toString('utf8');
    const baseSlug = slugifySkillName(path.basename(filename, ext));
    const parsed = parseSkillMarkdown(raw, baseSlug);
    const slug = slugifySkillName(parsed.name);
    this.writeSkillToDisk(slug, parsed.name, parsed.description, parsed.instructions);
    await this.syncFromDisk();
    return this.db('skills').where({ slug }).first();
  }
}
