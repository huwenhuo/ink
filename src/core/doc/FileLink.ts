/**
 * A FileLink connects the open document to a file the editor can re-read
 * (live reload when R/matplotlib re-exports) and optionally write back
 * (Ctrl+S). Two backends: the dev/preview server API (cluster files) and
 * the File System Access API (local Chrome/Edge).
 */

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
    const r = await fetch(`/ink-api/stat?path=${encodeURIComponent(this.path)}`);
    if (!r.ok) return null;
    return (await r.json()) as FileStat;
  }

  async read(): Promise<string> {
    const r = await fetch(`/ink-api/file?path=${encodeURIComponent(this.path)}`);
    if (!r.ok) throw new Error(`read failed (HTTP ${r.status})`);
    return r.text();
  }

  async write(text: string): Promise<void> {
    const r = await fetch(`/ink-api/file?path=${encodeURIComponent(this.path)}`, {
      method: 'POST',
      body: text,
    });
    if (!r.ok) throw new Error(`save failed (HTTP ${r.status})`);
  }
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
