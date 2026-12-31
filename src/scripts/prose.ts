/**
 * Interactive bits of the Markdown extensions (docs/SYNTAX.md):
 *   - ::video{youtube=…|bilibili=…} renders a facade; the player loads only after a click
 *   - ::embed{page=…} iframes are same-origin, so they get the site's colour tokens and theme
 *     attributes and grow to the height of their content unless a height was given
 *   - code blocks get a language tag that turns into a copy button on hover
 */
import { mountNotes } from './notes.mjs';
import { mountImages } from './images.mjs';
import { fitEmbed, mountEmbed } from './embeds.mjs';
let disposeNotes: (() => void) | undefined;
let disposeImages: (() => void) | undefined;

const TOKENS = [
  '--paper', '--paper-2', '--erased', '--pencil', '--pencil-60', '--pencil-45', '--pencil-25', '--pencil-12',
  '--marker', '--pen', '--postit', '--postit-2', '--postit-3', '--tape', '--font-body', '--font-mono',
  '--shadow-soft', '--shadow-hand', '--shadow-hand-sm', '--radius-wobble', '--radius-wobble-sm', '--radius-pill',
];

const ALLOWED_VIDEO_HOSTS = new Set(['www.youtube-nocookie.com', 'player.bilibili.com']);

function loadFacade(link: HTMLAnchorElement) {
  const src = link.dataset.embed;
  if (!src) return;
  try {
    const parsed = new URL(src);
    if (parsed.protocol !== 'https:' || !ALLOWED_VIDEO_HOSTS.has(parsed.hostname)) return;
  } catch {
    return;
  }
  const frame = document.createElement('iframe');
  frame.src = src;
  frame.allow = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen';
  frame.allowFullscreen = true;
  frame.referrerPolicy = 'strict-origin-when-cross-origin';
  frame.title = link.textContent?.trim() || 'video';
  link.replaceWith(frame);
}

function syncTheme(frame: HTMLIFrameElement) {
  const root = frame.contentDocument?.documentElement;
  if (!root) return;
  const style = getComputedStyle(document.documentElement);
  for (const name of TOKENS) root.style.setProperty(name, style.getPropertyValue(name));
  for (const name of ['data-theme', 'data-palette']) {
    const value = document.documentElement.getAttribute(name);
    if (value) root.setAttribute(name, value);
  }
}

function fit(frame: HTMLIFrameElement) { fitEmbed(frame,window); }

function attach(frame: HTMLIFrameElement, signal: AbortSignal) {
  if (frame.dataset.bound) return;
  frame.dataset.bound = '1';
  const disposeEmbed = mountEmbed(frame,window);
  frame.addEventListener('embed:resize',()=>fit(frame),{signal});
  let observer: ResizeObserver | undefined;
  const ready = () => {
    observer?.disconnect();
    // 自动高度模式不需要滚动条：让它根本不出现，切断「滚动条宽度 ⇄ 内容高度」的反馈回路。
    // fitEmbed selects scrolling only when the content exceeds the viewport cap.
    syncTheme(frame);
    fit(frame);
    const body = frame.contentDocument?.body;
    if (body && !frame.dataset.fixed && 'ResizeObserver' in window) {
      observer = new ResizeObserver(() => fit(frame));
      observer.observe(body);
    }
  };
  frame.addEventListener('load', ready, { signal });
  signal.addEventListener('abort', () => {
    observer?.disconnect();
    disposeEmbed();
    delete frame.dataset.bound;
  }, { once: true });
  const doc = frame.contentDocument;
  if (doc && doc.readyState === 'complete' && doc.location.href !== 'about:blank') ready();
}

const COPY = { copy: 'Copy', done: 'Copied' };

function languageName(lang: string | undefined) {
  return lang || 'plain';
}

async function copyText(text: string) {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text);
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.cssText = 'position:fixed;opacity:0';
  document.body.append(area);
  area.select();
  const ok = document.execCommand('copy');
  area.remove();
  if (!ok) throw new Error('copy failed');
}

function addCopyButton(pre: HTMLPreElement) {
  if (pre.querySelector(':scope > .code-copy')) return;
  const copyLabel = document.body.dataset.codeCopyLabel || COPY.copy;
  const copiedLabel = document.body.dataset.codeCopiedLabel || COPY.done;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'code-copy';
  button.setAttribute('aria-label', copyLabel);
  // 所有文字叠在同一格里，胶带宽度固定为最长的那个，切换时不会伸缩
  const label = (cls: string, text: string) => {
    const span = document.createElement('span');
    span.className = cls;
    span.textContent = text;
    return span;
  };
  button.append(
    label('code-copy-lang', languageName(pre.dataset.language)),
    label('code-copy-copy', copyLabel),
    label('code-copy-done', copiedLabel),
    label('code-copy-fail', document.body.dataset.copyFailed || 'Failed'),
  );
  let timer: number | undefined;
  button.addEventListener('click', async () => {
    const code = pre.querySelector('code') ?? pre;
    const clone = code.cloneNode(true) as HTMLElement;
    clone.querySelectorAll('.code-copy').forEach((el) => el.remove());
    try {
      await copyText((clone.textContent ?? '').replace(/\s+$/, ''));
      button.dataset.state = 'done';
    } catch {
      button.dataset.state = 'fail';
    }
    window.clearTimeout(timer);
    timer = window.setTimeout(() => delete button.dataset.state, 1600);
  });
  pre.prepend(button);
}

let lifecycle: AbortController | undefined;
function teardown() {
  lifecycle?.abort();
  disposeNotes?.();
  disposeImages?.();
  delete document.body?.dataset.proseBound;
}
function init() {
  if (document.body?.dataset.proseBound) return;
  teardown();
  if (document.body) document.body.dataset.proseBound = '1';
  const root = document.querySelector<HTMLElement>('main');
  disposeNotes = root ? mountNotes(root, window) : undefined;
  disposeImages = root ? mountImages(root, window) : undefined;
  lifecycle = new AbortController();
  const { signal } = lifecycle;
  document.querySelectorAll<HTMLIFrameElement>('iframe.embed-page').forEach(frame => attach(frame, signal));
  if (document.body?.dataset.codeCopy !== 'false') document.querySelectorAll<HTMLPreElement>('.prose pre').forEach(addCopyButton);
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    document.querySelectorAll<HTMLVideoElement>('video[autoplay]').forEach(video => { video.autoplay = false; video.pause?.(); });
  }
}

document.addEventListener('click', (event) => {
  const link = (event.target as Element | null)?.closest?.('a.media-facade');
  if (!(link instanceof HTMLAnchorElement)) return;
  event.preventDefault();
  loadFacade(link);
});
new MutationObserver(() => document.querySelectorAll<HTMLIFrameElement>('iframe.embed-page').forEach(syncTheme))
  .observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-palette'] });
init();
document.addEventListener('astro:page-load', init);
document.addEventListener('astro:before-swap', teardown);
