// Pure helpers for the Files panel, kept free of React so they can be unit tested.

import type { Claim } from '@engine/protocol';

/** "src" + "cart" → "src/cart"; "" + "README.md" → "README.md". Paths are relative to the session folder. */
export const joinRel = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);

/** The absolute path, the way the Hub keys its claims. */
export function absPath(root: string, rel: string) {
  const sep = root.includes('\\') && !root.includes('/') ? '\\' : '/';
  return `${root.replace(/[\\/]+$/, '')}${sep}${rel.split('/').join(sep)}`;
}

/** Who holds a claim on this file right now, if anyone (Windows paths compare without case). */
export function claimOn(root: string, rel: string, claims: Claim[]): Claim | undefined {
  const want = norm(absPath(root, rel));
  return claims.find((c) => norm(c.path) === want);
}

const norm = (p: string) => {
  const s = p.replace(/\\/g, '/');
  return /^[a-z]:\//i.test(s) ? s.toLowerCase() : s;
};

/** Does a path match the filter box? */
export function matchesFilter(rel: string, q: string) {
  const s = q.trim().toLowerCase();
  return !s || rel.toLowerCase().includes(s);
}

/** Front matter is metadata: the preview shows the text itself. */
export const previewText = (text: string) => text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '');
