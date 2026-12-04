import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cleanAppImageEnv, linuxPathExtras, terminalCommand, terminalOrder, withExtraPath } from '../src/linux.js';

// A folder of fake programs, so the terminal finder can be tested anywhere.
function fakeBin(names: string[]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sinnect-bin-'));
  for (const n of names) {
    fs.writeFileSync(path.join(dir, n), '#!/bin/sh\n');
    fs.chmodSync(path.join(dir, n), 0o755);
  }
  return dir;
}

test('picks the desktop’s own terminal first', { skip: process.platform === 'win32' }, () => {
  const dir = fakeBin(['xterm', 'konsole', 'gnome-terminal']);
  assert.deepEqual(terminalCommand(['claude'], { PATH: dir, XDG_CURRENT_DESKTOP: 'KDE' }), [path.join(dir, 'konsole'), ['-e', 'claude']]);
  assert.deepEqual(terminalCommand(['claude'], { PATH: dir, XDG_CURRENT_DESKTOP: 'ubuntu:GNOME' }), [path.join(dir, 'gnome-terminal'), ['--', 'claude']]);
  // Unknown desktop: falls back down the list.
  assert.deepEqual(terminalCommand(['a', 'b c'], { PATH: dir }), [path.join(dir, 'gnome-terminal'), ['--', 'a', 'b c']]);
});

test('$TERMINAL wins, and Fedora/Arch without x-terminal-emulator still get a terminal', { skip: process.platform === 'win32' }, () => {
  const dir = fakeBin(['kitty', 'xterm', 'ptyxis']);
  assert.deepEqual(terminalCommand(['x'], { PATH: dir, TERMINAL: 'kitty' }), [path.join(dir, 'kitty'), ['x']]);
  assert.deepEqual(terminalCommand(['x'], { PATH: dir, XDG_CURRENT_DESKTOP: 'GNOME' }), [path.join(dir, 'ptyxis'), ['--new-window', '--', 'x']]);
  // A $TERMINAL that isn't installed is ignored.
  assert.deepEqual(terminalCommand(['x'], { PATH: dir, TERMINAL: 'nope' })?.[0], path.join(dir, 'ptyxis'));
});

test('no terminal at all gives null, not a crash', () => {
  const empty = fakeBin([]);
  assert.equal(terminalCommand(['x'], { PATH: empty }), null);
  assert.ok(terminalOrder({}).includes('xterm'));
});

test('AppImage paths are removed from the environment sessions get', () => {
  const env: Record<string, string | undefined> = {
    APPDIR: '/tmp/.mount_SinnecXYZ',
    APPIMAGE: '/home/me/Sinnect.AppImage',
    OWD: '/home/me',
    ARGV0: 'Sinnect.AppImage',
    PATH: '/tmp/.mount_SinnecXYZ/usr/bin:/usr/local/bin:/usr/bin',
    LD_LIBRARY_PATH: '/tmp/.mount_SinnecXYZ/usr/lib',
    XDG_DATA_DIRS: '/tmp/.mount_SinnecXYZ/usr/share:/usr/share',
    GDK_PIXBUF_MODULE_FILE: '/tmp/.mount_SinnecXYZ/usr/lib/loaders.cache',
    HOME: '/home/me',
    // A folder that merely starts with the same letters is not inside it.
    OTHER: '/tmp/.mount_SinnecXYZ2/keep',
  };
  const changed = cleanAppImageEnv(env);
  assert.equal(env.PATH, '/usr/local/bin:/usr/bin');
  assert.equal(env.XDG_DATA_DIRS, '/usr/share');
  assert.equal(env.LD_LIBRARY_PATH, undefined);
  assert.equal(env.GDK_PIXBUF_MODULE_FILE, undefined);
  assert.equal(env.APPDIR, undefined);
  assert.equal(env.APPIMAGE, undefined);
  assert.equal(env.OWD, undefined);
  assert.equal(env.HOME, '/home/me');
  assert.equal(env.OTHER, '/tmp/.mount_SinnecXYZ2/keep');
  assert.ok(changed.includes('LD_LIBRARY_PATH'));
});

test('outside an AppImage nothing is touched', () => {
  const env = { PATH: '/usr/bin', LD_LIBRARY_PATH: '/opt/lib' };
  assert.deepEqual(cleanAppImageEnv(env), []);
  assert.deepEqual(env, { PATH: '/usr/bin', LD_LIBRARY_PATH: '/opt/lib' });
});

test('PATH extras: only real folders, newest nvm node, no duplicates', { skip: process.platform === 'win32' }, () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sinnect-home-'));
  for (const d of ['.local/bin', '.nvm/versions/node/v20.11.1/bin', '.nvm/versions/node/v22.2.0/bin', '.nvm/versions/node/v9.0.0/bin']) fs.mkdirSync(path.join(home, d), { recursive: true });
  const extra = linuxPathExtras(home);
  assert.ok(extra.includes(path.join(home, '.local/bin')));
  assert.ok(extra.includes(path.join(home, '.nvm/versions/node/v22.2.0/bin')));
  assert.ok(!extra.includes(path.join(home, '.volta/bin')));
  assert.equal(withExtraPath('/usr/bin:/a', ['/a', '/b']), '/usr/bin:/a:/b');
});
