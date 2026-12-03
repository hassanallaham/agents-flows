import path from 'node:path';
import fs from 'node:fs';
import dotenv from 'dotenv';

dotenv.config();

export interface AppPaths {
  rootDir: string;
  dataDir: string;
  dbPath: string;
  skillsDir: string;
  uploadsDir: string;
  builtinToolsDir: string;
  customToolsDir: string;
}

export function resolveAppPaths(customRoot?: string): AppPaths {
  const codeRoot = process.cwd();
  const rootDir = customRoot ? path.resolve(customRoot) : codeRoot;
  const dataDir = path.resolve(rootDir, process.env.DATA_DIR || 'data');
  const dbPath = process.env.DB_PATH
    ? path.resolve(rootDir, process.env.DB_PATH)
    : path.resolve(dataDir, 'app.sqlite');
  const skillsDir = path.resolve(dataDir, 'skills');
  const uploadsDir = path.resolve(dataDir, 'uploads');
  const customToolsDir = path.resolve(dataDir, 'tools');
  const builtinToolsDir = path.resolve(codeRoot, 'src/server/tools/builtin');

  return {
    rootDir,
    dataDir,
    dbPath,
    skillsDir,
    uploadsDir,
    builtinToolsDir,
    customToolsDir,
  };
}

export function ensureDirectories(paths: AppPaths): void {
  for (const dir of [paths.dataDir, paths.skillsDir, paths.uploadsDir, paths.customToolsDir]) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }
  const dbDir = path.dirname(paths.dbPath);
  if (paths.dbPath !== ':memory:' && !fs.existsSync(dbDir)) {
    fs.mkdirSync(dbDir, { recursive: true });
  }
}

export const PORT = Number(process.env.PORT || 3000);
export const NODE_ENV = process.env.NODE_ENV || 'development';
