/**
 * `!INCLUDE[path.md]` line expansion for doc mode — assemble a manuscript
 * from section files (relative to the including doc; absolute paths ok).
 * Pure function: the caller supplies the reader (which enforces the file
 * API's allowed roots), so this is unit-testable without a server.
 */

import { dirname, isAbsolute, resolve } from 'node:path';

const INCLUDE_RE = /^!INCLUDE\[(.+)\][ \t]*\n?/gm;
const MAX_DEPTH = 5;

export async function expandIncludes(
  md: string,
  docDir: string,
  read: (absPath: string) => Promise<string>,
  depth = 0,
): Promise<string> {
  if (depth > MAX_DEPTH || !md.includes('!INCLUDE[')) return md;
  const parts = md.split(INCLUDE_RE); // even idx = literal text, odd idx = captured path
  let out = parts[0] ?? '';
  for (let i = 1; i < parts.length; i += 2) {
    const target = (parts[i] ?? '').trim();
    try {
      const abs = isAbsolute(target) ? resolve(target) : resolve(docDir, target);
      out += await expandIncludes(await read(abs), dirname(abs), read, depth + 1);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      out += `\n> **INCLUDE failed:** \`${target}\` — ${msg}\n`;
    }
    out += parts[i + 1] ?? '';
  }
  return out;
}
