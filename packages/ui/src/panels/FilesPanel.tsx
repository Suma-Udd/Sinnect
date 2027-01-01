// A light editor for a session's working folder: the folder tree on the left, open files in tabs on the
// right. Files are read and saved through the engine exactly as they are on disk. Saving refuses to
// overwrite a file that changed meanwhile (a session edited it), and a file a session holds a claim on
// says so before you save over its work.

import { Suspense, lazy, memo, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Check, ChevronRight, Eye, File, FileCode2, FileText, Folder, FolderCode, FolderOpen, Loader2, Lock, PenLine, RefreshCw, RotateCcw, Search, TriangleAlert, X } from 'lucide-react';
import type { Claim, EngineMsg, FileEntry } from '@engine/protocol';
import { useApp } from '../store';
import { ask } from '../ask';
import { onEngine, send } from '../engine';
import { spring } from '../lib';
// The same safe links and no-fetch images as replies: a file can hold injected text too.
import { MD_COMPONENTS } from './ExpandedSession';
import { claimOn, joinRel, matchesFilter, previewText } from '../files-tree';
import { useTools } from '../tools';
import { languageOf } from '../components/code-language';

const CodeEditor = lazy(() => import('../components/CodeEditor'));

type FileMsg = Extract<EngineMsg, { t: 'files.file' }>;
type DirMsg = Extract<EngineMsg, { t: 'files.dir' }>;

interface Tab {
  path: string;
  loaded: boolean;
  text: string;
  /** What's on disk, and the version the editor is based on. */
  saved: string;
  base: number;
  /** Bumped to load new text into the editor (a reload, or the version from disk after a conflict). */
  doc: number;
  mode: 'edit' | 'preview';
  saving?: boolean;
  justSaved?: boolean;
  error?: string;
  /** Why the last save failed. The text stays in the editor. */
  saveError?: string;
  conflict?: { text: string; mtime: number };
}

interface Dir {
  entries: FileEntry[];
  truncated?: boolean;
  error?: string;
}

export function FilesPanel() {
  const target = useTools((s) => s.files);
  return <AnimatePresence>{target && <Panel key={target.root} root={target.root} title={target.title} />}</AnimatePresence>;
}

