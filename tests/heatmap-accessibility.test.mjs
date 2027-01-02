import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, access } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import { mountHeatmap } from '../src/scripts/heatmap.mjs';

const heatmapSource = await readFile(new URL('../src/components/Heatmap.astro', import.meta.url), 'utf8');
const tokensCss = await readFile(new URL('../src/styles/tokens.css', import.meta.url), 'utf8');
const zhSource = await readFile(new URL('../src/i18n/zh.ts', import.meta.url), 'utf8');
const enSource = await readFile(new URL('../src/i18n/en.ts', import.meta.url), 'utf8');

function relativeLuminance(hex) {
  const clean = hex.trim().replace(/^#/, '');
  assert.match(clean, /^[0-9a-fA-F]{6}$/, `expected 6-digit hex color, got ${hex}`);
  const channels = [0, 2, 4].map((offset) => {
    const srgb = parseInt(clean.slice(offset, offset + 2), 16) / 255;
    return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrastRatio(a, b) {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function extractBlock(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = css.match(new RegExp(`${escaped}\\s*\\{([\\s\\S]*?)\\}`));
  assert.ok(match, `missing CSS block for ${selector}`);
  return match[1];
}

function extractVar(block, name) {
  const match = block.match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})\\s*;`));
  assert.ok(match, `missing hex token ${name}`);
  return match[1];
}

test('heatmap tokens --h0 through --h4 meet >= 3:1 non-text contrast against --paper-2 across all palettes in light and dark modes', () => {
  const styleMatch = heatmapSource.match(/<style>([\s\S]*?)<\/style>/);
  assert.ok(styleMatch, 'Heatmap.astro missing <style> block');
  const style = styleMatch[1];

  const lightHeat = extractBlock(style, '.heat');
  const darkHeat = extractBlock(style, ":global(html[data-theme='dark']) .heat");

  const lightPaper = {
    blue: extractVar(extractBlock(tokensCss, ':root'), '--paper-2'),
    classic: extractVar(extractBlock(tokensCss, "html[data-palette='classic']"), '--paper-2'),
    green: extractVar(extractBlock(tokensCss, "html[data-palette='green']"), '--paper-2'),
    mono: extractVar(extractBlock(tokensCss, "html[data-palette='mono']"), '--paper-2'),
  };
  const darkPaper = {
    blue: extractVar(extractBlock(tokensCss, "html[data-theme='dark']"), '--paper-2'),
    classic: extractVar(extractBlock(tokensCss, "html[data-theme='dark'][data-palette='classic']"), '--paper-2'),
    green: extractVar(extractBlock(tokensCss, "html[data-theme='dark'][data-palette='green']"), '--paper-2'),
    mono: extractVar(extractBlock(tokensCss, "html[data-theme='dark'][data-palette='mono']"), '--paper-2'),
  };

  for (const level of ['--h0', '--h1', '--h2', '--h3', '--h4']) {
    const lightColor = extractVar(lightHeat, level);
    for (const [palette, bg] of Object.entries(lightPaper)) {
      const ratio = contrastRatio(lightColor, bg);
      assert.ok(
        ratio >= 3,
        `light ${palette} ${level} (${lightColor}) vs --paper-2 (${bg}) contrast ${ratio.toFixed(2)}:1 is below 3:1`,
      );
    }

    const darkColor = extractVar(darkHeat, level);
    for (const [palette, bg] of Object.entries(darkPaper)) {
      const ratio = contrastRatio(darkColor, bg);
      assert.ok(
        ratio >= 3,
        `dark ${palette} ${level} (${darkColor}) vs --paper-2 (${bg}) contrast ${ratio.toFixed(2)}:1 is below 3:1`,
      );
    }
  }
});

test('Heatmap.astro provides accessible names, aria-hidden on decorative/inactive cells, focus styles, non-color cues, and 24px mobile targets', () => {
  assert.match(heatmapSource, /aria-label=\{label\}/, 'active day anchors must expose aria-label');
  assert.match(heatmapSource, /<span class="sr-only">\{label\}<\/span>/, 'active day anchors must include .sr-only text');
  assert.match(heatmapSource, /class:list=\{\['cell', 'l0', \{ future: c\.future \}\]\}\s+aria-hidden="true"/, 'inactive day spans must be aria-hidden');

  for (const lvl of ['l0', 'l1', 'l2', 'l3', 'l4']) {
    assert.match(
      heatmapSource,
      new RegExp(`<span class="cell ${lvl}" aria-hidden="true"\\s*/>`),
      `legend swatch ${lvl} must carry aria-hidden="true"`,
    );
  }
  assert.match(heatmapSource, /<span class="sr-only">\{t\.dailies\.legendSummary\}<\/span>/, 'legend must include screen-reader summary');
  assert.match(heatmapSource, /role="status"/, 'heatmap must include a live status readout');
  assert.match(zhSource, /legendSummary:/, 'zh i18n missing dailies.legendSummary');
  assert.match(enSource, /legendSummary:/, 'en i18n missing dailies.legendSummary');

  // Focus, reduced motion, non-color cues, scroll wrapper, and 24px target size
  assert.match(heatmapSource, /a\.cell:focus-visible\s*\{[\s\S]*outline:/, 'missing :focus-visible outline rule');
  assert.match(heatmapSource, /@media\s*\(prefers-reduced-motion:\s*reduce\)/, 'missing prefers-reduced-motion rule');
  assert.match(heatmapSource, /\.heat-scroll\s*\{[\s\S]*overflow-x:\s*auto;/, '.heat-scroll must use overflow-x: auto');
  assert.match(heatmapSource, /minmax\(24px,\s*1fr\)/, 'heatmap grid must enforce 24px minimum column width');
  assert.match(heatmapSource, /min-width:\s*24px;[\s\S]*min-height:\s*24px;/, 'heatmap cells must enforce 24x24px minimum target size');
  assert.match(heatmapSource, /\.cell\.l0\s*\{[\s\S]*border-style:\s*dotted;/, 'l0 missing non-color border cue');
  assert.match(heatmapSource, /\.cell\.l1\s*\{[\s\S]*radial-gradient/, 'l1 missing non-color dot cue');
  assert.match(heatmapSource, /\.cell\.l2\s*\{[\s\S]*repeating-linear-gradient/, 'l2 missing non-color hatch cue');
  assert.match(heatmapSource, /\.cell\.l3\s*\{[\s\S]*repeating-linear-gradient[\s\S]*repeating-linear-gradient/, 'l3 missing non-color cross-hatch cue');
  assert.match(heatmapSource, /\.cell\.l4\s*\{[\s\S]*box-shadow:\s*inset/, 'l4 missing non-color frame/ring cue');
});

test('mountHeatmap updates live status on focus and hover, preserves focus readout on mouseleave, and cleans up on dispose', () => {
  const dom = new JSDOM(`
    <div class="heat" data-heat-root>
      <a class="cell l1" href="/archive/#m2026-09" aria-label="2026-09-12 · 1 entry · view archive" data-readout="2026-09-12 · 1 entry">
        <span class="sr-only">2026-09-12 · 1 entry · view archive</span>
      </a>
      <a class="cell l2" href="/archive/#m2026-09" aria-label="2026-09-18 · 2 entries · view archive" data-readout="2026-09-18 · 2 entries">
        <span class="sr-only">2026-09-18 · 2 entries · view archive</span>
      </a>
      <p class="heat-status" role="status" aria-live="polite" data-heat-status></p>
    </div>
  `);
  const { window } = dom;
  const { document } = window;
  const dispose = mountHeatmap(document);
  try {
    const [first, second] = [...document.querySelectorAll('a.cell')];
    const status = document.querySelector('[data-heat-status]');
    assert.equal(status.textContent, '');

    first.focus();
    first.dispatchEvent(new window.FocusEvent('focus'));
    assert.equal(status.textContent, '2026-09-12 · 1 entry');

    second.dispatchEvent(new window.MouseEvent('mouseenter'));
    assert.equal(status.textContent, '2026-09-18 · 2 entries');

    // Leaving hover while first link still has focus restores focused link readout
    second.dispatchEvent(new window.MouseEvent('mouseleave'));
    assert.equal(status.textContent, '2026-09-12 · 1 entry');

    // Blurring to outside clears readout
    first.blur();
    first.dispatchEvent(new window.FocusEvent('blur', { relatedTarget: null }));
    assert.equal(status.textContent, '');

    // Dispose stops listening
    dispose();
    second.dispatchEvent(new window.MouseEvent('mouseenter'));
    assert.equal(status.textContent, '');
  } finally {
    dispose();
    window.close();
  }
});

test('mountHeatmap stays quiet when there are no active day links', () => {
  const dom = new JSDOM(`
    <div class="heat" data-heat-root>
      <span class="cell l0" aria-hidden="true"></span>
      <p class="heat-status" role="status" aria-live="polite" data-heat-status></p>
    </div>
  `);
  const dispose = mountHeatmap(dom.window.document);
  try {
    const status = dom.window.document.querySelector('[data-heat-status]');
    assert.equal(status.textContent, '');
  } finally {
    dispose();
    dom.window.close();
  }
});

test('built /dailies/index.html heatmap markup is accessible when dist exists', async (t) => {
  const distPath = new URL('../dist/dailies/index.html', import.meta.url);
  try {
    await access(distPath);
  } catch {
    t.skip('dist/dailies/index.html not built yet');
    return;
  }
  const html = await readFile(distPath, 'utf8');
  const dom = new JSDOM(html);
  try {
    const heat = dom.window.document.querySelector('.heat');
    assert.ok(heat, 'built /dailies/index.html missing .heat container');
    const anchors = [...heat.querySelectorAll('a.cell')];
    for (const anchor of anchors) {
      assert.ok(anchor.getAttribute('aria-label')?.trim().length > 0, 'heatmap anchor missing aria-label');
      assert.ok(anchor.querySelector('.sr-only')?.textContent?.trim().length > 0, 'heatmap anchor missing .sr-only text');
    }
    const spans = [...heat.querySelectorAll('span.cell')];
    assert.ok(spans.length >= 5, 'expected inactive day cells and legend swatches');
    for (const span of spans) {
      assert.equal(span.getAttribute('aria-hidden'), 'true', 'inactive/legend span.cell must have aria-hidden="true"');
    }
    assert.ok(heat.querySelector('[role="status"][data-heat-status]'), 'missing live status readout in built HTML');
  } finally {
    dom.window.close();
  }
});
