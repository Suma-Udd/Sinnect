#!/usr/bin/env bash
# Installs Sinnect on a Linux runner the way a person would and opens it on a
# virtual screen, once from the .deb and once as an AppImage. Checks the window
# and the engine come up, the bundled Node and Claude Code run, the .deb didn't
# put a second "node" on the system, and the AppImage's own library paths
# don't reach the sessions. Screenshots go to the output folder.
# Usage: scripts/linux-smoke.sh Sinnect-linux-amd64.deb Sinnect-linux-x86_64.AppImage smoke
set -uo pipefail
deb="$(realpath "$1")"; appimage="$(realpath "$2")"; out="${3:-smoke-linux}"
mkdir -p "$out"; out="$(realpath "$out")"
fail=0
err() { echo "::error::$*"; fail=1; }
n=0
shot() { import -window root "$out/$(printf %04d $n).png" 2>/dev/null; n=$((n+1)); }

echo "== virtual screen"
export DISPLAY=:99
Xvfb :99 -screen 0 1600x1000x24 >/dev/null 2>&1 &
sleep 1
eval "$(dbus-launch --sh-syntax)"
dunst >/dev/null 2>&1 &
openbox >/dev/null 2>&1 &
sleep 1

# Opens Sinnect with a fresh home folder and waits for the engine.
# $1 = label, rest = command. Leaves the app running.
launch() {
  local label="$1"; shift
  export HOME="$(mktemp -d)"
  local log="$HOME/.local/share/dev.sinnect.app/engine.log"
  rm -f /tmp/sinnect-start.log
  echo "== opening Sinnect ($label)"
  # Own process group, so stop() can close the app and everything it started.
  setsid "$@" >"$out/$label-stdout.log" 2>&1 &
  APP_PID=$!
  local ok=0
  for i in $(seq 1 60); do
    shot
    if grep -q "engine listening" "$log" 2>/dev/null; then ok=1; break; fi
    sleep 1
  done
  for i in 1 2 3 4 5 6; do shot; sleep 1; done
  echo "-- start trace"; sed 's/^/  /' /tmp/sinnect-start.log 2>/dev/null
  echo "-- engine.log"; head -20 "$log" 2>/dev/null | sed 's/^/  /'
  cp "$log" "$out/$label-engine.log" 2>/dev/null
  [ "$ok" = 1 ] || err "$label: the engine did not start"
  xdotool search --name '^Sinnect$' >/dev/null || err "$label: no Sinnect window"
  ENGINE_LOG="$log"
}

stop() {
  kill -- -"$APP_PID" 2>/dev/null
  sleep 2
  kill -9 -- -"$APP_PID" 2>/dev/null
}

echo "== .deb"
had_node="$(command -v node || true)"
sudo apt-get install -y "$deb" >/dev/null || err "the .deb didn't install"
dpkg -L sinnect | grep -E '^/usr/(bin|lib)/' | grep -v '/engine/node_modules/' | sed 's/^/  /'
# The .deb must not bring its own /usr/bin/node: that would fight the user's Node.
if dpkg -L sinnect | grep -qx /usr/bin/node; then err "the .deb installs /usr/bin/node"; fi
[ "$(command -v node || true)" = "$had_node" ] || err "the system's node changed after installing Sinnect"
/usr/bin/sinnect-node -e 'console.log("bundled node", process.version, process.arch)' || err "bundled node won't run"
claude_bin=$(find /usr/lib/Sinnect -type f -name claude | head -1)
echo "bundled claude: $claude_bin"
[ -n "$claude_bin" ] && "$claude_bin" --version || err "bundled claude didn't run"
grep -q '^Exec=sinnect' /usr/share/applications/Sinnect.desktop || err "no app menu entry"
launch deb sinnect
stop

echo "== AppImage"
chmod +x "$appimage"
# Runners have no FUSE; this makes the AppImage unpack itself instead.
launch appimage env APPIMAGE_EXTRACT_AND_RUN=1 "$appimage"
grep -q "AppImage: cleaned" "$ENGINE_LOG" || err "the AppImage's library paths weren't cleaned for sessions"
pid=$(pgrep -g "$APP_PID" -x sinnect-node | head -1)
[ -n "$pid" ] && echo "engine node: $(readlink /proc/$pid/exe)"
stop

[ "$fail" = 0 ] && echo "Sinnect started fine from the .deb and the AppImage"
exit $fail
