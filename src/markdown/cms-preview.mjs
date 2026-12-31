/**
 * Browser entry for the CMS preview (bundled by scripts/prepare-cms.mjs into
 * public/admin/vendor/notebook-markdown.js). It runs the same remark/rehype pipeline as
 * astro.config.mjs, so math, footnote margin notes, quote sources and every directive preview
 * like the published page. Relative URLs are left alone: public/admin/previews.js resolves them
 * through the CMS so unsaved uploads show too. The result is sanitised because the preview
 * frame shares the admin origin (and its GitHub token).
 */
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkSmartypants from 'remark-smartypants';
import remarkMath from 'remark-math';
import remarkDirective from 'remark-directive';
import remarkRehype from 'remark-rehype';
import rehypeKatex from 'rehype-katex';
import rehypeNotes from './rehype-notes.mjs';
import rehypeRaw from 'rehype-raw';
import rehypeStringify from 'rehype-stringify';
import DOMPurify from 'dompurify';
import remarkNotebook from './remark-notebook.mjs';
import remarkDirectives from './remark-directives.mjs';
import { el, text, walk } from './directives.mjs';
import { t } from '../i18n';
import { config } from '../config';
import { localizeCms } from '../i18n/cms.mjs';
export const localizeEditor = value => localizeCms(value,config.lang);
export const previewLabels = {sections:Object.fromEntries(Object.entries(config.sections).map(([key,value])=>[key,value.label])),labels:{...t.projects.status,...t.library.types,...t.library.status,...t.academic.kinds},ui:{untitled:t.home.untitled,updated:t.common.updated,draft:config.lang==='zh'?'草稿':'Draft',commentsOff:config.lang==='zh'?'评论关闭':'Comments off',reviewed:config.lang==='zh'?'资源核验':'Reviewed',empty:config.lang==='zh'?'正文尚未填写，在左侧开始写作即可实时预览。':'Start writing on the left to preview your content.',links:config.lang==='zh'?'相关链接':'Related links',done:t.library.status.done}};
import { mountNotes } from '../scripts/notes.mjs';
export function enhance(root) { return root ? mountNotes(root, root.ownerDocument.defaultView, {read:t.md.readNote,expand:t.md.note}) : () => {}; }

export async function highlight(root) {
  if (!root?.querySelector('pre > code')) return;
  const code = await import('./cms-code.mjs');
  await code.highlight(root);
}

/** ::embed{snippet=…} reads a file at build time; the preview shows where it will appear. */
function remarkSnippetPlaceholder() {
  const en = config.lang === 'en';
  return tree => walk(tree, node => {
    if (node.type !== 'leafDirective' || node.name !== 'embed' || !node.attributes?.snippet) return;
    Object.assign(node, el('div', { className: ['cms-snippet'] }, [
      text(en ? `HTML snippet ${node.attributes.snippet} · shown after publishing` : `HTML 片段 ${node.attributes.snippet} · 发布后显示`),
    ]));
  });
}

/** Embedded documents must never execute on the admin origin; replace iframes before serialization. */
function rehypePreviewSafe() {
  const en = config.lang === 'en';
  return tree => walk(tree, node => {
    if (node.type !== 'element') return;
    if (node.tagName === 'iframe') {
      const src = String(node.properties?.src ?? '');
      node.tagName = 'div';
      node.properties = { className: ['cms-snippet'] };
      node.children = [text(en ? `Embedded page ${src} · shown after publishing` : `嵌入页面 ${src} · 发布后显示`)];
    } else if (node.tagName === 'a' && node.properties?.target === '_blank') {
      node.properties.rel = ['noopener', 'noreferrer'];
    }
  });
}

const processor = unified()
  .use(remarkParse)
  .use(remarkGfm)
  .use(remarkSmartypants)
  .use(remarkMath)
  .use(remarkDirective)
  .use(remarkSnippetPlaceholder)
  .use(remarkNotebook, { labels: t.md })
  .use(remarkDirectives, { labels: t.md, warn: () => {} })
  .use(remarkRehype, { allowDangerousHtml: true })
  .use(rehypeKatex)
  .use(rehypeNotes)
  .use(rehypeRaw)
  .use(rehypePreviewSafe)
  .use(rehypeStringify);

const PURIFY = {
  ADD_ATTR: ['target', 'allow', 'allowfullscreen', 'loading', 'playsinline', 'autoplay', 'muted', 'loop'],
  FORBID_TAGS: ['iframe'],
  FORBID_ATTR: ['srcdoc'],
};

/** Markdown body → sanitised HTML string. */
export function render(markdown) {
  try {
    return DOMPurify.sanitize(String(processor.processSync(String(markdown ?? ''))), PURIFY);
  } catch (error) {
    const pre = document.createElement('pre');
    pre.className = 'cms-render-error';
    const prefix = config.lang === 'en' ? 'Preview render failed: ' : '预览渲染失败：';
    pre.textContent = `${prefix}${error?.message ?? error}`;
    return pre.outerHTML;
  }
}
