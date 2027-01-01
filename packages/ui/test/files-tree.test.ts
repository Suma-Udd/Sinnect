import { test } from 'node:test';
import assert from 'node:assert/strict';
import { absPath, claimOn, joinRel, matchesFilter, previewText } from '../src/files-tree.ts';
import { languageOf } from '../src/components/code-language.ts';

test('relative paths join and turn into the absolute paths claims use', () => {
  assert.equal(joinRel('', 'README.md'), 'README.md');
  assert.equal(joinRel('src/cart', 'total.ts'), 'src/cart/total.ts');
  assert.equal(absPath('/Users/me/shop/', 'src/cart/total.ts'), '/Users/me/shop/src/cart/total.ts');
  assert.equal(absPath('C:\\code\\shop', 'src/a.ts'), 'C:\\code\\shop\\src\\a.ts');
});

test('a claim on the file is found, Windows paths without case', () => {
  const claims = [{ path: '/Users/me/shop/src/cart/total.ts', sessionId: 's1', reason: 'fix totals', since: 0 }, { path: 'c:\\code\\shop\\src\\a.ts', sessionId: 's2', reason: '', since: 0 }];
  assert.equal(claimOn('/Users/me/shop', 'src/cart/total.ts', claims)?.sessionId, 's1');
  assert.equal(claimOn('/Users/me/shop', 'README.md', claims), undefined);
  assert.equal(claimOn('C:\\Code\\Shop', 'src/a.ts', claims)?.sessionId, 's2');
});

test('filter and languages', () => {
  assert.equal(matchesFilter('src/cart/total.ts', 'TOTAL'), true);
  assert.equal(matchesFilter('src/cart/total.ts', 'readme'), false);
  assert.equal(matchesFilter('anything', '  '), true);
  assert.equal(languageOf('README.md'), 'markdown');
  assert.equal(languageOf('src/App.tsx'), 'typescript');
  assert.equal(languageOf('package.json'), 'javascript');
  assert.equal(languageOf('Makefile'), 'text');
});

test('the preview leaves out front matter, and only at the top', () => {
  assert.equal(previewText('---\ntype: rule\n---\n# Use npm ci\n'), '# Use npm ci\n');
  assert.equal(previewText('# Title\n\n---\n\nText'), '# Title\n\n---\n\nText');
});