function Panel({ root, title }: { root: string; title: string }) {
  const claims = useApp((s) => s.claims);
  const sessions = useApp((s) => s.sessions);
  const parked = useApp((s) => s.parked);
  const [dirs, setDirs] = useState<Record<string, Dir>>({});
  const [openDirs, setOpenDirs] = useState<Set<string>>(new Set(['']));
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const tab = tabs.find((x) => x.path === active) ?? null;
  const dirty = (x: Tab) => x.loaded && x.text !== x.saved;
  const anyDirty = tabs.some(dirty);
  // The engine listener outlives renders: it reads the tabs from here.
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;

  const patch = (path: string, p: Partial<Tab> | ((t: Tab) => Partial<Tab>)) =>
    setTabs((list) => list.map((x) => (x.path === path ? { ...x, ...(typeof p === 'function' ? p(x) : p) } : x)));

  useEffect(() => {
    const off = onEngine((m) => {
      if (m.t === 'files.dir' && m.root === root) {
        const d = m as DirMsg;
        setDirs((all) => ({ ...all, [d.dir]: { entries: d.entries, truncated: d.truncated, error: d.error } }));
      }
      if (m.t === 'files.file' && m.root === root) {
        const f = m as FileMsg;
        const t = tabsRef.current.find((x) => x.path === f.path);
        if (!t) return;
        if (f.conflict) return patch(f.path, { saving: false, saveError: undefined, conflict: { text: f.text, mtime: f.mtime } });
        if (f.error && !f.saved) return patch(f.path, t.loaded ? { saving: false, saveError: f.error } : { error: f.error, loaded: false });
        if (f.saved) {
          patch(f.path, { saving: false, saved: f.text, base: f.mtime, conflict: undefined, saveError: undefined, justSaved: true });
          setTimeout(() => patch(f.path, { justSaved: false }), 1600);
          return;
        }
        patch(f.path, (x) => ({ loaded: true, error: undefined, text: f.text, saved: f.text, base: f.mtime, doc: x.doc + 1, conflict: undefined, saveError: undefined }));
      }
    });
    send({ t: 'files.list', root, dir: '' });
    return () => void off();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [root]);

  const toggleDir = (rel: string) => {
    setOpenDirs((s) => {
      const next = new Set(s);
      if (next.has(rel)) next.delete(rel);
      else {
        next.add(rel);
        if (!dirs[rel]) send({ t: 'files.list', root, dir: rel });
      }
      return next;
    });
  };
  const refresh = () => {
    for (const d of openDirs) send({ t: 'files.list', root, dir: d });
  };

  const openFile = (rel: string) => {
    setActive(rel);
    if (tabsRef.current.some((x) => x.path === rel)) return;
    setTabs((list) => [...list, { path: rel, loaded: false, text: '', saved: '', base: 0, doc: 0, mode: 'edit' }]);
    send({ t: 'files.read', root, path: rel });
  };
  const closeTab = async (rel: string) => {
    const t = tabs.find((x) => x.path === rel);
    if (t && dirty(t) && !(await ask(`Discard your unsaved changes to ${rel}?`))) return;
    const rest = tabsRef.current.filter((x) => x.path !== rel);
    setTabs(rest);
    setActive((a) => (a === rel ? (rest.at(-1)?.path ?? null) : a));
  };
  const save = (t: Tab | null, over?: number) => {
    if (!t || !t.loaded || t.saving) return;
    const base = over ?? t.base;
    if (t.text === t.saved && base === t.base) return;
    patch(t.path, { saving: true });
    send({ t: 'files.write', root, path: t.path, text: t.text, baseMtime: base });
  };
  const reload = async (t: Tab) => {
    if (dirty(t) && !(await ask(`Throw away your changes and load ${t.path} from disk again?`))) return;
    patch(t.path, { loaded: false });
    send({ t: 'files.read', root, path: t.path });
  };
  const close = async () => {
    if (anyDirty && !(await ask('Some files have unsaved changes. Close and discard them?'))) return;
    useTools.setState({ files: null });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('[role=dialog][data-top]')) {
        e.stopPropagation();
        close();
      }
      // Cmd/Ctrl+S outside the editor too (preview, tree). Inside it the editor saves: a handled
      // (default-prevented) key would never reach it.
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's' && !(e.target as HTMLElement | null)?.closest?.('.cm-editor')) {
        e.preventDefault();
        save(tab);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  const claim = tab ? claimOn(root, tab.path, claims) : undefined;
  const holder = claim ? ((sessions[claim.sessionId] ?? parked[claim.sessionId])?.config.name ?? 'Another session') : null;
  const lang = tab ? languageOf(tab.path) : 'text';

  return (
    <motion.div className="fixed inset-0 z-[62] flex items-center justify-center p-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.12 } }}>
      <div className="absolute inset-0 bg-black/45 backdrop-blur-[3px]" onClick={close} />
      <motion.div
        role="dialog"
        aria-label={`Files of ${title}`}
        initial={{ opacity: 0, y: 18, scale: 0.97 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 10, scale: 0.98 }}
        transition={spring}
        className="relative flex h-[min(88vh,920px)] w-[min(1280px,100%)] flex-col overflow-hidden rounded-[22px] border border-line bg-panel shadow-[0_24px_60px_rgba(0,0,0,0.5)]"
      >
        {/* Header */}
        <div className="flex items-center gap-3 border-b border-line px-4 py-3">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-accent/15 text-accent">
            <FolderCode size={16} />
          </div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-[14px] font-semibold">{title}</div>
            <div className="truncate font-mono text-[10.5px] text-ink-3" title={root}>
              {root}
            </div>
          </div>
          <button onClick={close} title="Close (Esc)" className="rounded-lg p-1.5 text-ink-3 transition hover:bg-card-hi hover:text-ink">
            <X size={16} />
          </button>
        </div>

        <div className="flex min-h-0 flex-1">
          {/* Tree */}
          <div className="flex w-[264px] shrink-0 flex-col border-r border-line">
            <div className="flex items-center gap-1.5 px-2.5 pt-2.5 pb-2">
              <div className="relative min-w-0 flex-1">
                <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-3" />
                <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter open folders" className="field !h-8 !pl-7 !text-[12px]" />
              </div>
              <button onClick={refresh} title="Read the folders again" className="rounded-lg p-1.5 text-ink-3 transition hover:bg-card-hi hover:text-ink">
                <RefreshCw size={13} />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-3">
              <TreeLevel
                dir=""
                depth={0}
                dirs={dirs}
                openDirs={openDirs}
                filter={filter}
                active={active}
                dirtyPaths={new Set(tabs.filter(dirty).map((x) => x.path))}
                claimed={(rel) => claimOn(root, rel, claims)}
                onDir={toggleDir}
                onFile={openFile}
              />
            </div>
          </div>

          {/* Editor */}
          <div className="flex min-w-0 flex-1 flex-col">
            <div className="flex h-10 shrink-0 items-stretch border-b border-line bg-field/60">
              <div className="flex min-w-0 flex-1 overflow-x-auto">
                {tabs.map((x) => (
                  <div
                    key={x.path}
                    onClick={() => setActive(x.path)}
                    onAuxClick={(e) => e.button === 1 && closeTab(x.path)}
                    title={x.path}
                    className={`group relative flex max-w-[220px] shrink-0 cursor-pointer items-center gap-1.5 border-r border-line px-3 text-[12px] transition ${x.path === active ? 'bg-panel text-ink' : 'text-ink-3 hover:text-ink-2'}`}
                  >
                    {x.path === active && <motion.span layoutId="files-tab" transition={spring} className="absolute inset-x-0 top-0 h-[2px] bg-accent" />}
                    <FileIcon name={x.path} size={13} />
                    <span className="truncate">{x.path.split('/').pop()}</span>
                    <button
                      onClick={(e) => (e.stopPropagation(), closeTab(x.path))}
                      title="Close"
                      className="relative ml-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded text-ink-3 hover:bg-card-hi hover:text-ink"
                    >
                      {dirty(x) ? <span className="h-1.5 w-1.5 rounded-full bg-accent group-hover:hidden" /> : null}
                      <X size={11} className={dirty(x) ? 'hidden group-hover:block' : ''} />
                    </button>
                  </div>
                ))}
              </div>
              {tab?.loaded && (
                <div className="flex shrink-0 items-center gap-1.5 px-2">
                  {lang === 'markdown' && (
                    <div className="flex gap-0.5 rounded-[10px] border border-line bg-field p-0.5">
                      {(['edit', 'preview'] as const).map((m) => (
                        <button key={m} onClick={() => patch(tab.path, { mode: m })} className={`flex h-6 items-center gap-1 rounded-[8px] px-2 text-[11.5px] transition ${tab.mode === m ? 'bg-card-hi text-ink' : 'text-ink-3 hover:text-ink-2'}`}>
                          {m === 'edit' ? <PenLine size={11} /> : <Eye size={11} />}
                          {m === 'edit' ? 'Edit' : 'Preview'}
                        </button>
                      ))}
                    </div>
                  )}
                  <button onClick={() => reload(tab)} title="Load from disk again" className="rounded-lg p-1.5 text-ink-3 transition hover:bg-card-hi hover:text-ink">
                    <RotateCcw size={13} />
                  </button>
                  <motion.button
                    whileTap={{ scale: 0.96 }}
                    onClick={() => save(tab)}
                    disabled={!dirty(tab) || tab.saving}
                    title="Save (Ctrl+S)"
                    className="flex h-7 items-center gap-1.5 rounded-[9px] bg-accent px-2.5 text-[12px] font-semibold text-white transition hover:bg-accent-hi disabled:bg-card-hi disabled:text-ink-3"
                  >
                    {tab.saving ? <Loader2 size={12} className="animate-spin" /> : tab.justSaved ? <Check size={12} /> : null}
                    {tab.justSaved && !dirty(tab) ? 'Saved' : 'Save'}
                  </motion.button>
                </div>
              )}
            </div>

            <AnimatePresence initial={false}>
              {tab?.conflict && (
                <Banner key="conflict" tone="warn">
                  <span className="min-w-0 flex-1">This file changed on disk after you opened it, probably a session's edit. Nothing was saved.</span>
                  <button onClick={() => patch(tab.path, (x) => ({ text: x.conflict!.text, saved: x.conflict!.text, base: x.conflict!.mtime, doc: x.doc + 1, conflict: undefined }))} className="shrink-0 rounded-[9px] border border-line px-2.5 py-1 text-ink-2 transition hover:border-line-hi hover:text-ink">
                    Load the new version
                  </button>
                  <button onClick={() => save(tab, tab.conflict!.mtime)} className="shrink-0 rounded-[9px] bg-accent px-2.5 py-1 font-semibold text-white transition hover:bg-accent-hi">
                    Keep mine
                  </button>
                </Banner>
              )}
              {tab?.saveError && !tab.conflict && (
                <Banner key="save-error" tone="warn">
                  <span className="min-w-0 flex-1 wrap-anywhere">Not saved. {tab.saveError} Your changes are still here.</span>
                </Banner>
              )}
              {holder && !tab?.conflict && (
                <Banner key="claim" tone="info">
                  <span className="min-w-0 flex-1">
                    <b className="font-semibold text-ink">{holder}</b> is editing this file right now{claim?.reason ? ` (${claim.reason})` : ''}. Saving can clash with its work.
                  </span>
                </Banner>
              )}
            </AnimatePresence>

            <div className="relative min-h-0 flex-1 bg-field">
              {!tab ? (
                <Empty />
              ) : tab.error ? (
                <div className="flex h-full flex-col items-center justify-center gap-2 text-[12.5px] text-ink-3">
                  <File size={22} />
                  {tab.error}
                </div>
              ) : !tab.loaded ? (
                <Spinner />
              ) : tab.mode === 'preview' && lang === 'markdown' ? (
                <div className="h-full overflow-y-auto px-8 py-6">
                  <Preview text={tab.text} />
                </div>
              ) : (
                <Suspense fallback={<Spinner />}>
                  <CodeEditor
                    key={`${tab.path}#${tab.doc}`}
                    initial={tab.text}
                    language={lang}
                    gutter={lang !== 'markdown'}
                    onChange={(text) => patch(tab.path, { text })}
                    onSave={() => save(tabsRef.current.find((x) => x.path === tab.path) ?? null)}
                    autoFocus
                  />
                </Suspense>
              )}
            </div>

            <div className="flex h-7 shrink-0 items-center gap-3 border-t border-line px-3 font-mono text-[10.5px] text-ink-3">
              <span className="min-w-0 flex-1 truncate">{tab?.path ?? ''}</span>
              {tab?.loaded && (
                <>
                  <span>{lang === 'text' ? 'plain text' : lang}</span>
                  <span className={dirty(tab) ? 'text-accent-hi' : ''}>{dirty(tab) ? 'unsaved' : 'saved'}</span>
                </>
              )}
            </div>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
}

interface TreeProps {
  dir: string;
  depth: number;
  dirs: Record<string, Dir>;
  openDirs: Set<string>;
  filter: string;
  active: string | null;
  dirtyPaths: Set<string>;
  claimed: (rel: string) => Claim | undefined;
  onDir: (rel: string) => void;
  onFile: (rel: string) => void;
}

/** A folder level: loads when opened, so a big repo costs one listing per folder you actually look into. */
function TreeLevel(p: TreeProps) {
  const d = p.dirs[p.dir];
  if (!d) return <div className="py-1 text-ink-3" style={{ paddingLeft: 10 + p.depth * 12 }}><Loader2 size={12} className="animate-spin" /></div>;
  if (d.error) return <div className="py-1 text-[11.5px] text-st-error" style={{ paddingLeft: 10 + p.depth * 12 }}>{d.error}</div>;
  if (!d.entries.length && p.depth === 0) return <div className="px-3 py-6 text-center text-[12px] text-ink-3">This folder is empty.</div>;
  return (
    <>
      {d.entries.map((e) => {
        const rel = joinRel(p.dir, e.name);
        if (!visible(rel, e.dir, p.dirs, p.filter)) return null;
        const open = p.openDirs.has(rel) || (!!p.filter.trim() && e.dir && !!p.dirs[rel]);
        const claim = !e.dir ? p.claimed(rel) : undefined;
        return (
          <div key={rel}>
            <button
              onClick={() => (e.dir ? p.onDir(rel) : p.onFile(rel))}
              title={rel}
              className={`flex w-full items-center gap-1.5 rounded-[8px] py-[3px] pr-2 text-left text-[12.5px] transition ${p.active === rel ? 'bg-accent-soft text-ink' : 'text-ink-2 hover:bg-white/[0.04] hover:text-ink'}`}
              style={{ paddingLeft: 6 + p.depth * 12 }}
            >
              {e.dir ? (
                <>
                  <motion.span animate={{ rotate: open ? 90 : 0 }} transition={{ duration: 0.15 }} className="shrink-0 text-ink-3">
                    <ChevronRight size={12} />
                  </motion.span>
                  {open ? <FolderOpen size={13} className="shrink-0 text-accent/80" /> : <Folder size={13} className="shrink-0 text-ink-3" />}
                </>
              ) : (
                <>
                  <span className="w-3 shrink-0" />
                  <FileIcon name={e.name} size={13} />
                </>
              )}
              <span className="min-w-0 flex-1 truncate">{e.name}</span>
              {claim && <Lock size={11} className="shrink-0 text-st-waiting" />}
              {p.dirtyPaths.has(rel) && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />}
            </button>
            {e.dir && open && <TreeLevel {...p} dir={rel} depth={p.depth + 1} />}
          </div>
        );
      })}
      {d.truncated && <div className="py-1 text-[11px] text-ink-3" style={{ paddingLeft: 18 + p.depth * 12 }}>Only the first 2000 shown</div>}
    </>
  );
}

/** While filtering: a file shows if its path matches; a folder if it matches or holds a loaded match. */
function visible(rel: string, dir: boolean, dirs: Record<string, Dir>, filter: string): boolean {
  if (matchesFilter(rel, filter)) return true;
  if (!dir) return false;
  const d = dirs[rel];
  return !!d?.entries.some((e) => visible(joinRel(rel, e.name), e.dir, dirs, filter));
}

function FileIcon({ name, size }: { name: string; size: number }) {
  const lang = languageOf(name);
  const Icon = lang === 'markdown' ? FileText : lang === 'text' ? File : FileCode2;
  return <Icon size={size} className={`shrink-0 ${lang === 'markdown' ? 'text-accent-hi/80' : 'text-ink-3'}`} />;
}

function Banner({ tone, children }: { tone: 'warn' | 'info'; children: React.ReactNode }) {
  return (
    <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className={`overflow-hidden border-b border-line ${tone === 'warn' ? 'bg-st-waiting/10' : 'bg-st-blocked/10'}`}>
      <div className="flex items-center gap-3 px-4 py-2 text-[12px] text-ink-2">
        {tone === 'warn' ? <TriangleAlert size={14} className="shrink-0 text-st-waiting" /> : <Lock size={13} className="shrink-0 text-st-blocked" />}
        {children}
      </div>
    </motion.div>
  );
}

function Empty() {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 text-ink-3">
      <FolderCode size={26} className="text-ink-3/70" />
      <div className="text-[12.5px]">Pick a file on the left to open it.</div>
      <div className="text-[11px]">Ctrl+S saves · Esc closes</div>
    </div>
  );
}

function Spinner() {
  return (
    <div className="flex h-full items-center justify-center text-ink-3">
      <Loader2 size={18} className="animate-spin" />
    </div>
  );
}

const MD_PLUGINS = [remarkGfm];

const Preview = memo(function Preview({ text }: { text: string }) {
  const body = useMemo(() => previewText(text), [text]);
  return (
    <div className="md mx-auto max-w-[760px] text-[13.5px]">
      <Markdown remarkPlugins={MD_PLUGINS} components={MD_COMPONENTS}>
        {body}
      </Markdown>
    </div>
  );
});
