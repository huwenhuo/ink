/**
 * A FileLink connects the open document to a file the editor can re-read
 * (live reload when R/matplotlib re-exports) and optionally write back
 * (Ctrl+S). Two backends: the dev/preview server API (cluster files) and
 * the File System Access API (local Chrome/Edge).
 */

/**
 * /ink-api URL, resolved against the deploy mount (Jupyter/OOD subpath
 * proxies). Learned at RUNTIME from our own <script> tag — the preview
 * server rewrites that src to the request's mount prefix, so the API base
 * is right no matter which base dist was built with (BASE_URL is baked at
 * build time and lies under proxies after a plain `npm run build`).
 */
export function apiUrl(route: string): string {
  const src = document.querySelector<HTMLScriptElement>('script[src*="/assets/"]')?.src;
  let base = import.meta.env.BASE_URL.replace(/\/+$/, '');
  if (src) {
    try {
      base = new URL(src, location.href).pathname.replace(/\/assets\/[^/]*$/, '');
    } catch {
      /* keep build-time base */
    }
  }
  return `${base}/ink-api/${route}`;
}

/** Font families provided by files dropped into public/fonts/. */
export async function apiFontFamilies(): Promise<string[]> {
  try {
    const r = await fetch(apiUrl('fonts'));
    if (!r.ok) return [];
    return (await r.json()) as string[];
  } catch {
    return [];
  }
}

export interface FileStat {
  mtimeMs: number;
  size: number;
}

export interface FileLink {
  readonly kind: 'server' | 'handle';
  readonly label: string;
  stat(): Promise<FileStat | null>;
  read(): Promise<string>;
  write(text: string): Promise<void>;
}

export class ServerFileLink implements FileLink {
  readonly kind = 'server' as const;

  constructor(readonly path: string) {}

  get label(): string {
    return this.path;
  }

  async stat(): Promise<FileStat | null> {
    const r = await fetch(`${apiUrl('stat')}?path=${encodeURIComponent(this.path)}`);
    if (!r.ok) return null;
    return (await r.json()) as FileStat;
  }

  async read(): Promise<string> {
    const r = await fetch(`${apiUrl('file')}?path=${encodeURIComponent(this.path)}`);
    if (!r.ok) throw new Error(`read failed (HTTP ${r.status})`);
    return r.text();
  }

  async write(text: string): Promise<void> {
    const r = await fetch(`${apiUrl('file')}?path=${encodeURIComponent(this.path)}`, {
      method: 'POST',
      body: text,
    });
    if (!r.ok) throw new Error(`save failed (HTTP ${r.status})`);
  }
}

export interface DirListing {
  path: string;
  dirs: string[];
  files: { name: string; size: number; mtimeMs: number }[];
}

/** Server-side directory listing for the Open-from-server browser. */
export async function listDir(path: string): Promise<DirListing> {
  const r = await fetch(`${apiUrl('ls')}?path=${encodeURIComponent(path)}`);
  if (!r.ok) throw new Error((await r.text()).slice(0, 200));
  return (await r.json()) as DirListing;
}

export async function apiRoots(): Promise<string[]> {
  const r = await fetch(apiUrl('roots'));
  if (!r.ok) throw new Error(`roots failed (HTTP ${r.status})`);
  return (await r.json()) as string[];
}

/** The server's inkwell dir (data folder: refs/library.bib, doc/, figure/). */
export async function apiInkwell(): Promise<string> {
  const r = await fetch(apiUrl('inkwell'));
  if (!r.ok) throw new Error(`inkwell failed (HTTP ${r.status})`);
  return (await r.json()) as string;
}

/** Tell the server which .bib is "current" (the active doc's bibliography,
 *  an opened .bib tab, the refs manager's library) — the browser clipper
 *  appends there instead of the default library.bib. Fire and forget. */
export function apiActiveBib(path: string): void {
  fetch(apiUrl('refs/active-bib'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ path }),
  }).catch(() => {});
}

/** True when the server can stat the path (exists and inside the roots). */
export async function apiExists(path: string): Promise<boolean> {
  const r = await fetch(`${apiUrl('stat')}?path=${encodeURIComponent(path)}`);
  return r.ok;
}

