import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { shouldReload, checkForUpdate } from '../bpath/version-check.mjs';

let n = 0; const t = (name, fn) => { fn(); n++; console.log('ok', name); };
const ta = async (name, fn) => { await fn(); n++; console.log('ok', name); };

t('same version: no reload', () => assert.equal(shouldReload('2026.12.20-27', '2026.12.20-27', null, null), false));
t('new version: reload', () => assert.equal(shouldReload('2026.12.20-27', '2026.12.20-28', null, null), true));
t('guard blocks loop', () => assert.equal(shouldReload('2026.12.20-27', '2026.12.20-28', '2026.12.20-28', null), false));
t('already on busted URL: no reload', () => assert.equal(shouldReload('2026.12.20-27', '2026.12.20-28', null, '2026.12.20-28'), false));
t('empty latest: no reload', () => assert.equal(shouldReload('2026.12.20-27', '', null, null), false));

function env(latest, search = '?invite=abc') {
  const store = new Map(); const replaced = [];
  return {
    replaced, store,
    fetch: async () => ({ ok: true, text: async () => latest + '\n' }),
    storage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) },
    location: { pathname: '/thai-subtitle-test/bpath/', search, replace: u => replaced.push(u) },
  };
}
await ta('new version reloads once, keeps invite param', async () => {
  const e = env('2026.12.20-28');
  assert.equal(await checkForUpdate('2026.12.20-27', e), true);
  assert.equal(e.replaced.length, 1);
  assert.match(e.replaced[0], /invite=abc/);
  assert.match(e.replaced[0], /v=2026\.12\.20-28/);
  // second open still serving old page: guard stops loop
  assert.equal(await checkForUpdate('2026.12.20-27', e), false);
  assert.equal(e.replaced.length, 1);
});
await ta('offline: no reload, no throw', async () => {
  const e = env('x'); e.fetch = async () => { throw new Error('offline'); };
  assert.equal(await checkForUpdate('2026.12.20-27', e), false);
});
t('index.html wires check + version.txt matches', () => {
  const html = readFileSync(new URL('../bpath/index.html', import.meta.url), 'utf8');
  assert.match(html, /version-check\.mjs\?ts=/);
  assert.match(html, /checkForUpdate\("2026\.12\.20-27"\)/);
  assert.match(html, /版本 v2026\.12\.20-27/);
  const vt = readFileSync(new URL('../bpath/version.txt', import.meta.url), 'utf8').trim();
  assert.equal(vt, '2026.12.20-27');
});
console.log(`v27: ${n} passed`);
