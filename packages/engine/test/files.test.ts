import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FileAccess } from '../src/files.js';
import { Engine } from '../src/engine.js';
import type { EngineMsg } from '../src/protocol.js';

function project() {
  const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sinnect-files-')));
  const root = path.join(top, 'shop');
  fs.mkdirSync(path.join(root, 'src', 'cart'), { recursive: true });
  fs.mkdirSync(path.join(root, '.git'));
  fs.writeFileSync(path.join(root, 'README.md'), '# Shop\n');
  fs.writeFileSync(path.join(root, 'src', 'cart', 'total.ts'), 'export const total = 1;\n');
  fs.writeFileSync(path.join(root, 'logo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 13]));
  fs.writeFileSync(path.join(top, 'outside.txt'), 'secret');
  return { top, root };
}

test('folders list folders first, hide .git, and stay inside the root', () => {
  const { root } = project();
  const f = new FileAccess();
  const r = f.list(root, '');
  assert.ok('entries' in r);
  assert.deepEqual(r.entries.map((e) => e.name), ['src', 'logo.png', 'README.md']);
  assert.ok('entries' in f.list(root, 'src/cart'));
  assert.ok('error' in f.list(root, '..'));
  assert.ok('error' in f.list(root, '../../'));
  assert.ok('error' in f.list('relative/path', ''));
});

test('reads text, refuses binaries and anything outside the root, symlinks included', () => {
  const { top, root } = project();
  const f = new FileAccess();
  const r = f.read(root, 'src/cart/total.ts');
  assert.ok('text' in r && r.text === 'export const total = 1;\n');
  const bin = f.read(root, 'logo.png');
  assert.ok('error' in bin && bin.binary);
  assert.ok('error' in f.read(root, '../outside.txt'));
  assert.ok('error' in f.read(root, '/etc/hosts'));
  fs.symlinkSync(path.join(top, 'outside.txt'), path.join(root, 'link.txt'));
  assert.ok('error' in f.read(root, 'link.txt'), 'a link pointing out of the folder is refused');
  assert.ok('error' in f.write(root, 'link.txt', 'x', 0));
  assert.equal(fs.readFileSync(path.join(top, 'outside.txt'), 'utf8'), 'secret');
});

test('Sinnect\'s data folder is off limits even inside the root', () => {
  const { root } = project();
  const data = path.join(root, '.sinnect');
  fs.mkdirSync(data);
  fs.writeFileSync(path.join(data, 'secrets.json'), '{"apiKey":"sk-x"}');
  const f = new FileAccess([data]);
  assert.ok('error' in f.read(root, '.sinnect/secrets.json'));
  assert.ok('error' in f.list(root, '.sinnect'));
  assert.ok('error' in f.write(root, '.sinnect/secrets.json', '{}', 0));
});

test('writes byte for byte, keeps the file mode, and never overwrites a newer file', () => {
  const { root } = project();
  const f = new FileAccess();
  const script = path.join(root, 'run.sh');
  fs.writeFileSync(script, '#!/bin/sh\necho hi\n', { mode: 0o755 });
  const r = f.read(root, 'run.sh');
  assert.ok('text' in r);
  const text = '#!/bin/sh\r\necho  hi \n\n';
  const w = f.write(root, 'run.sh', text, r.mtime);
  assert.ok(w.ok);
  assert.equal(fs.readFileSync(script, 'utf8'), text);
  if (process.platform !== 'win32') assert.equal(fs.statSync(script).mode & 0o777, 0o755);
  // Someone else saves meanwhile.
  fs.writeFileSync(script, 'theirs\n');
  fs.utimesSync(script, new Date(), new Date(Date.now() + 5000));
  const stale = f.write(root, 'run.sh', 'mine\n', w.ok ? w.mtime : 0);
  assert.ok(!stale.ok && stale.conflict?.text === 'theirs\n');
  assert.equal(fs.readFileSync(script, 'utf8'), 'theirs\n');
  assert.ok(!f.write(root, 'missing.ts', 'x', 0).ok, 'only existing files are saved');
});

test('Engine: files.list, files.read and files.write answer the UI', async () => {
  const { root } = project();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sinnect-data-'));
  const sent: EngineMsg[] = [];
  const engine = new Engine({ dataDir: dir, mock: true, broadcast: (m) => sent.push(m) });
  await engine.handle({ t: 'files.list', root, dir: 'src' });
  const listed = sent.findLast((m) => m.t === 'files.dir') as Extract<EngineMsg, { t: 'files.dir' }>;
  assert.deepEqual(listed.entries.map((e) => e.name), ['cart']);
  await engine.handle({ t: 'files.read', root, path: 'README.md' });
  const file = sent.findLast((m) => m.t === 'files.file') as Extract<EngineMsg, { t: 'files.file' }>;
  assert.equal(file.text, '# Shop\n');
  await engine.handle({ t: 'files.write', root, path: 'README.md', text: '# Shop\n\nNotes.\n', baseMtime: file.mtime });
  assert.equal((sent.findLast((m) => m.t === 'files.file') as Extract<EngineMsg, { t: 'files.file' }>).saved, true);
  assert.equal(fs.readFileSync(path.join(root, 'README.md'), 'utf8'), '# Shop\n\nNotes.\n');
  await engine.handle({ t: 'files.read', root: dir, path: 'settings.json' });
  assert.ok((sent.findLast((m) => m.t === 'files.file') as Extract<EngineMsg, { t: 'files.file' }>).error, 'the data folder is refused');
  await engine.shutdown();
});

test('a different spelling of the data folder is refused too (case-insensitive disks)', { skip: process.platform !== 'darwin' && process.platform !== 'win32' }, () => {
  const { root } = project();
  const data = path.join(root, '.sinnect');
  fs.mkdirSync(data);
  fs.writeFileSync(path.join(data, 'secrets.json'), '{"apiKey":"sk-x"}');
  const f = new FileAccess([data]);
  assert.ok('error' in f.read(root, '.SINNECT/Secrets.json'));
  assert.ok('error' in f.list(root, '.Sinnect'));
  assert.ok('error' in f.list(data.toUpperCase(), ''), 'nor as the root itself');
});

test('a save that fails is answered with the reason, not thrown', (t) => {
  const { root } = project();
  const sent: EngineMsg[] = [];
  const f = new FileAccess([], (m) => sent.push(m));
  const r = f.read(root, 'README.md');
  assert.ok('text' in r);
  const save = () => f.handle({ t: 'files.write', root, path: 'README.md', text: 'new', baseMtime: r.mtime });
  // Mocked, because root (CI containers) may write to read-only files.
  const write = t.mock.method(fs, 'writeFileSync', () => {
    throw Object.assign(new Error('denied'), { code: 'EACCES' });
  });
  save();
  write.mock.restore();
  fs.rmSync(path.join(root, 'README.md'));
  save();
  const errors = sent.map((m) => (m.t === 'files.file' && !m.saved ? m.error : null));
  assert.deepEqual(errors, ['This file is read-only.', 'This file is gone.']);
});