/** Write a server-side file (the API allows .svg/.md/.bib/.style). */
export async function apiWriteFile(path: string, text: string): Promise<void> {
  const r = await fetch(`${apiUrl('file')}?path=${encodeURIComponent(path)}`, { method: 'POST', body: text });
  if (!r.ok) throw new Error((await r.text()).slice(0, 200));
}

/** Create a server-side folder (recursive; an existing one is fine). */
export async function apiMkdir(path: string): Promise<void> {
  const r = await fetch(`${apiUrl('mkdir')}?path=${encodeURIComponent(path)}`, { method: 'POST' });
  if (!r.ok) throw new Error((await r.text()).slice(0, 200));
}

/** Delete a server-side file or folder (folders recursively). Permanent. */
export async function apiRemove(path: string): Promise<void> {
  const r = await fetch(`${apiUrl('rm')}?path=${encodeURIComponent(path)}`, { method: 'POST' });
  if (!r.ok) throw new Error((await r.text()).slice(0, 200));
}

/** Move/rename a server-side file or folder (`to` = full destination path). */
export async function apiMove(path: string, to: string): Promise<void> {
  const r = await fetch(
    `${apiUrl('mv')}?path=${encodeURIComponent(path)}&to=${encodeURIComponent(to)}`,
    { method: 'POST' },
  );
  if (!r.ok) throw new Error((await r.text()).slice(0, 200));
}

/**
 * Relative path from a directory to a file, for frontmatter references
 * (`bibliography: ../../refs/library.bib`). Pure; both sides absolute.
 */
export function relpath(fromDir: string, toFile: string): string {
  const a = fromDir.split('/').filter(Boolean);
  const b = toFile.split('/').filter(Boolean);
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  const up: string[] = [];
  for (let k = i; k < a.length; k++) up.push('..');
  return [...up, ...b.slice(i)].join('/');
}

/** Minimal typing for the parts of the File System Access API we use. */
interface FsaWritable {
  write(data: string | Blob): Promise<void>;
  close(): Promise<void>;
}

interface FsaFileHandle {
  name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<FsaWritable>;
}

type OpenFilePicker = () => Promise<{ handle: FsaFileHandle }[]>;

export class FsaFileLink implements FileLink {
  readonly kind = 'handle' as const;

  constructor(readonly handle: FsaFileHandle) {}

  get label(): string {
    return this.handle.name;
  }

  static get picker(): OpenFilePicker | null {
    return (window as unknown as { showOpenFilePicker?: OpenFilePicker }).showOpenFilePicker ?? null;
  }

  async stat(): Promise<FileStat | null> {
    const file = await this.handle.getFile();
    return { mtimeMs: file.lastModified, size: file.size };
  }

  async read(): Promise<string> {
    const file = await this.handle.getFile();
    return file.text();
  }

  async write(text: string): Promise<void> {
    const writable = await this.handle.createWritable();
    await writable.write(text);
    await writable.close();
  }
}

/** Polls a link's stat; fires when mtime/size change (external re-export). */
export class FileWatcher {
  private timer: ReturnType<typeof setInterval> | null = null;
  private last: FileStat | null = null;

  constructor(
    private link: FileLink,
    private onChange: () => void,
    private onError: (message: string) => void,
    private intervalMs = 2000,
  ) {}

  start(): void {
    this.stop();
    void this.check(true);
    this.timer = setInterval(() => void this.check(false), this.intervalMs);
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }

  /** Call after we saved/loaded ourselves so our own write is not "external". */
  async syncBaseline(): Promise<void> {
    this.last = await this.link.stat().catch(() => null);
  }

  private async check(initial: boolean): Promise<void> {
    let stat: FileStat | null;
    try {
      stat = await this.link.stat();
    } catch {
      return; // transient error; next tick retries
    }
    if (stat === null) {
      if (initial) this.onError('file watch unavailable on this host');
      return;
    }
    if (initial || this.last === null) {
      this.last = stat;
      return;
    }
    if (stat.mtimeMs !== this.last.mtimeMs || stat.size !== this.last.size) {
      this.last = stat;
      this.onChange();
    }
  }
}
