import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ask } from '../src/ask';

const use = (confirm: () => unknown) => ((globalThis as { window?: unknown }).window = { confirm });

test('waits for the answer, in a browser (sync) and in the desktop app (async)', async () => {
  for (const answer of [true, false]) {
    use(() => answer);
    assert.equal(await ask('?'), answer);
    use(async () => answer);
    assert.equal(await ask('?'), answer);
  }
});

test('a popup that fails to open is a no', async () => {
  use(async () => {
    throw new Error('not allowed');
  });
  assert.equal(await ask('?'), false);
});

test('only one question at a time', async () => {
  let answer = (_: boolean) => {};
  let shown = 0;
  use(() => (shown++, new Promise<boolean>((r) => (answer = r))));
  const first = ask('?');
  assert.equal(await ask('?'), false);
  answer(true);
  assert.equal(await first, true);
  assert.equal(shown, 1);
});
