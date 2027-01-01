// Which editor language a file gets. Kept out of CodeEditor so the file tree can use it without
// pulling CodeMirror into the main bundle.

export type EditorLanguage = 'markdown' | 'javascript' | 'typescript' | 'css' | 'html' | 'text';

/** The editor's language from a file name. Anything unknown is plain text. */
export function languageOf(file: string): EditorLanguage {
  const ext = file.toLowerCase().split('.').pop() ?? '';
  if (['md', 'markdown', 'mdx'].includes(ext)) return 'markdown';
  if (['ts', 'tsx', 'mts', 'cts'].includes(ext)) return 'typescript';
  if (['js', 'jsx', 'mjs', 'cjs', 'json', 'jsonc'].includes(ext)) return 'javascript';
  if (['css', 'scss', 'less'].includes(ext)) return 'css';
  if (['html', 'htm', 'svg', 'xml', 'vue'].includes(ext)) return 'html';
  return 'text';
}
