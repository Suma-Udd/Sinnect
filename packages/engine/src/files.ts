// The files panel: browse, read and write text files in a session's working folder. Paths are relative to
// that folder (with "/"), and every one is checked to stay inside it, symlinks included. Sinnect's own data
// folder (settings, secrets.json) is never readable from here, even when a session works in a folder above it.

import fs from 'node:fs';
import path from 'node:path';
import { isInside } from './guard.js';
import type { ClientMsg, EngineMsg, FileEntry } from './protocol.js';

/** Bigger files open read-only elsewhere: the editor is for code and notes, not logs or dumps. */
export const MAX_FILE_BYTES = 2 * 1024 * 1024;
/** Enough for any real source folder; a folder with more is cut, with a note. */
const MAX_ENTRIES = 2000;
/** Noise nobody edits by hand. node_modules and the like stay visible, they are just never expanded for you. */
const HIDDEN = new Set(['.git', '.DS_Store', 'Thumbs.db']);

export class FileAccess {
  /** `blocked`: folders that must stay out of reach (Sinnect's data folder). */
  constructor(
    private blocked: string[] = [],
    private send: (msg: EngineMsg) => void = () => {},
  ) {}

  /** Answers the panel's messages. False = not one of them. */
  handle(msg: ClientMsg): boolean {
    if (msg.t === 'files.list') {
      const r = this.list(msg.root, msg.dir);
      this.send({ t: 'files.dir', root: msg.root, dir: msg.dir, entries: [], ...r });
    } else if (msg.t === 'files.read') {
      const r = this.read(msg.root, msg.path);
      this.send({ t: 'files.file', root: msg.root, path: msg.path, text: '', mtime: 0, ...r });
    } else if (msg.t === 'files.write') {
      const at = { t: 'files.file', root: msg.root, path: msg.path } as const;
      const r = this.write(msg.root, msg.path, msg.text, msg.baseMtime);
      if (r.ok) this.send({ ...at, text: msg.text, mtime: r.mtime, saved: true });
      else if (r.conflict) this.send({ ...at, ...r.conflict, conflict: true });
      else this.send({ ...at, text: msg.text, mtime: msg.baseMtime, error: r.error });
    } else return false;
    return true;
  }

  /** Resolve `rel` under `root`, or null when it would leave it or touch a blocked folder. */
  resolve(root: string, rel: string): string | null {
    if (!path.isAbsolute(root)) return null;
    let base: string;
    try {
      base = fs.realpathSync(root);
      if (!fs.statSync(base).isDirectory()) return null;
    } catch {
      return null;
    }
    const full = path.resolve(base, rel.replace(/^[/\\]+/, ''));
    if (!inside(base, full)) return null;
    // Follow symlinks for files that exist: a link inside the folder may point anywhere.
    let real = full;
    try {
      real = fs.realpathSync(full);
    } catch {
      // Doesn't exist (yet): check its folder instead.
      try {
        real = path.join(fs.realpathSync(path.dirname(full)), path.basename(full));
      } catch {
        return null;
      }
    }
    if (!inside(base, real)) return null;
    for (const b of this.blocked) {
      let rb = b;
      try {
        rb = fs.realpathSync(b);
      } catch {
        /* not there */
      }
      // isInside ignores case where the disk does, so ".SINNECT/secrets.json" is refused as well.
      if (isInside(rb, real)) return null;
    }
    return real;
  }

  list(root: string, dir: string): { entries: FileEntry[]; truncated: boolean } | { error: string } {
    const full = this.resolve(root, dir);
    if (!full) return { error: 'This folder is outside the session folder.' };
    let names: fs.Dirent[];
    try {
      names = fs.readdirSync(full, { withFileTypes: true });
    } catch (e) {
      return { error: `Can't read this folder: ${(e as NodeJS.ErrnoException).code ?? e}` };
    }
    const entries: FileEntry[] = [];
    for (const d of names) {
      if (HIDDEN.has(d.name)) continue;
      let isDir = d.isDirectory();
      let size = 0;
      if (d.isSymbolicLink() || d.isFile()) {
        try {
          const st = fs.statSync(path.join(full, d.name));
          isDir = st.isDirectory();
          size = st.size;
        } catch {
          continue; // a dangling link
        }
      } else if (!isDir) continue; // sockets, devices
      entries.push({ name: d.name, dir: isDir, size });
    }
    entries.sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }) : a.dir ? -1 : 1));
    return { entries: entries.slice(0, MAX_ENTRIES), truncated: entries.length > MAX_ENTRIES };
  }

  read(root: string, rel: string): { text: string; mtime: number } | { error: string; binary?: boolean } {
    const full = this.resolve(root, rel);
    if (!full) return { error: 'This file is outside the session folder.' };
    let st: fs.Stats;
    try {
      st = fs.statSync(full);
    } catch {
      return { error: 'This file is gone.' };
    }
    if (!st.isFile()) return { error: 'Not a file.' };
    if (st.size > MAX_FILE_BYTES) return { error: `Too big to open here (${Math.round(st.size / 1024)} KB).` };
    let buf: Buffer;
    try {
      buf = fs.readFileSync(full);
    } catch (e) {
      return { error: `Can't read this file: ${(e as NodeJS.ErrnoException).code ?? e}.` };
    }
    // A NUL byte early on: an image, an archive, a build output. Not something to edit as text.
    if (buf.subarray(0, 8000).includes(0)) return { error: 'This is a binary file.', binary: true };
    return { text: buf.toString('utf8'), mtime: st.mtimeMs };
  }

  /** Save over an existing file, byte for byte. Refused when it changed since the editor opened it. */
  write(root: string, rel: string, text: string, baseMtime: number): { ok: true; mtime: number } | { ok: false; conflict?: { text: string; mtime: number }; error?: string } {
    const full = this.resolve(root, rel);
    if (!full) return { ok: false, error: 'This file is outside the session folder.' };
    if (Buffer.byteLength(text) > MAX_FILE_BYTES) return { ok: false, error: 'Too big to save here.' };
    const now = this.read(root, rel);
    if ('error' in now) return { ok: false, error: now.error };
    if (Math.abs(now.mtime - baseMtime) > 1) return { ok: false, conflict: now };
    // Write in place, so the file keeps its mode and owner (a script stays executable).
    try {
      fs.writeFileSync(full, text);
      return { ok: true, mtime: fs.statSync(full).mtimeMs };
    } catch (e) {
      // Answered like any other refusal, or the panel would wait for a reply that never comes.
      const code = (e as NodeJS.ErrnoException).code;
      const denied = code === 'EACCES' || code === 'EPERM' || code === 'EROFS';
      return { ok: false, error: denied ? 'This file is read-only.' : `Can't write this file: ${code ?? e}.` };
    }
  }
}

function inside(base: string, p: string) {
  const rel = path.relative(base, p);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}
