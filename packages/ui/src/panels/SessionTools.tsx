// The buttons for a session's working folder, and the panels they open. The panels (and the editor
// they bring) load on first use, so they cost nothing until then.

import { Suspense, lazy, useEffect, useState } from 'react';
import { FolderCode, SquareTerminal } from 'lucide-react';
import { openFiles, useTools } from '../tools';
import { openSessionTerminal, toggleTerminals } from '../terminal';

const FilesPanel = lazy(() => import('./FilesPanel').then((m) => ({ default: m.FilesPanel })));
const TerminalPanel = lazy(() => import('./TerminalPanel').then((m) => ({ default: m.TerminalPanel })));

const BTN = 'flex shrink-0 items-center gap-1.5 rounded-xl border border-line px-3 py-1.5 text-[12.5px] text-ink-2 hover:border-line-hi hover:text-ink';

/** Goes in the header of an open session. */
export function SessionTools({ cwd, name }: { cwd: string; name: string }) {
  return (
    <>
      <button onClick={() => openFiles(cwd, name)} title={`Browse and edit the files in ${cwd}`} className={BTN}>
        <FolderCode size={14} /> Files
      </button>
      <button onClick={() => openSessionTerminal(cwd, name)} title={`Open a terminal in ${cwd} (Ctrl+\` shows and hides it)`} className={BTN}>
        <SquareTerminal size={14} /> Terminal
      </button>
    </>
  );
}

/** True from the first time `open` is, so a closing panel can still animate out. */
function useOnce(open: boolean) {
  const [used, setUsed] = useState(open);
  useEffect(() => {
    if (open) setUsed(true);
  }, [open]);
  return used || open;
}

export function ToolPanels() {
  const files = useOnce(useTools((s) => !!s.files));
  const terminal = useOnce(useTools((s) => s.terminalOpen));

  // Ctrl+` shows or hides the terminal panel, like in VS Code. Capture, so it works while typing in a shell.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.metaKey || e.altKey || e.code !== 'Backquote') return;
      e.preventDefault();
      e.stopPropagation();
      toggleTerminals();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  return (
    <Suspense>
      {files && <FilesPanel />}
      {terminal && <TerminalPanel />}
    </Suspense>
  );
}
