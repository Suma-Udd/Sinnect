// The buttons for a session's working folder, and the panels they open. The panels (and the editor
// they bring) load on first use, so they cost nothing until then.

import { Suspense, lazy, useEffect, useState } from 'react';
import { FolderCode } from 'lucide-react';
import { openFiles, useTools } from '../tools';

const FilesPanel = lazy(() => import('./FilesPanel').then((m) => ({ default: m.FilesPanel })));

const BTN = 'flex shrink-0 items-center gap-1.5 rounded-xl border border-line px-3 py-1.5 text-[12.5px] text-ink-2 hover:border-line-hi hover:text-ink';

/** Goes in the header of an open session. */
export function SessionTools({ cwd, name }: { cwd: string; name: string }) {
  return (
    <button onClick={() => openFiles(cwd, name)} title={`Browse and edit the files in ${cwd}`} className={BTN}>
      <FolderCode size={14} /> Files
    </button>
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
  return <Suspense>{files && <FilesPanel />}</Suspense>;
}
