// A light text editor on CodeMirror 6, for the Files panel. The document is the file's text as is, so saving
// never reformats it. Loaded lazily: it only ships when someone opens a file.

import { useEffect, useRef } from 'react';
import { EditorState, type Extension } from '@codemirror/state';
import { EditorView, drawSelection, highlightActiveLine, keymap, lineNumbers, placeholder } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { HighlightStyle, bracketMatching, indentOnInput, syntaxHighlighting } from '@codemirror/language';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { javascript } from '@codemirror/lang-javascript';
import { css } from '@codemirror/lang-css';
import { html } from '@codemirror/lang-html';
import { tags as t } from '@lezer/highlight';
import type { EditorLanguage } from './code-language';

const theme = EditorView.theme(
  {
    '&': { height: '100%', backgroundColor: 'transparent', color: 'var(--color-ink)', fontSize: '13px' },
    '&.cm-focused': { outline: 'none' },
    '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '1.65', padding: '12px 0' },
    '.cm-content': { padding: '0 18px 0 12px', caretColor: 'var(--color-accent)' },
    '.cm-gutters': { backgroundColor: 'transparent', border: 'none', color: 'var(--color-ink-3)', paddingLeft: '8px' },
    '.cm-lineNumbers .cm-gutterElement': { minWidth: '28px', fontSize: '11.5px' },
    '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--color-ink-2)' },
    '.cm-activeLine': { backgroundColor: 'rgba(255, 255, 255, 0.025)' },
    '.cm-cursor': { borderLeftColor: 'var(--color-accent)', borderLeftWidth: '2px' },
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': { backgroundColor: 'color-mix(in srgb, var(--color-accent) 26%, transparent) !important' },
    '.cm-matchingBracket': { backgroundColor: 'color-mix(in srgb, var(--color-accent) 18%, transparent)', outline: 'none' },
    '.cm-placeholder': { color: 'var(--color-ink-3)' },
  },
  { dark: true },
);

const highlight = HighlightStyle.define([
  // Markdown
  { tag: t.heading1, color: 'var(--color-ink)', fontWeight: '650', fontSize: '1.12em' },
  { tag: [t.heading2, t.heading3, t.heading4, t.heading5, t.heading6], color: 'var(--color-ink)', fontWeight: '600' },
  { tag: t.strong, color: 'var(--color-ink)', fontWeight: '650' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: t.strikethrough, textDecoration: 'line-through', color: 'var(--color-ink-3)' },
  { tag: [t.link, t.url], color: 'var(--color-accent-hi)' },
  { tag: t.monospace, color: 'var(--color-st-working)' },
  { tag: t.quote, color: 'var(--color-ink-2)', fontStyle: 'italic' },
  { tag: t.list, color: 'var(--color-accent)' },
  { tag: [t.processingInstruction, t.meta, t.contentSeparator], color: 'var(--color-ink-3)' },
  // Code: the app's own palette, no rainbow.
  { tag: [t.keyword, t.controlKeyword, t.moduleKeyword, t.operatorKeyword, t.definitionKeyword], color: 'var(--color-accent)' },
  { tag: [t.string, t.special(t.string), t.regexp], color: 'var(--color-st-idle)' },
  { tag: [t.number, t.bool, t.null, t.atom], color: 'var(--color-st-waiting)' },
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], color: 'var(--color-ink-3)', fontStyle: 'italic' },
  { tag: [t.typeName, t.className, t.namespace], color: 'var(--color-st-starting)' },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: 'var(--color-st-working)' },
  { tag: [t.tagName, t.attributeName], color: 'var(--color-accent-hi)' },
  { tag: [t.propertyName], color: 'var(--color-ink)' },
  { tag: [t.punctuation, t.bracket, t.operator], color: 'var(--color-ink-2)' },
]);

function languageExtensions(lang: EditorLanguage): Extension[] {
  switch (lang) {
    case 'markdown':
      return [markdown({ base: markdownLanguage, codeLanguages: [] })];
    case 'typescript':
      return [javascript({ typescript: true, jsx: true })];
    case 'javascript':
      return [javascript({ jsx: true })];
    case 'css':
      return [css()];
    case 'html':
      return [html()];
    default:
      return [];
  }
}

interface Props {
  /** The text to start with. Change `key` on the component to load different text. */
  initial: string;
  language?: EditorLanguage;
  onChange: (text: string) => void;
  onSave: () => void;
  autoFocus?: boolean;
  /** Line numbers and the active line, for code. Markdown reads better without them. */
  gutter?: boolean;
}

export default function CodeEditor({ initial, language = 'markdown', onChange, onSave, autoFocus, gutter }: Props) {
  const host = useRef<HTMLDivElement>(null);
  // The editor is built once; these refs let it call the latest callbacks.
  const change = useRef(onChange);
  const save = useRef(onSave);
  change.current = onChange;
  save.current = onSave;

  useEffect(() => {
    const view = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: initial,
        extensions: [
          history(),
          drawSelection(),
          indentOnInput(),
          bracketMatching(),
          ...(gutter ? [lineNumbers(), highlightActiveLine()] : [EditorView.lineWrapping]),
          ...languageExtensions(language),
          syntaxHighlighting(highlight),
          theme,
          placeholder('Empty file'),
          keymap.of([
            {
              key: 'Mod-s',
              preventDefault: true,
              run: () => {
                save.current();
                return true;
              },
            },
            indentWithTab,
            ...defaultKeymap,
            ...historyKeymap,
          ]),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) change.current(u.state.doc.toString());
          }),
          EditorView.contentAttributes.of({ 'aria-label': 'File text', spellcheck: 'false', autocorrect: 'off', autocapitalize: 'off' }),
        ],
      }),
    });
    if (autoFocus) view.focus();
    return () => view.destroy();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return <div ref={host} className="h-full min-h-0 overflow-hidden" />;
}
