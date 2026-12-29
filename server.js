import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { attachUpgradeRelay, infoMiddleware } from './server/relay.js';

const PORT = Number(process.env.PORT || 8080);
const DIST = resolve('dist');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.task': 'application/octet-stream',
};

const HEADERS = {
  'Content-Security-Policy': "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; img-src 'self' data: blob:; style-src 'self'; connect-src 'self' ws: wss: https://generativelanguage.googleapis.com",
  'Permissions-Policy': 'camera=(self)',
  'X-Content-Type-Options': 'nosniff',
};

const server = createServer(async (req, res) => {
  for (const [k, v] of Object.entries(HEADERS)) res.setHeader(k, v);
  const path = (req.url ?? '/').split('?')[0];
  if (path === '/api/info') return infoMiddleware(req, res);

  const safeRel = path === '/' ? 'index.html' : path.replace(/^\/+/, '');
  const target = resolve(join(DIST, safeRel));
  if (!target.startsWith(DIST)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  try {
    const data = await readFile(target);
    res.setHeader('Content-Type', MIME[extname(target)] ?? 'application/octet-stream');
    res.writeHead(200);
    res.end(data);
  } catch {
    res.writeHead(404);
    res.end('Not found');
  }
});

attachUpgradeRelay(server);
server.listen(PORT, '0.0.0.0', () => {
  console.log(`Pinch Paint running at http://localhost:${PORT}`);
});
