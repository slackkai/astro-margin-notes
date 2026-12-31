import path from 'node:path';

/** A URL that points next to the current file: no scheme, not rooted, not a fragment or query. */
export function isRelativeUrl(url) {
  return typeof url === 'string' && url !== '' && !/^[a-z][a-z0-9+.-]*:/i.test(url) &&
    !url.startsWith('/') && !url.startsWith('#') && !url.startsWith('?');
}

/**
 * Directory of a content file relative to src/content, e.g. "projects/arm-grasp" or "dailies".
 * Returns undefined for files outside src/content, whose relative URLs are then left alone.
 */
export function contentDir(filePath) {
  if (!filePath) return undefined;
  const file = String(filePath).replace(/\\/g, '/');
  const marker = '/src/content/';
  const index = file.lastIndexOf(marker);
  const rel = index >= 0 ? file.slice(index + marker.length) : file.startsWith('src/content/') ? file.slice('src/content/'.length) : undefined;
  return rel === undefined ? undefined : rel.split('/').slice(0, -1).join('/');
}

/**
 * Turn a file-relative URL into a site-rooted one. Attachments are published at the same path
 * they have under src/content, so "./attachments/a.webp" in projects/arm/index.md becomes
 * "/projects/arm/attachments/a.webp". Links to Markdown files become page URLs.
 */
export function resolveContentUrl(url, dir) {
  if (dir === undefined || !isRelativeUrl(url)) return url;
  const [, pathPart, suffix] = url.match(/^([^?#]*)(.*)$/);
  let pathname = path.posix.normalize('/' + (dir ? dir + '/' : '') + pathPart);
  // Markdown inside attachments is a downloadable source, not a collection route.
  if (!pathname.split('/').includes('attachments')) {
    pathname = pathname.replace(/\/index\.mdx?$/, '/').replace(/\.mdx?$/, '/');
  }
  return pathname + suffix;
}

/** Rewrite every candidate URL inside an HTML srcset attribute. */
export function rewriteSrcset(srcset, mapUrl) {
  if (typeof srcset !== 'string' || !srcset.trim() || /^\s*data:/i.test(srcset)) return srcset;
  return srcset.split(',').map((part) => {
    const match = part.match(/^(\s*)(\S+)([\s\S]*)$/);
    return match ? `${match[1]}${mapUrl(match[2])}${match[3]}` : part;
  }).join(',');
}

/** Rewrite relative src/href/poster/srcset attributes in raw HTML (snippets and inline HTML in Markdown). */
export function rewriteHtmlUrls(html, dir) {
  if (dir === undefined) return html;
  return html
    .replace(/(\s(?:src|href|poster)\s*=\s*)(["'])([^"']*)\2/gi, (_match, prefix, quote, url) => `${prefix}${quote}${resolveContentUrl(url, dir)}${quote}`)
    .replace(/(\ssrcset\s*=\s*)(["'])([^"']*)\2/gi, (_match, prefix, quote, value) => `${prefix}${quote}${rewriteSrcset(value, url => resolveContentUrl(url, dir))}${quote}`);
}
