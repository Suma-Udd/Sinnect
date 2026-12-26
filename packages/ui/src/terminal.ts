// The actions behind the terminal panel, and the shells' output. Output stays out of the store: a busy
// shell sends many chunks and only the visible xterm needs them.

import { useApp } from './store';
import { useTools, type TermTab } from './tools';
import { onEngine, send } from './engine';
import { uid } from './lib';
import { loadLastSetup } from './templates';

const MAX_BUFFER = 200_000;

interface Sink {
  data(chunk: string): void;
  /** The engine sent the whole recent output again (after a reconnect): redraw from it. */
  reset(all: string): void;
}

const buffers = new Map<string, string>();
const sinks = new Map<string, Sink>();

const patch = (id: string, p: Partial<TermTab>) => useTools.setState((s) => ({ tabs: s.tabs.map((t) => (t.id === id ? { ...t, ...p } : t)) }));

function dropTab(id: string) {
  buffers.delete(id);
  useTools.setState((s) => {
    const tabs = s.tabs.filter((t) => t.id !== id);
    return { tabs, activeTab: s.activeTab === id ? (tabs.at(-1)?.id ?? null) : s.activeTab };
  });
}

// A hot reload runs this module again while the first copy is still alive: replace its listener,
// or everything a shell prints would show twice in dev.
const w = window as { __sinnectTerminals?: () => void };
w.__sinnectTerminals?.();
w.__sinnectTerminals = onEngine((m) => {
  // The shells live in the engine, so a reloaded page finds them again.
  if (m.t === 'ready') send({ t: 'term.list' });
  else if (m.t === 'term.list') {
    for (const t of m.terminals) {
      buffers.set(t.id, t.buffer);
      sinks.get(t.id)?.reset(t.buffer);
    }
    useTools.setState((s) => {
      const live = m.terminals.map((t): TermTab => ({ id: t.id, cwd: t.cwd, title: t.title, status: t.alive ? 'running' : 'exited', exitCode: t.exitCode }));
      // A tab whose shell the engine no longer has (it restarted) is marked ended, with a Restart button.
      const rest = s.tabs.filter((t) => !live.some((x) => x.id === t.id)).map((t): TermTab => (t.status === 'running' ? { ...t, status: 'exited' } : t));
      const tabs = [...rest, ...live];
      return { tabs, activeTab: s.activeTab ?? tabs[0]?.id ?? null, terminalOff: m.unavailable };
    });
  } else if (m.t === 'term.opened') patch(m.terminal.id, { cwd: m.terminal.cwd, title: m.terminal.title, status: 'running' });
  else if (m.t === 'term.exit') patch(m.id, { status: 'exited', exitCode: m.exitCode });
  else if (m.t === 'term.closed') dropTab(m.id);
  else if (m.t === 'term.data') {
    buffers.set(m.id, ((buffers.get(m.id) ?? '') + m.data).slice(-MAX_BUFFER));
    sinks.get(m.id)?.data(m.data);
  }
}) as () => void;

export const bufferOf = (id: string) => buffers.get(id) ?? '';

export function subscribe(id: string, sink: Sink) {
  sinks.set(id, sink);
  return () => void (sinks.get(id) === sink && sinks.delete(id));
}

/** Add a tab and show it. */
export function openTerminal(cwd = loadLastSetup().cwd || '~', title?: string) {
  const tab: TermTab = { id: uid('t'), cwd, title: title || cwd.split(/[\\/]/).filter(Boolean).pop() || cwd, status: 'new' };
  useTools.setState((s) => ({ tabs: [...s.tabs, tab], activeTab: tab.id, terminalOpen: true }));
}

/** A session's Terminal button: back to its shell if it has one, else a new one. */
export function openSessionTerminal(cwd: string, name: string) {
  const mine = useTools.getState().tabs.find((t) => t.title === name && t.cwd === cwd && t.status !== 'exited');
  if (mine) useTools.setState({ activeTab: mine.id, terminalOpen: true });
  else openTerminal(cwd, name);
  // The panel sits at the bottom of the board, under an expanded session.
  useApp.getState().set({ expanded: null });
}

export function startTerminal(tab: TermTab, cols: number, rows: number) {
  send({ t: 'term.open', id: tab.id, cwd: tab.cwd, cols, rows, title: tab.title });
}

export function closeTerminal(id: string) {
  send({ t: 'term.close', id });
  dropTab(id);
}

/** A fresh shell in the same tab. New id, so the old shell's output and exit never mix in. */
export function restartTerminal(id: string) {
  const old = useTools.getState().tabs.find((t) => t.id === id);
  if (!old) return;
  const tab: TermTab = { id: uid('t'), cwd: old.cwd, title: old.title, status: 'new' };
  useTools.setState((s) => ({ tabs: s.tabs.map((t) => (t.id === id ? tab : t)), activeTab: tab.id }));
  closeTerminal(id);
}

/** Ctrl+`: show or hide the panel; showing it with no tabs opens one. */
export function toggleTerminals() {
  const s = useTools.getState();
  if (!s.terminalOpen && !s.tabs.length) return openTerminal();
  useTools.setState({ terminalOpen: !s.terminalOpen });
}
