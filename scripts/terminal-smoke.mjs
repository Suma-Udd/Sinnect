// CI check: does the terminal (and the files panel's engine side) work in an INSTALLED copy of Sinnect?
// Starts the installed engine with the Node that ships next to it, opens the default shell in a folder,
// types a command and reads the answer.
//   node scripts/terminal-smoke.mjs <bundled node> <engine.mjs>
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [node, engine] = process.argv.slice(2);
const port = 4399;
const token = 'smoke-secret';
const top = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sinnect-term-')));
const root = path.join(top, 'my shop');
fs.mkdirSync(root);
fs.writeFileSync(path.join(root, 'note.txt'), 'one\r\n');

const child = spawn(node, [engine], {
  stdio: ['pipe', 'inherit', 'inherit'],
  env: { ...process.env, SINNECT_PORT: String(port), SINNECT_TOKEN: token, SINNECT_DATA: path.join(top, 'data'), SINNECT_MOCK: '1', SINNECT_PARENT_STDIN: '1' },
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let out = '';
const msgs = [];

async function until(what, check, ms = 40_000) {
  const end = Date.now() + ms;
  for (;;) {
    const r = check();
    if (r) return console.log(`ok: ${what}`);
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await wait(100);
  }
}

async function connect() {
  for (let i = 0; i < 60; i++) {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    const up = await new Promise((r) => ((ws.onopen = () => r(true)), (ws.onerror = () => r(false))));
    if (up) return ws;
    await wait(500);
  }
  throw new Error('the engine did not start');
}

let code = 0;
try {
  const ws = await connect();
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.t === 'term.data') out += m.data;
    else msgs.push(m);
  };
  const send = (m) => ws.send(JSON.stringify(m));
  const got = (t, f = () => true) => msgs.find((m) => m.t === t && f(m));
  send({ t: 'hello', token });
  await until('connected', () => got('ready'));

  send({ t: 'term.list' });
  await until('terminals answer', () => got('term.list'));
  if (got('term.list').unavailable) throw new Error(got('term.list').unavailable);

  send({ t: 'term.open', id: 't1', cwd: root, cols: 120, rows: 30, title: 'Smoke' });
  await until('shell opened', () => got('term.opened') || got('toast'));
  if (got('toast')) throw new Error(got('toast').text);
  await until('shell prints a prompt', () => out.length > 0);
  await wait(3000);
  // The sum is worked out by the shell, so the typed line echoing back can't pass for its answer.
  const win = process.platform === 'win32';
  send({ t: 'term.input', id: 't1', data: win ? 'echo "sum=$(40+2) tok=[$env:SINNECT_TOKEN]"\r' : 'echo "sum=$((40+2)) tok=[$SINNECT_TOKEN]"\r' });
  await until('shell runs a command, without the engine token', () => out.includes('sum=42 tok=[]'));
  send({ t: 'term.input', id: 't1', data: win ? 'Set-Content made.txt hello\r' : 'echo hello > made.txt\r' });
  await until("it runs in the session's folder", () => fs.existsSync(path.join(root, 'made.txt')));
  send({ t: 'term.resize', id: 't1', cols: 90, rows: 20 });
  send({ t: 'term.input', id: 't1', data: 'exit\r' });
  await until('shell exits', () => got('term.exit'));

  send({ t: 'files.read', root, path: 'note.txt' });
  await until('a file opens', () => got('files.file'));
  send({ t: 'files.write', root, path: 'note.txt', text: 'two\r\n', baseMtime: got('files.file').mtime });
  await until('and saves', () => got('files.file', (m) => m.saved));
  if (fs.readFileSync(path.join(root, 'note.txt'), 'utf8') !== 'two\r\n') throw new Error('the saved text is wrong');

  // Closing the app with a shell still open must not leave the engine behind (the updater replaces its files).
  send({ t: 'term.open', id: 't2', cwd: root, cols: 80, rows: 24 });
  await until('second shell opened', () => got('term.opened', (m) => m.terminal.id === 't2'));
  child.stdin.end();
  await until('the engine stops with a shell open', () => child.exitCode !== null, 15_000);
} catch (err) {
  code = 1;
  console.error(`FAILED: ${err.message}\n--- shell output ---\n${out}`);
}
child.kill();
process.exit(code);
