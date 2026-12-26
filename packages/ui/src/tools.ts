// State of the session tools (panels that open on a session's working folder). Kept apart from the
// board's store: none of it is part of a workspace.

import { create } from 'zustand';

interface ToolsState {
  /** The Files panel: which folder it shows, or null when it's closed. */
  files: { root: string; title: string } | null;
}

export const useTools = create<ToolsState>(() => ({ files: null }));

export const openFiles = (root: string, title: string) => useTools.setState({ files: { root, title } });
