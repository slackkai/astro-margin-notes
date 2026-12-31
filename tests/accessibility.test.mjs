import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('BaseLayout renders skip link targeting programmatically focusable main landmark', async () => {
  const layout = await readFile(new URL('../src/layouts/BaseLayout.astro', import.meta.url), 'utf8');
  assert.match(layout, /<a\s+class="skip sr-only"\s+href="#main">/);
  assert.match(layout, /<main\b[^>]*\bid="main"[^>]*\btabindex="-1"/);
});

test('global.css reveals .skip on focus without layout shift and applies root scroll-padding-top', async () => {
  const css = await readFile(new URL('../src/styles/global.css', import.meta.url), 'utf8');

  // Root header offset and scroll-padding-top
  const htmlBlock = css.match(/html\s*\{[^}]*\}/);
  assert.ok(htmlBlock, 'html rule block should exist');
  assert.match(htmlBlock[0], /--header-offset:\s*5rem;/);
  assert.match(htmlBlock[0], /scroll-padding-top:\s*var\(--header-offset\);/);

  // Suppress mouse-only focus ring on main while preserving keyboard focus
  assert.match(css, /main:focus:not\(:focus-visible\)\s*\{\s*outline:\s*none;\s*\}/);

  // Skip-link focus reveal styles
  const skipBlock = css.match(/\.skip:focus,\s*\.skip:focus-visible\s*\{[^}]*\}/);
  assert.ok(skipBlock, '.skip:focus, .skip:focus-visible rule block should exist');
  assert.match(skipBlock[0], /position:\s*fixed;/);
  assert.match(skipBlock[0], /clip:\s*auto;/);
  assert.match(skipBlock[0], /z-index:\s*([6-9]\d|\d{3,});/);
  for (const token of ['--paper-2', '--pencil', '--marker', '--radius-wobble-sm', '--shadow-hand-sm']) {
    assert.ok(skipBlock[0].includes(`var(${token})`), `skip link should use ${token}`);
  }

  // Preserves prefers-reduced-motion scroll-behavior reset
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*html\s*\{\s*scroll-behavior:\s*auto;\s*\}/);
});
