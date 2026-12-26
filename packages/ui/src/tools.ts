// State of the session tools (panels that open on a session's working folder). Kept apart from the
// board's store: none of it is part of a workspace.

import { create } from 'zustand';

/** A tab in the terminal panel. "new" = no shell yet; it starts once its view knows how big it is. */
export interface TermTab {
  id: string;
  cwd: string;
  title: string;
  status: 'new' | 'running' | 'exited';
  exitCode?: number;
}

interface ToolsState {
  /** The Files panel: which folder it shows, or null when it's closed. */
  files: { root: string; title: string } | null;
  tabs: TermTab[];
  activeTab: string | null;
  terminalOpen: boolean;
  /** Why terminals can't be used here, or null. */
  terminalOff: string | null;
}

export const useTools = create<ToolsState>(() => ({ files: null, tabs: [], activeTab: null, terminalOpen: false, terminalOff: null }));

export const openFiles = (root: string, title: string) => useTools.setState({ files: { root, title } });
