/**
 * Where the inkwell lives: the app's data folder (refs/library.bib, doc/,
 * figure/), which does not have to sit inside the git tree. INK_INKWELL
 * decides; with it unset we use ./inkwell in the checkout, falling back to
 * ~/repos/inkwell when the checkout has none (the moved-outside layout).
 */

import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

export function inkwellDir(): string {
  const env = process.env.INK_INKWELL;
  if (env) return resolve(env);
  const inRepo = join(process.cwd(), 'inkwell');
  if (!existsSync(inRepo) && process.env.HOME) {
    const outside = join(process.env.HOME, 'repos', 'inkwell');
    if (existsSync(outside)) return resolve(outside);
  }
  return resolve(inRepo);
}

/**
 * Roots the /ink-api file bridge may read and write. INK_ROOTS_ONLY (set by
 * `./start.sh DIR …`) locks the app to the folder it was launched with: the
 * repo cwd and the INK_FILE_ROOTS defaults drop out, and only that folder
 * plus the inkwell (the app's own data folder, where the library and new
 * docs live) stay reachable.
 */
export function allowedRoots(): string[] {
  const only = (process.env.INK_ROOTS_ONLY ?? '').split(':').filter(Boolean);
  const roots =
    only.length > 0
      ? [...only, inkwellDir()]
      : [
          process.cwd(),
          inkwellDir(),
          ...(process.env.INK_FILE_ROOTS ?? '').split(':').filter(Boolean),
        ];
  return [...new Set(roots.map((p) => resolve(p)))];
}
