// Entry point. Starts a local WebSocket server the UI connects to.
//   SINNECT_PORT   port to listen on (default 4317)
//   SINNECT_TOKEN  shared secret the UI must send first (default "dev")
//   SINNECT_DATA   folder for settings and workspaces
//   SINNECT_MOCK=1 demo mode, fake sessions that cost nothing
//   SINNECT_UI     folder with a built UI to serve over http (optional)

import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WebSocketServer, WebSocket } from 'ws';
import { Engine } from './engine.js';
import type { ClientMsg, EngineMsg } from './protocol.js';
import { allowedOrigin, isInside, sameToken } from './guard.js';
import { cleanAppImageEnv, linuxPathExtras, withExtraPath } from './linux.js';

const port = Number(process.env.SINNECT_PORT || 4317);
const token = process.env.SINNECT_TOKEN || 'dev';
// Sessions run shell commands with a copy of this process's environment. The
// token is the key to the engine, so it must not ride along.
delete process.env.SINNECT_TOKEN;
const mock = process.env.SINNECT_MOCK === '1';
const dataDir =
  process.env.SINNECT_DATA ||
  (process.platform === 'win32'
    ? path.join(process.env.APPDATA || os.homedir(), 'Sinnect')
    : path.join(os.homedir(), '.sinnect'));
const uiDir = process.env.SINNECT_UI;

// Apps opened from Finder or the Dock on a Mac get a bare PATH, so sessions
// couldn't find git, Homebrew tools or nvm's node. Add the usual spots.
if (process.platform === 'darwin') {
  const extra = ['/opt/homebrew/bin', '/opt/homebrew/sbin', '/usr/local/bin', path.join(os.homedir(), '.local/bin'), '/usr/bin', '/bin', '/usr/sbin', '/sbin'];
  const have = (process.env.PATH || '').split(':').filter(Boolean);
  process.env.PATH = [...have, ...extra.filter((p) => !have.includes(p))].join(':');
}

// Linux: drop the AppImage's own library paths so sessions get the user's real
// environment, and add the usual tool folders the app menu leaves out of PATH.
if (process.platform === 'linux') {
  const cleaned = cleanAppImageEnv();
  if (cleaned.length) console.log(`[sinnect] AppImage: cleaned ${cleaned.join(', ')}`);
  process.env.PATH = withExtraPath(process.env.PATH, linuxPathExtras());
}

const clients = new Set<WebSocket>();
const engine = new Engine({
  dataDir,
  mock,
  broadcast(msg: EngineMsg) {
    const raw = JSON.stringify(msg);
    for (const c of clients) if (c.readyState === WebSocket.OPEN) c.send(raw);
  },
});

const MIME: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
};

const server = http.createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, mock }));
    return;
  }
  if (!uiDir) {
    res.writeHead(404).end();
    return;
  }
  let file: string;
  try {
    // A broken address (like a lone "%") must not crash the engine.
    file = path.join(uiDir, decodeURIComponent(new URL(req.url || '/', 'http://x').pathname));
  } catch {
    res.writeHead(400).end();
    return;
  }
  if (file.includes('\0') || !isInside(uiDir, file)) {
    res.writeHead(403).end();
    return;
  }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(uiDir, 'index.html');
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'x-content-type-options': 'nosniff' });
  fs.createReadStream(file)
    .on('error', () => res.destroy())
    .pipe(res);
});

const wss = new WebSocketServer({
  server,
  path: '/ws',
  maxPayload: 8 * 1024 * 1024,
  // Only the app's own window and local pages may connect, never a website.
  verifyClient: (info: { origin?: string }) => allowedOrigin(info.origin),
});

wss.on('connection', (ws) => {
  let authed = false;
  const timer = setTimeout(() => !authed && ws.close(4001, 'no hello'), 5000);
  ws.on('message', async (raw) => {
    let msg: ClientMsg;
    try {
      msg = JSON.parse(String(raw));
    } catch {
      return;
    }
    if (!authed) {
      if (msg?.t === 'hello' && sameToken(msg.token, token)) {
        authed = true;
        clearTimeout(timer);
        clients.add(ws);
        ws.send(JSON.stringify({ t: 'ready', snapshot: engine.snapshot() } satisfies EngineMsg));
      } else ws.close(4003, 'bad token');
      return;
    }
    try {
      await engine.handle(msg);
    } catch (err) {
      ws.send(JSON.stringify({ t: 'toast', level: 'error', text: String(err instanceof Error ? err.message : err) } satisfies EngineMsg));
    }
  });
  ws.on('close', () => clients.delete(ws));
});

server.listen(port, '127.0.0.1', () => {
  console.log(`[sinnect] engine listening on 127.0.0.1:${port}${mock ? ' (demo mode)' : ''}, data in ${dataDir}`);
});

async function exit() {
  await engine.shutdown().catch(() => {});
  process.exit(0);
}
process.on('SIGINT', exit);
process.on('SIGTERM', exit);
// When the desktop shell dies, stdin closes: shut down with it.
if (process.env.SINNECT_PARENT_STDIN === '1') process.stdin.on('end', exit).resume();
