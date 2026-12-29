/**
 * Where to find the inkwell for tests: same resolution order as
 * plugins/ink-paths.ts (env, repo checkout, ~/repos/inkwell), so the suite
 * passes whether the data folder still lives in the repo or moved outside.
 * Not a test file — vitest only collects *.test.ts.
 */

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const inRepo = fileURLToPath(new URL('../inkwell/', import.meta.url));
const candidates = [
  process.env.INK_INKWELL,
  inRepo,
  process.env.HOME ? join(process.env.HOME, 'repos', 'inkwell') : '',
].filter((d) => d !== undefined && d !== '' && existsSync(join(d, 'refs', 'library.bib')));

/** Absolute path of the inkwell dir (first candidate holding refs/library.bib). */
export const INKWELL = candidates[0] ?? inRepo;
