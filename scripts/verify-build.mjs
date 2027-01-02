import { readdir, readFile, stat } from 'node:fs/promises';
import { resolve, join, relative, sep } from 'node:path';
import { parse } from 'parse5';
import { themeSchema, sectionKeys } from '../src/utils/theme.mjs';

const root = resolve('dist');
const base = (process.env.BASE_PATH || '/').replace(/\/$/, '');
const settings = JSON.parse(await readFile(new URL('../src/data/site.json', import.meta.url), 'utf8'));
const site = new URL(process.env.SITE_URL || settings.url);
const errors = [];
const pages = new Map();
const ignoredSearchClasses = new Set(['post-meta', 'series', 'toc', 'note-ref', 'katex-html']);
async function walk(dir) {
  for (const item of await readdir(dir, { withFileTypes: true })) {
    const file = join(dir, item.name);
    if (item.isDirectory()) await walk(file);
    else if (item.name.endsWith('.html')) {
      const rel = relative(root, file).split(sep).join('/');
      const pathname = '/' + rel.replace(/index\.html$/, '');
      const html = await readFile(file, 'utf8');
      const doc = parse(html);
      const links = [], ids = new Set();
      let hasPagefindBody = false;
      const visit = (node, inSearchBody = false, ignored = false) => {
        const attrs = Object.fromEntries((node.attrs || []).map(a => [a.name, a.value]));
        const nextIgnored = ignored || Object.hasOwn(attrs, 'data-pagefind-ignore');
        const nextInBody = inSearchBody || Object.hasOwn(attrs, 'data-pagefind-body');
        if (Object.hasOwn(attrs, 'data-pagefind-body')) hasPagefindBody = true;
        if (nextInBody && !nextIgnored && node.tagName) {
          if (node.tagName === 'annotation') {
            errors.push(`${pathname}: unignored <annotation> inside data-pagefind-body`);
          } else if (attrs.class) {
            for (const cls of attrs.class.trim().split(/\s+/)) {
              if (ignoredSearchClasses.has(cls)) {
                errors.push(`${pathname}: unignored .${cls} inside data-pagefind-body`);
              }
            }
          }
        }
        if (attrs.id) ids.add(attrs.id);
        for (const key of ['href', 'src', 'poster']) if (attrs[key]) links.push(attrs[key]);
        if (attrs.srcset && !/^\s*data:/i.test(attrs.srcset)) {
          for (const part of attrs.srcset.split(',')) {
            const candidate = part.trim().split(/\s+/)[0];
            if (candidate) links.push(candidate);
          }
        }
        for (const child of node.childNodes || []) visit(child, nextInBody, nextIgnored);
      };
      visit(doc);
      pages.set(file, { pathname, links, ids, hasPagefindBody });
      if (/\/(?:drafts|lab)\//.test(pathname)) errors.push(`Development-only route leaked: ${pathname}`);
    }
  }
}
await walk(root);
let count = 0;
for (const { pathname, links } of pages.values()) {
  for (const link of links) {
    if (/^(?:mailto:|tel:|data:|javascript:)/i.test(link)) continue;
    const url = new URL(link, new URL(base + pathname, site));
    if (url.origin !== site.origin) continue;
    count++;
    if (base && !url.pathname.startsWith(base + '/') && url.pathname !== base) {
      errors.push(`${pathname}: missing base in ${link}`); continue;
    }
    let local;
    try { local = decodeURIComponent(url.pathname.slice(base.length)); } catch { errors.push(`${pathname}: invalid URI in ${link}`); continue; }
    let target = resolve(root, '.' + local);
    if (target !== root && !target.startsWith(root + sep)) { errors.push(`Escaping URL: ${link}`); continue; }
    try {
      if ((await stat(target)).isDirectory()) target = join(target, 'index.html');
      await stat(target);
    } catch { errors.push(`${pathname}: missing target ${link}`); continue; }
    if (url.hash && pages.has(target)) {
      let anchor;
      try { anchor = decodeURIComponent(url.hash.slice(1)); } catch { errors.push(`${pathname}: invalid anchor in ${link}`); continue; }
      if (!pages.get(target).ids.has(anchor)) errors.push(`${pathname}: missing anchor ${link}`);
    }
  }
}
const theme = themeSchema.parse(JSON.parse(await readFile(new URL('../src/data/theme.json',import.meta.url),'utf8')));
const cms = theme.features.cms ? JSON.parse(await readFile(join(root, 'admin/config.yml'), 'utf8')) : null;
// The iframe fetches these styles separately, so HTML-link checks do not cover them.
for (const palette of ['blue', 'classic', 'green', 'mono']) for (const mode of ['light', 'dark']) {
  const file = `giscus/${palette}-${mode}.css`;
  const css = await readFile(join(root, file), 'utf8');
  for (const [, asset] of css.matchAll(/url\(["']?([^"')]+)["']?\)/g)) {
    if (asset.startsWith('data:')) continue;
    const url = new URL(asset, new URL(`${base}/${file}`, site));
    if (url.origin !== site.origin) continue;
    if (base && !url.pathname.startsWith(base + '/')) { errors.push(`${file}: missing base in ${asset}`); continue; }
    const target = resolve(root, '.' + decodeURIComponent(url.pathname.slice(base.length)));
    if (!target.startsWith(root + sep)) { errors.push(`${file}: escaping font path`); continue; }
    await stat(target).catch(() => errors.push(`${file}: missing font ${asset}`));
  }
}
if (cms && (!cms.backend.repo || cms.collections.length !== 1 + sectionKeys.filter(key=>theme.sections[key].enabled).length)) errors.push('CMS configuration missing collections/repository');
if (cms && !cms.media_libraries?.default?.config?.transformations?.raster_image) errors.push('CMS upload optimization missing');
for (const name of cms ? ['admin/index.html', 'admin/components.js', 'admin/previews.js', 'admin/preview.css', 'admin/vendor/wenkai/lxgwwenkaiscreen.css', 'admin/vendor/sveltia-cms.js', 'admin/vendor/katex.min.js', 'admin/vendor/notebook-markdown.js', 'admin/vendor/notebook-code.js'] : []) {
  await stat(join(root, name)).catch(() => errors.push(`CMS asset missing: ${name}`));
}
if (theme.features.search) await stat(join(root, 'pagefind/pagefind.js')).catch(() => errors.push('Search index missing: pagefind/pagefind.js'));
const enabledSections = sectionKeys.filter(key => theme.sections[key].enabled);
for (const name of ['rss.xml', 'sitemap-0.xml', ...enabledSections.map(s => `${s}/rss.xml`)]) {
  const xml = await readFile(join(root, name), 'utf8').catch(() => { errors.push(`Missing XML output: ${name}`); return ''; });
  if (base && xml) {
    for (const sec of enabledSections) {
      if (xml.includes(`${site.origin}/${sec}/`)) errors.push(`${name}: missing deployment base for /${sec}/`);
    }
  }
}
const feed = await readFile(join(root, 'rss.xml'), 'utf8');
if (feed.includes('<item>') && !feed.includes('<content:encoded>')) errors.push('rss.xml: full-text content missing');
// Full-text bodies are entity-escaped; every internal href/src/poster/srcset must already be absolute.
if (/(?:href|src|poster|srcset)=&quot;(?:\/(?!\/)|\.\.?\/)/.test(feed)) errors.push('rss.xml: relative URL inside full-text content');
if (!(await readFile(join(root, 'about/index.html'), 'utf8')).includes('about-text')) errors.push('about page missing intro');
if (!pages.get(join(root, 'about', 'index.html'))?.hasPagefindBody) errors.push('about/index.html missing data-pagefind-body');
if (errors.length) {
  console.error(errors.join('\n')); process.exitCode = 1;
} else console.log(`Verified ${pages.size} HTML pages, ${count} local links/assets, RSS, sitemap and CMS configuration (base: ${base || '/'}).`);
