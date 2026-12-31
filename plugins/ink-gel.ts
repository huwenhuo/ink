/**
 * Gel quantification server side: runs scripts/quantify.py over an image and
 * round-trips the regions JSON, so the browser overlay (modules/gel) can
 * confirm/adjust lanes and band windows. The truth file <stem>.regions.json
 * lives next to the image; this module is the only thing that touches it.
 */

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pythonBin } from './ink-compile';

export interface GelBody {
  /** run detection: {lanes, labels, exclude, crop} (strings as CLI flags) */
  detect?: { lanes?: number; labels?: string; exclude?: string; crop?: string };
  /** save these regions (from the overlay) and measure them */
  regions?: unknown;
  // neither: rerun the existing regions file
}

function run(cmd: string, args: string[], timeoutMs: number): Promise<{ code: number | null; out: string; err: string }> {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    const timer = setTimeout(() => p.kill('SIGKILL'), timeoutMs);
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('error', (e) => {
      clearTimeout(timer);
      resolve({ code: -1, out, err: `${String(e)} (is ${cmd} installed? set INK_PY)` });
    });
    p.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, out, err });
    });
  });
}

export async function gelQuant(
  image: string,
  body: GelBody,
): Promise<{ ok: boolean; result?: unknown; error?: string }> {
  const rf = `${image.replace(/\.[^.]+$/, '')}.regions.json`;
  const args = [join(process.cwd(), 'scripts', 'quantify.py'), image, '--json'];
  if (body.detect) {
    const d = body.detect;
    if (d.crop) args.push('--crop', d.crop);
    args.push('--lanes', String(d.lanes ?? 4));
    if (d.labels) args.push('--labels', d.labels);
    if (d.exclude) args.push('--exclude', d.exclude);
  } else if (body.regions) {
    await writeFile(rf, JSON.stringify(body.regions, null, 2) + '\n');
    args.push('--regions', rf);
  } else if (existsSync(rf)) {
    args.push('--regions', rf);
  } else {
    return { ok: false, error: 'no regions file yet — run Detect first' };
  }
  const { code, out, err } = await run(pythonBin(), args, 60_000);
  let parsed: { ok?: boolean; error?: string } | null = null;
  try {
    parsed = JSON.parse(out);
  } catch {
    /* fall through to the error paths below */
  }
  if (parsed && parsed.ok === false) return { ok: false, error: String(parsed.error ?? 'quantify failed') };
  if (code !== 0 || !parsed) {
    return { ok: false, error: (parsed?.error ? String(parsed.error) : err || `quantify.py exited ${code}`).slice(0, 4000) };
  }
  return { ok: true, result: parsed, error: err.trim().slice(0, 500) || undefined };
}
