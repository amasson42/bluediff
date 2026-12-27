// Serves dist/ like Gitea 28 does: pages have a script policy that blocks WebAssembly, files have none.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';

const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' };

createServer(async (request, response) => {
  const path = normalize(new URL(request.url, 'http://x').pathname);
  const file = path === '/' ? '/index.html' : path;
  try {
    const body = await readFile(join('dist', file));
    // The .wasm file gets a general type on purpose: some servers do not know it.
    const headers = { 'Content-Type': types[extname(file)] ?? 'application/octet-stream' };
    if (file.endsWith('.html')) headers['Content-Security-Policy'] = "script-src * 'nonce-test'";
    response.writeHead(200, headers).end(body);
  } catch {
    response.writeHead(404).end();
  }
}).listen(4173);
