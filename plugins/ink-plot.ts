/**
 * Data→plot server side: runs scripts/plot.py over a csv/tsv and round-trips
 * the plot spec JSON, so the browser table editor (modules/table) can map
 * columns and pick chart types. The truth files live beside the data:
 * <stem>.plot.json (spec) and <stem>.plot.png/.pdf/.svg (render).
 *
 * Renders are serialized per csv (in-memory queue, no lock files that could
 * go stale): two tabs, an autosave storm, or a watcher re-render can never
 * run two plot.py processes against the same output files.
 */

import { spawn } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pythonBin } from './ink-compile';

export interface PlotBody {
  /** save this spec and render it; omit to render the existing spec (or a guess) */
  spec?: unknown;
}
interface PlotResult {
  ok: boolean;
  result?: unknown;
  error?: string;
}

const chains = new Map<string, Promise<PlotResult>>();

export function plotRender(csv: string, body: PlotBody): Promise<PlotResult> {
  const prev = chains.get(csv);
  const job = (async () => {
    if (prev) await prev.catch(() => undefined); // a failed render must not jam the queue
    return renderOnce(csv, body);
  })();
  chains.set(csv, job);
  void job.finally(() => {
    if (chains.get(csv) === job) chains.delete(csv);
  });
  return job;
}

async function renderOnce(csv: string, body: PlotBody): Promise<PlotResult> {
  const sf = `${csv.replace(/\.[^.]+$/, '')}.plot.json`;
  const args = [join(process.cwd(), 'scripts', 'plot.py'), csv, '--json'];
  if (body.spec) {
    await writeFile(sf, JSON.stringify(body.spec, null, 2) + '\n');
    args.push('--spec', sf);
  }
  const { code, out, err } = await run(pythonBin(), args, 60_000);
  let parsed: { ok?: boolean; error?: string } | null = null;
  try {
    parsed = JSON.parse(out);
  } catch {
    /* fall through to the error paths below */
  }
  if (parsed && parsed.ok === false) return { ok: false, error: String(parsed.error ?? 'plot failed') };
  if (code !== 0 || !parsed) {
    return { ok: false, error: (parsed?.error ? String(parsed.error) : err || `plot.py exited ${code}`).slice(0, 4000) };
  }
  return { ok: true, result: parsed, error: err.trim().slice(0, 500) || undefined };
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
