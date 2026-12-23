/**
 * Dev/preview-server file API powering "open by path" + live reload:
 *   GET  /ink-api/stat?path=...   -> {mtimeMs, size}
 *   GET  /ink-api/file?path=...   -> file bytes
 *   POST /ink-api/file?path=...   -> write .svg back
 *
 * Restricted to roots: the repo cwd plus colon-separated INK_FILE_ROOTS
 * (e.g. INK_FILE_ROOTS=/nfs/roberts/project/pi_das75/wh523). The server runs
 * as the user and is reached via port-forward, so this is the same trust
 * level as the shell — the root allowlist is defense, not a sandbox.
 */

import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import type { Connect, Plugin, PreviewServer, ViteDevServer } from 'vite';

const MAX_BYTES = 64 * 1024 * 1024;

function allowedRoots(): string[] {
  return [process.cwd(), ...(process.env.INK_FILE_ROOTS ?? '').split(':').filter(Boolean)].map((p) => resolve(p));
}

function isAllowed(rawPath: string): boolean {
  const p = resolve(rawPath);
  return allowedRoots().some((r) => p === r || p.startsWith(r + sep));
}

type MinimalResponse = {
  statusCode: number;
  setHeader(key: string, value: string): void;
  end(body?: string | Uint8Array): void;
};

async function handler(req: Connect.IncomingMessage, res: MinimalResponse): Promise<void> {
  const url = new URL(req.url ?? '', 'http://ink.local');
  const path = url.searchParams.get('path') ?? '';
  if (!path || !isAllowed(path)) {
    res.statusCode = 403;
    res.end('forbidden: path outside allowed roots (set INK_FILE_ROOTS)');
    return;
  }
  try {
    if (url.pathname === '/ink-api/stat') {
      const s = await stat(path);
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ mtimeMs: s.mtimeMs, size: s.size }));
    } else if (url.pathname === '/ink-api/file' && req.method === 'GET') {
      const s = await stat(path);
      if (s.size > MAX_BYTES) {
        res.statusCode = 413;
        res.end('file too large');
        return;
      }
      res.setHeader('content-type', 'image/svg+xml');
      res.end(await readFile(path));
    } else if (url.pathname === '/ink-api/file' && req.method === 'POST') {
      if (!path.toLowerCase().endsWith('.svg')) {
        res.statusCode = 400;
        res.end('only .svg writes are allowed');
        return;
      }
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const body = Buffer.concat(chunks);
      if (body.length > MAX_BYTES) {
        res.statusCode = 413;
        res.end('payload too large');
        return;
      }
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, body);
      res.end('ok');
    } else {
      res.statusCode = 404;
      res.end('not found');
    }
  } catch (err) {
    res.statusCode = 500;
    res.end(String(err));
  }
}

function middleware(): Connect.NextHandleFunction {
  return (req, res, next) => {
    if (!(req.url ?? '').startsWith('/ink-api/')) {
      next();
      return;
    }
    handler(req, res).catch(next);
  };
}

export function inkFiles(): Plugin {
  return {
    name: 'ink-files',
    configureServer(server: ViteDevServer) {
      server.middlewares.use(middleware());
    },
    configurePreviewServer(server: PreviewServer) {
      server.middlewares.use(middleware());
    },
  };
}
