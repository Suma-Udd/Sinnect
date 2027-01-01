// Gets the engine ready to ship inside the desktop app:
//  1. copies the bundled engine script into src-tauri/resources/engine
//  2. adds the Claude Code binary for the target platform (the SDK is bundled)
//  3. puts a Node binary in src-tauri/binaries for Tauri's sidecar
//
// Usage: node scripts/prepare-engine.mjs [--target x86_64-pc-windows-msvc]

import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'src-tauri', 'resources', 'engine');
const bins = path.join(root, 'src-tauri', 'binaries');

const argTarget = process.argv.indexOf('--target');
const target =
  (argTarget > -1 && process.argv[argTarget + 1]) ||
  process.env.TAURI_ENV_TARGET_TRIPLE ||
  /host: (\S+)/.exec(execSync('rustc -vV').toString())[1];

const os = target.includes('windows') ? 'win32' : target.includes('apple') ? 'darwin' : 'linux';
const cpu = target.startsWith('aarch64') ? 'arm64' : 'x64';
console.log(`[prepare-engine] target ${target} (${os}-${cpu})`);

// 1. engine script
const built = path.join(root, 'packages', 'engine', 'dist', 'engine.mjs');
if (!fs.existsSync(built)) execSync('npm run build -w packages/engine', { cwd: root, stdio: 'inherit' });
fs.mkdirSync(out, { recursive: true });
fs.copyFileSync(built, path.join(out, 'engine.mjs'));

// 2. The Claude Code binary for the target platform. The SDK itself is bundled
//    into engine.mjs, so this is the only package we ship (one big file instead
//    of thousands of small ones, which keeps the installer fast).
const sdkVersion = JSON.parse(fs.readFileSync(path.join(root, 'node_modules', '@anthropic-ai', 'claude-agent-sdk', 'package.json'), 'utf8')).version;
const binPkg = `@anthropic-ai/claude-agent-sdk-${os}-${cpu}`;
const nm = path.join(out, 'node_modules');
fs.rmSync(nm, { recursive: true, force: true });
for (const f of ['package.json', 'package-lock.json']) fs.rmSync(path.join(out, f), { force: true });
const dest0 = path.join(nm, ...binPkg.split('/'));
fs.mkdirSync(dest0, { recursive: true });
const tgz = execSync(`npm pack ${binPkg}@${sdkVersion} --silent --pack-destination "${nm}"`, { cwd: nm }).toString().trim().split('\n').pop();
// Relative paths on purpose: GNU tar on Windows reads "D:\\..." as a remote host.
execSync(`tar -xzf "${tgz}" -C "${binPkg}" --strip-components=1`, { cwd: nm, stdio: 'inherit' });
fs.rmSync(path.join(nm, tgz));
console.log(`[prepare-engine] ${binPkg}@${sdkVersion} -> ${path.relative(root, dest0)}`);

// 2b. node-pty, for the terminal panel: a native module, so it can't be bundled into engine.mjs.
//     Only the target's build is copied (its prebuild, or what npm compiled on Linux). Without one
//     the app still works, the terminal panel just says why it can't start.
const pty = path.join(root, 'node_modules', 'node-pty');
for (const part of ['package.json', 'LICENSE', 'lib', `prebuilds/${os}-${cpu}`, 'build/Release']) {
  if (part === 'build/Release' && os !== 'linux') continue;
  if (fs.existsSync(path.join(pty, part))) fs.cpSync(path.join(pty, part), path.join(nm, 'node-pty', part), { recursive: true });
}
// npm may skip node-pty's install script, which is what makes this helper executable.
const helper = path.join(nm, 'node-pty', 'prebuilds', `${os}-${cpu}`, 'spawn-helper');
if (fs.existsSync(helper)) fs.chmodSync(helper, 0o755);
console.log('[prepare-engine] node-pty copied');

// 3. Node binary named the way Tauri expects: binaries/node-<target>[.exe]
//    (binaries/sinnect-node-<target> on Linux)
fs.mkdirSync(bins, { recursive: true });
const ext = os === 'win32' ? '.exe' : '';
// On Linux it's sinnect-node, so the .deb/.rpm don't put a second "node" in /usr/bin.
const name = os === 'linux' ? 'sinnect-node' : 'node';
const dest = path.join(bins, `${name}-${target}${ext}`);
const nodeBin = process.env.SINNECT_NODE_BIN || process.execPath;
fs.copyFileSync(nodeBin, dest);
fs.chmodSync(dest, 0o755);
console.log(`[prepare-engine] node from ${nodeBin} -> ${path.relative(root, dest)}`);
