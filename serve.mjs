// Проба на твоя компютър: node build.mjs, после node serve.mjs
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('./site', import.meta.url)), port = +process.env.PORT || 8080;
const T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
createServer(async (q, s) => {
  try {
    const p = normalize(decodeURIComponent(new URL(q.url, 'http://x').pathname)).replace(/^([/\\])+/, '');
    if (p.startsWith('..')) throw 0;
    const f = join(root, p || 'index.html'), b = await readFile(f);
    s.writeHead(200, { 'content-type': T[extname(f)] || 'application/octet-stream' }).end(b);
  } catch { s.writeHead(404).end('404'); }
}).listen(port, '127.0.0.1', () => console.log(`Отвори http://localhost:${port}`));
