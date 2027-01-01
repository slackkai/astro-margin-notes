import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';

const HERO_PATH = new URL('../src/components/Hero.astro', import.meta.url);
const NOT_FOUND_PATH = new URL('../src/pages/404.astro', import.meta.url);
const ZH_PATH = new URL('../src/i18n/zh.ts', import.meta.url);
const EN_PATH = new URL('../src/i18n/en.ts', import.meta.url);

async function compileHeroScript() {
  const source = await readFile(HERO_PATH, 'utf8');
  const match = source.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(match, 'Hero.astro must contain an inline <script> block');
  const result = await build({
    stdin: { contents: match[1], loader: 'ts' },
    bundle: true,
    write: false,
    format: 'iife',
  });
  return result.outputFiles[0].text;
}

function createHeroDom({ idle = true, reducedMotion = false, initialPaused = null, throwStorage = false } = {}) {
  const html = `<!doctype html>
    <div class="arm-stage">
      <svg class="arm" id="arm-svg" viewBox="0 0 400 300" aria-hidden="true" ${idle ? 'data-idle="1"' : ''}>
        <g class="links">
          <line id="arm-l1" x1="80" y1="252" x2="80" y2="170" />
          <line id="arm-l2" x1="80" y1="170" x2="150" y2="120" />
          <line id="arm-l3" x1="150" y1="120" x2="200" y2="120" />
          <circle id="arm-j1" cx="80" cy="170" r="6" />
          <circle id="arm-j2" cx="150" cy="120" r="6" />
        </g>
        <g id="arm-gripper" transform="translate(200 120) rotate(0)"></g>
        <g id="arm-target" transform="translate(-100 -100)"></g>
      </svg>
      ${idle ? '<button type="button" class="arm-toggle" id="arm-pause" aria-label="Pause arm animation" aria-pressed="false"></button>' : ''}
    </div>`;

  const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://example.org/' });
  const { window } = dom;

  window.matchMedia = (query) => ({
    matches: query.includes('prefers-reduced-motion') ? reducedMotion : false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
  });

  window.IntersectionObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };

  Object.defineProperty(window.document, 'hidden', {
    configurable: true,
    value: false,
  });

  let nextId = 1;
  const scheduled = new Map();
  const cancelled = [];
  window.requestAnimationFrame = (cb) => {
    const id = nextId++;
    scheduled.set(id, cb);
    return id;
  };
  window.cancelAnimationFrame = (id) => {
    cancelled.push(id);
    scheduled.delete(id);
  };

  if (throwStorage) {
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('SecurityError: storage disabled');
      },
    });
  } else if (initialPaused !== null) {
    window.localStorage.setItem('arm-paused', initialPaused);
  }

  return { dom, window, scheduled, cancelled };
}

