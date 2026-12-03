import express, { type Express } from 'express';
import { ensureDirectories, resolveAppPaths, type AppPaths } from './config/env.ts';
import { logger } from './config/logger.ts';
import { createDatabase, type DbContext } from './db/database.ts';
import { initializeSchema } from './db/schema.ts';
import { seedDatabase, type SeedOptions } from './db/seed.ts';
import { RunBroker } from './engine/sseBroker.ts';
import { WorkflowEngine } from './engine/workflowRunner.ts';
import { McpManager } from './mcps/manager.ts';
import { createAgentsRouter } from './routes/agents.ts';
import { createCanvasRouter } from './routes/canvas.ts';
import { createCapabilitiesRouter } from './routes/capabilities.ts';
import { handleRouteError } from './routes/helpers.ts';
import { createMemoriesKbSettingsRouters } from './routes/memoriesKbSettings.ts';
import { createModelsRouter } from './routes/models.ts';
import { createProvidersRouter } from './routes/providers.ts';
import { createTeamsAndSessionsRouters } from './routes/teamsSessions.ts';
import { createWorkflowsRouter } from './routes/workflows.ts';
import { SkillsManager } from './skills/manager.ts';
import { ToolRegistry } from './tools/registry.ts';

export interface AppRuntime {
  app: Express;
  dbCtx: DbContext;
  paths: AppPaths;
  toolRegistry: ToolRegistry;
  skillsManager: SkillsManager;
  mcpManager: McpManager;
  broker: RunBroker;
  engine: WorkflowEngine;
  shutdown: () => Promise<void>;
}

export interface CreateAppOptions {
  dbFilename?: string;
  customRoot?: string;
  watchFiles?: boolean;
  seedOptions?: SeedOptions;
}

export async function createAppRuntime(options: CreateAppOptions = {}): Promise<AppRuntime> {
  const paths = resolveAppPaths(options.customRoot);
  if (options.dbFilename) {
    paths.dbPath = options.dbFilename;
  }
  ensureDirectories(paths);
  logger.info('BOOT', `Database path: ${paths.dbPath}`);

  const dbCtx = createDatabase(paths.dbPath);
  await initializeSchema(dbCtx.db);

  const toolRegistry = new ToolRegistry(dbCtx.db, [paths.builtinToolsDir, paths.customToolsDir]);
  await toolRegistry.syncFromDisk();

  await seedDatabase(dbCtx.db, {
    workspaceRoot: paths.rootDir,
    skillsDir: paths.skillsDir,
    ...(options.seedOptions || {}),
  });

  const skillsManager = new SkillsManager(dbCtx.db, paths.skillsDir);
  await skillsManager.syncFromDisk();

  if (options.watchFiles !== false) {
    toolRegistry.startWatching();
    skillsManager.startWatching();
    logger.info('BOOT', 'File watchers active for tools & skills directories');
  }

  const mcpManager = new McpManager(dbCtx.db);
  const broker = new RunBroker();
  const engine = new WorkflowEngine(dbCtx.db, paths, toolRegistry, mcpManager, broker, dbCtx.rawDb);

  const app = express();
  app.use(express.json({ limit: '5mb' }));

  app.use('/api', (req, res, next) => {
    const start = Date.now();
    res.on('finish', () => {
      if (req.originalUrl === '/api/health' && res.statusCode < 400) return;
      const elapsed = Date.now() - start;
      logger.info('HTTP', `${req.method} ${req.originalUrl} -> ${res.statusCode} (${elapsed}ms)`);
    });
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, app: 'agents-flows' });
  });

  app.use('/api/providers', createProvidersRouter(dbCtx.db));
  app.use('/api/models', createModelsRouter(dbCtx.db));
  app.use('/api/agents', createAgentsRouter(dbCtx.db));

  const { toolsRouter, skillsRouter, mcpsRouter } = createCapabilitiesRouter(
    dbCtx.db,
    toolRegistry,
    skillsManager,
    mcpManager,
  );
  app.use('/api/tools', toolsRouter);
  app.use('/api/skills', skillsRouter);
  app.use('/api/mcps', mcpsRouter);

  const { teamsRouter, sessionsRouter } = createTeamsAndSessionsRouters(dbCtx.db, engine, broker);
  app.use('/api/teams', teamsRouter);
  app.use('/api/sessions', sessionsRouter);

  app.use('/api/workflows', createWorkflowsRouter(dbCtx.db, engine, broker));
  app.use('/api/canvas', createCanvasRouter(dbCtx.db));

  const { memoriesRouter, kbRouter, settingsRouter } = createMemoriesKbSettingsRouters(dbCtx.db, paths, dbCtx.rawDb);
  app.use('/api/memories', memoriesRouter);
  app.use('/api/kb', kbRouter);
  app.use('/api/settings', settingsRouter);

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found' });
  });

  app.use(handleRouteError);

  return {
    app,
    dbCtx,
    paths,
    toolRegistry,
    skillsManager,
    mcpManager,
    broker,
    engine,
    shutdown: async () => {
      await toolRegistry.stopWatching();
      await skillsManager.stopWatching();
      await mcpManager.shutdownAll();
      await dbCtx.close();
    },
  };
}
