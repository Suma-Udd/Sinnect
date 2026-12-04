// Linux helpers. Linux has no single "open a terminal" command and no single
// install layout, and an AppImage changes the environment of everything it
// starts. These keep Sinnect behaving like it does on Windows and Mac.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

type Env = Record<string, string | undefined>;

/** The first `name` on PATH that is a runnable file. */
export function onPath(name: string, env: Env = process.env): string | null {
  for (const dir of (env.PATH ?? '').split(path.delimiter)) {
    if (!dir) continue;
    const f = path.join(dir, name);
    try {
      fs.accessSync(f, fs.constants.X_OK);
      if (fs.statSync(f).isFile()) return f;
    } catch {
      /* not here */
    }
  }
  return null;
}

// How each terminal wants to be told "run this command". Most take the
// command as separate words after a flag; the rest are listed by hand.
const TERMINALS: Record<string, string[]> = {
  ptyxis: ['--new-window', '--'],
  kgx: ['--'],
  'gnome-terminal': ['--'],
  konsole: ['-e'],
  'xfce4-terminal': ['-x'],
  'mate-terminal': ['-x'],
  terminator: ['-x'],
  kitty: [],
  alacritty: ['-e'],
  wezterm: ['start', '--'],
  foot: [],
  ghostty: ['-e'],
  'x-terminal-emulator': ['-e'],
  xterm: ['-e'],
  urxvt: ['-e'],
  st: ['-e'],
};

/** Terminals to try, the one that fits the desktop first. */
export function terminalOrder(env: Env = process.env): string[] {
  const desk = (env.XDG_CURRENT_DESKTOP ?? '').toLowerCase();
  const first = desk.includes('kde')
    ? ['konsole']
    : desk.includes('xfce')
      ? ['xfce4-terminal']
      : desk.includes('mate')
        ? ['mate-terminal']
        : desk.includes('gnome') || desk.includes('unity') || desk.includes('cinnamon') || desk.includes('budgie') || desk.includes('pantheon')
            ? ['ptyxis', 'kgx', 'gnome-terminal']
            : [];
  // x-terminal-emulator is Debian's "the user's chosen terminal", so it beats
  // a guess, but the desktop's own terminal is a safer bet than both.
  const rest = ['x-terminal-emulator', 'ptyxis', 'gnome-terminal', 'kgx', 'konsole', 'xfce4-terminal', 'mate-terminal', 'kitty', 'alacritty', 'wezterm', 'ghostty', 'foot', 'terminator', 'xterm', 'urxvt', 'st'];
  return [...new Set([...first, ...rest])];
}

/**
 * The command line that opens a terminal window running `argv`, or null when
 * no known terminal is installed. $TERMINAL wins when it's set, since that's
 * the user saying which one they like.
 */
export function terminalCommand(argv: string[], env: Env = process.env): [string, string[]] | null {
  const pref = env.TERMINAL?.trim();
  if (pref && !/\s/.test(pref)) {
    const bin = pref.includes('/') ? pref : onPath(pref, env);
    const flags = TERMINALS[path.basename(pref)] ?? ['-e'];
    if (bin) return [bin, [...flags, ...argv]];
  }
  for (const name of terminalOrder(env)) {
    const bin = onPath(name, env);
    if (bin) return [bin, [...TERMINALS[name], ...argv]];
  }
  return null;
}

/** Quote one word for sh. */
export const shQuote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/**
 * Opens a terminal running `argv` in `cwd`. Returns an error message for the
 * user, or null when the window opened.
 */
export function openTerminal(argv: string[], cwd: string, env: Env = process.env): string | null {
  const cmd = terminalCommand(argv, env);
  if (!cmd) return `no terminal app found. Open one and run: ${argv.map(shQuote).join(' ')}`;
  const child = spawn(cmd[0], cmd[1], { cwd, detached: true, stdio: 'ignore', env: env as NodeJS.ProcessEnv });
  child.on('error', () => {});
  child.unref();
  return null;
}

/**
 * An AppImage runs from a temporary mount and points GTK, GIO, Python and
 * friends at its own copies of their files. Sessions run the user's git, npm
 * and python, and those break in odd ways with the AppImage's paths. So the
 * engine drops every path that points into the mount, and the AppImage-only
 * variables, before any session starts. Returns the names it changed.
 */
export function cleanAppImageEnv(env: Env = process.env): string[] {
  const dir = env.APPDIR;
  if (!dir || !env.APPIMAGE) return [];
  const changed: string[] = [];
  const inside = (p: string) => p === dir || p.startsWith(dir.endsWith('/') ? dir : dir + '/');
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined || k === 'APPDIR' || k === 'APPIMAGE') continue;
    if (!v.includes(dir)) continue;
    const kept = v.split(':').filter((p) => p && !inside(p));
    if (kept.length) env[k] = kept.join(':');
    else delete env[k];
    changed.push(k);
  }
  // Set by the AppImage runtime only, they mean nothing to a session.
  for (const k of ['APPDIR', 'APPIMAGE', 'ARGV0', 'OWD', 'APPIMAGE_SILENT_INSTALL']) {
    if (k in env) {
      delete env[k];
      changed.push(k);
    }
  }
  return changed;
}

/**
 * Apps opened from the app menu get the desktop's PATH, which often misses
 * ~/.local/bin, npm's global folder, nvm's node and the like. Add the usual
 * spots (only the ones that exist) after whatever is already there.
 */
export function linuxPathExtras(home = os.homedir()): string[] {
  const dirs = [
    path.join(home, '.local/bin'),
    path.join(home, 'bin'),
    path.join(home, '.npm-global/bin'),
    path.join(home, '.volta/bin'),
    path.join(home, '.bun/bin'),
    path.join(home, '.cargo/bin'),
    path.join(home, '.deno/bin'),
    '/usr/local/bin',
    '/usr/bin',
    '/bin',
    '/usr/local/sbin',
    '/usr/sbin',
    '/snap/bin',
    '/home/linuxbrew/.linuxbrew/bin',
  ];
  // nvm keeps each Node version in its own folder; take the newest.
  try {
    const nvm = path.join(home, '.nvm/versions/node');
    const newest = fs
      .readdirSync(nvm)
      .filter((v) => /^v\d+\.\d+\.\d+$/.test(v))
      .sort((a, b) => {
        const pa = a.slice(1).split('.').map(Number);
        const pb = b.slice(1).split('.').map(Number);
        return pb[0] - pa[0] || pb[1] - pa[1] || pb[2] - pa[2];
      })[0];
    if (newest) dirs.push(path.join(nvm, newest, 'bin'));
  } catch {
    /* no nvm */
  }
  return dirs.filter((d) => {
    try {
      return fs.statSync(d).isDirectory();
    } catch {
      return false;
    }
  });
}

/** PATH with `extra` folders added at the end, without duplicates. */
export function withExtraPath(current: string | undefined, extra: string[]): string {
  const have = (current || '').split(':').filter(Boolean);
  return [...have, ...extra.filter((p) => !have.includes(p))].join(':');
}