test('hero pause toggle markup and i18n keys are defined', async () => {
  const [heroSource, zhSource, enSource] = await Promise.all([
    readFile(HERO_PATH, 'utf8'),
    readFile(ZH_PATH, 'utf8'),
    readFile(EN_PATH, 'utf8'),
  ]);

  assert.match(zhSource, /pauseArm:\s*'[^']+'/);
  assert.match(enSource, /pauseArm:\s*'[^']+'/);
  assert.match(heroSource, /armIdle\s*&&\s*\([\s\S]*?<button[\s\S]*?type="button"[\s\S]*?id="arm-pause"/);
  assert.match(heroSource, /aria-label=\{t\.home\.pauseArm\}/);
  assert.match(heroSource, /aria-pressed="false"/);
  assert.doesNotMatch(heroSource, /\.arm-toggle[^{]*\{[^}]*outline:\s*(none|0)/);
});

test('hero arm pause toggle cancels and restarts rAF, persists preference, and handles navigation', async () => {
  const code = await compileHeroScript();
  const { window, scheduled, cancelled } = createHeroDom();
  try {
    window.eval(code);
    const btn = window.document.getElementById('arm-pause');
    const svg = window.document.getElementById('arm-svg');

    assert.equal(btn.getAttribute('aria-pressed'), 'false');
    assert.equal(scheduled.size, 1, 'idle animation starts with one scheduled frame');

    // Run a few frames to move the arm slightly, then pause
    const [firstId, firstCb] = [...scheduled.entries()][0];
    scheduled.delete(firstId);
    firstCb(window.performance.now() + 3000);
    assert.equal(scheduled.size, 1);

    const gripperBeforePause = window.document.getElementById('arm-gripper').getAttribute('transform');

    // Duplicate astro:page-load should not bind a second click listener
    window.document.dispatchEvent(new window.Event('astro:page-load'));
    assert.equal(svg.dataset.bound, '1');

    // Pause
    btn.click();
    assert.equal(btn.getAttribute('aria-pressed'), 'true');
    assert.equal(window.localStorage.getItem('arm-paused'), '1');
    assert.equal(scheduled.size, 0, 'pausing cancels the active requestAnimationFrame');
    assert.ok(cancelled.length >= 1);
    assert.equal(window.document.getElementById('arm-gripper').getAttribute('transform'), gripperBeforePause);

    // Resume from current pose
    btn.click();
    assert.equal(btn.getAttribute('aria-pressed'), 'false');
    assert.equal(window.localStorage.getItem('arm-paused'), '0');
    assert.equal(scheduled.size, 1, 'resuming schedules requestAnimationFrame again');

    // View Transitions swap cancels active rAF
    window.document.dispatchEvent(new window.Event('astro:before-swap'));
    assert.equal(scheduled.size, 0, 'astro:before-swap cancels active requestAnimationFrame');
  } finally {
    window.close();
  }
});

test('hero arm honors saved paused state, localStorage fallback, and prefers-reduced-motion', async () => {
  const code = await compileHeroScript();

  // Saved paused preference
  {
    const { window, scheduled } = createHeroDom({ initialPaused: '1' });
    try {
      window.eval(code);
      const btn = window.document.getElementById('arm-pause');
      assert.equal(btn.getAttribute('aria-pressed'), 'true');
      assert.equal(scheduled.size, 0, 'saved paused preference must not start rAF');
    } finally {
      window.close();
    }
  }

  // Disabled localStorage fallback
  {
    const { window, scheduled } = createHeroDom({ throwStorage: true });
    try {
      window.eval(code);
      const btn = window.document.getElementById('arm-pause');
      assert.equal(btn.getAttribute('aria-pressed'), 'false');
      assert.equal(scheduled.size, 1);

      btn.click();
      assert.equal(btn.getAttribute('aria-pressed'), 'true');
      assert.equal(scheduled.size, 0);

      btn.click();
      assert.equal(btn.getAttribute('aria-pressed'), 'false');
      assert.equal(scheduled.size, 1);
    } finally {
      window.close();
    }
  }

  // prefers-reduced-motion: reduce hides toggle and does not animate
  {
    const { window, scheduled } = createHeroDom({ reducedMotion: true });
    try {
      window.eval(code);
      const btn = window.document.getElementById('arm-pause');
      assert.equal(btn.hidden, true, 'toggle must be hidden when prefers-reduced-motion matches');
      assert.equal(scheduled.size, 0, 'no rAF when prefers-reduced-motion matches');
    } finally {
      window.close();
    }
  }
});

test('404 robot animations use finite iteration counts totaling under 5 seconds', async () => {
  const source = await readFile(NOT_FOUND_PATH, 'utf8');
  const styleMatch = source.match(/<style>([\s\S]*?)<\/style>/);
  assert.ok(styleMatch, '404.astro must contain a <style> block');
  const css = styleMatch[1];

  assert.doesNotMatch(css, /\binfinite\b/, '404.astro must not contain infinite CSS animations');

  const expected = [
    { selector: '.body', duration: 2.2, iterations: 2 },
    { selector: '.wheel', duration: 1.6, iterations: 3 },
    { selector: '.lamp', duration: 1.2, iterations: 4 },
    { selector: '.q', duration: 2.2, iterations: 2 },
  ];

  for (const { selector, duration, iterations } of expected) {
    const escaped = selector.replace('.', '\\.');
    const rule = css.match(new RegExp(`${escaped}\\s*\\{([^}]+)\\}`));
    assert.ok(rule, `Expected CSS rule for ${selector}`);
    const anim = rule[1].match(/animation:\s*([^;]+);/);
    assert.ok(anim, `Expected animation shorthand on ${selector}`);
    const durMatch = anim[1].match(/(\d+(?:\.\d+)?)s/);
    assert.ok(durMatch, `Expected duration in seconds on ${selector}`);
    const iterMatch = anim[1].match(/\s(\d+)(?:\s|$)/);
    assert.ok(iterMatch, `Expected finite iteration count on ${selector}`);

    const parsedDur = Number(durMatch[1]);
    const parsedIter = Number(iterMatch[1]);
    assert.equal(parsedDur, duration, `${selector} duration should be ${duration}s`);
    assert.equal(parsedIter, iterations, `${selector} iteration count should be ${iterations}`);
    assert.ok(parsedDur * parsedIter <= 5, `${selector} total animation duration (${parsedDur * parsedIter}s) must be <= 5s`);
  }
});
