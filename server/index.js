import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import apiRouter from './routes/api.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_PORT = Number(process.env.PORT || 3456);
const DEFAULT_DIST_DIR = path.resolve(__dirname, '../client/dist');

export function createApp({ distDir = DEFAULT_DIST_DIR } = {}) {
  const app = express();

  app.use(express.json({ limit: '20mb' }));
  app.use(express.urlencoded({ extended: true, limit: '20mb' }));

  app.use('/api', apiRouter);

  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api')) return next();
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    app.get('/', (_req, res) => {
      res.status(200).send(
        '<h3>前端尚未构建</h3><p>请在项目根目录运行 <code>npm run build</code> 后刷新页面。</p>'
      );
    });
  }

  app.use((err, _req, res, _next) => {
    console.error('[Server Error]', err);
    res.status(500).json({ ok: false, error: err?.message || '服务器内部错误' });
  });

  return app;
}

export function startServer({ port = DEFAULT_PORT, distDir = DEFAULT_DIST_DIR, allowRandomFallback = false } = {}) {
  const app = createApp({ distDir });

  return new Promise((resolve, reject) => {
    const listenOn = (targetPort) => {
      const server = app.listen(targetPort, '127.0.0.1', () => {
        const addr = server.address();
        const actualPort = typeof addr === 'object' && addr ? addr.port : targetPort;
        const url = `http://127.0.0.1:${actualPort}`;
        console.log(`\n  NJU Assignment Hub is running at ${url}\n`);
        resolve({ app, server, port: actualPort, url });
      });

      server.on('error', (err) => {
        if (err.code === 'EADDRINUSE' && allowRandomFallback && targetPort !== 0) {
          listenOn(0);
        } else {
          reject(err);
        }
      });
    };

    listenOn(port);
  });
}

// Auto-start when invoked directly via `node server/index.js`
const isDirectRun =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectRun) {
  startServer().catch((err) => {
    console.error('[Fatal]', err);
    process.exit(1);
  });
}
