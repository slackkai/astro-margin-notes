import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import { JSDOM } from 'jsdom';

const source = readFileSync(new URL('../src/components/Search.astro', import.meta.url), 'utf8');
const scriptMatch = source.match(/<script>([\s\S]*?)<\/script>/);
assert.ok(scriptMatch, 'Search.astro must contain a client <script> block');
const clientScript = scriptMatch[1];

test('Search.astro client script does not import i18n, config, or astro/zod', () => {
  assert.ok(!/from\s+['"]\.\.\/i18n(?:\/[^'"]*)?['"]/.test(clientScript), 'client script must not import ../i18n');
  assert.ok(!/from\s+['"]\.\.\/config(?:\.[^'"]*)?['"]/.test(clientScript), 'client script must not import ../config');
  assert.ok(!/from\s+['"]astro\/zod['"]/.test(clientScript), 'client script must not import astro/zod');
  assert.ok(/import\s+\{\s*withBase\s*\}\s+from\s+['"]\.\.\/utils\/url['"]/.test(clientScript), 'client script must keep withBase import');
});

function createHarness(labels, pagefindUrl) {
  const dom = new JSDOM(`<!doctype html>
    <html><body>
      <button id="search-btn"></button>
      <dialog id="search-modal"
        data-hint="${labels.hint}"
        data-unavailable="${labels.unavailable}"
        data-no-results="${labels.noResults}"
        data-results-one="${labels.resultsOne}"
        data-results-many="${labels.resultsMany}">
        <div id="search-backdrop"></div>
        <input id="search-input" type="search" />
        <button id="search-close" type="button"></button>
        <ul id="search-results"></ul>
        <p id="search-hint">${labels.hint}</p>
      </dialog>
    </body></html>`, { url: 'https://example.com/' });

  const { window } = dom;
  const modal = window.document.getElementById('search-modal');
  modal.open = false;
  modal.showModal = () => { modal.open = true; };
  modal.close = () => { modal.open = false; };
  window.HTMLElement.prototype.scrollIntoView = () => {};

  const stripped = clientScript.replace(/import\s+\{\s*withBase\s*\}\s+from\s+['"]\.\.\/utils\/url['"];?/, '');
  const { code } = transformSync(stripped, { loader: 'ts', target: 'es2022' });

  const run = new Function(
    'window',
    'document',
    'location',
    'AbortController',
    'withBase',
    code,
  );
  run(
    window,
    window.document,
    window.location,
    window.AbortController,
    () => pagefindUrl,
  );

  return {
    dom,
    window,
    btn: window.document.getElementById('search-btn'),
    modal,
    input: window.document.getElementById('search-input'),
    list: window.document.getElementById('search-results'),
    hint: window.document.getElementById('search-hint'),
  };
}

function makeMockPagefindUrl(resultsByQuery) {
  const payload = JSON.stringify(resultsByQuery);
  const mod = `
    const map = ${payload};
    export async function init() {}
    export async function debouncedSearch(q) {
      const items = map[q] ?? [];
      return { results: items.map((item) => ({ data: async () => item })) };
    }
  `;
  return `data:text/javascript;charset=utf-8,${encodeURIComponent(mod)}`;
}

async function flush() {
  for (let i = 0; i < 6; i++) await new Promise((resolve) => setTimeout(resolve, 0));
}

test('Search.astro reads hint, no-results, singular, and plural labels from #search-modal dataset', async () => {
  const mockUrl = makeMockPagefindUrl({
    none: [],
    one: [{ url: '/a/', meta: { title: 'A' }, excerpt: 'match <mark>one</mark>' }],
    many: [
      { url: '/a/', meta: { title: 'A' }, excerpt: 'match <mark>many</mark>' },
      { url: '/b/', meta: { title: 'B', section: 'Insight' }, excerpt: 'second <mark>many</mark>' },
      { url: '/c/', meta: { title: 'C' }, excerpt: 'third <mark>many</mark>' },
    ],
  });

  const enLabels = {
    hint: 'Type to search, ↑↓ to select, Enter to open',
    unavailable: 'Search is temporarily unavailable.',
    noResults: 'No results.',
    resultsOne: '1 result',
    resultsMany: '{n} results',
  };
  const h = createHarness(enLabels, mockUrl);

  // Open sets hint from data-hint
  h.hint.textContent = 'stale';
  h.btn.click();
  assert.equal(h.hint.textContent, enLabels.hint);
  await flush();

  // No results for non-empty query
  h.input.value = 'none';
  h.input.dispatchEvent(new h.window.Event('input'));
  await flush();
  assert.equal(h.hint.textContent, enLabels.noResults);

  // Clearing input restores hint
  h.input.value = '';
  h.input.dispatchEvent(new h.window.Event('input'));
  await flush();
  assert.equal(h.hint.textContent, enLabels.hint);

  // Singular result count
  h.input.value = 'one';
  h.input.dispatchEvent(new h.window.Event('input'));
  await flush();
  assert.equal(h.hint.textContent, '1 result');
  assert.equal(h.list.querySelectorAll('li').length, 1);

  // Plural result count
  h.input.value = 'many';
  h.input.dispatchEvent(new h.window.Event('input'));
  await flush();
  assert.equal(h.hint.textContent, '3 results');
  assert.equal(h.list.querySelectorAll('li').length, 3);
});

test('Search.astro preserves zh singular/plural formatting and reads unavailable label on load failure', async () => {
  const zhLabels = {
    hint: '输入关键词，↑↓ 选择，Enter 打开',
    unavailable: '搜索暂时不可用，请稍后重新打开搜索。',
    noResults: '没有结果。',
    resultsOne: '1 条结果',
    resultsMany: '{n} 条结果',
  };

  // Failure path: invalid module URL causes loadPagefind() to fall back to data-unavailable
  const failing = createHarness(zhLabels, 'data:text/javascript;charset=utf-8,throw%20new%20Error(%22boom%22)');
  failing.btn.click();
  await flush();
  assert.equal(failing.hint.textContent, zhLabels.unavailable);

  // Success path: zh singular and plural counts
  const mockUrl = makeMockPagefindUrl({
    single: [{ url: '/zh-1/', meta: { title: '单条' }, excerpt: '单条' }],
    plural: [
      { url: '/zh-1/', meta: { title: '一' }, excerpt: '一' },
      { url: '/zh-2/', meta: { title: '二' }, excerpt: '二' },
    ],
  });
  const ok = createHarness(zhLabels, mockUrl);
  ok.btn.click();
  await flush();

  ok.input.value = 'single';
  ok.input.dispatchEvent(new ok.window.Event('input'));
  await flush();
  assert.equal(ok.hint.textContent, '1 条结果');

  ok.input.value = 'plural';
  ok.input.dispatchEvent(new ok.window.Event('input'));
  await flush();
  assert.equal(ok.hint.textContent, '2 条结果');
});
