import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { NODE_ENV, PORT } from './src/server/config/env.ts';
import { createAppRuntime } from './src/server/app.ts';

async function bootstrap() {
  const runtime = await createAppRuntime({
    watchFiles: true,
    seedOptions: {
      includeFakeProvider: true,
      includeDemoTeam: true,
    },
  });

  const { app } = runtime;

  if (NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found. Run npm run build.');
      }
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`agents-flows listening on http://0.0.0.0:${PORT}`);
  });

  const cleanup = async () => {
    server.close();
    await runtime.shutdown();
    process.exit(0);
  };

  process.on('SIGINT', cleanup);
  process.on('SIGTERM', cleanup);
}

bootstrap().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
