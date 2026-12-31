import { prefixBase } from './base-path.mjs';
import { rewriteSrcset } from './content-urls.mjs';

function prefixHtmlBase(html, base) {
  return html
    .replace(/(\s(?:src|href|poster)\s*=\s*)(["'])([^"']*)\2/gi, (_match, prefix, quote, url) => `${prefix}${quote}${prefixBase(url, base)}${quote}`)
    .replace(/(\ssrcset\s*=\s*)(["'])([^"']*)\2/gi, (_match, prefix, quote, value) => `${prefix}${quote}${rewriteSrcset(value, url => prefixBase(url, base))}${quote}`);
}

/** Also make Markdown links, raw HTML snippets/pictures and uploaded images work on project Pages sites. */
export default function rehypeBase({ base = '/' } = {}) {
  return (tree) => {
    const walk = (node) => {
      if ((node.type === 'raw' || node.type === 'html') && typeof node.value === 'string') {
        node.value = prefixHtmlBase(node.value, base);
      }
      if (node.properties) {
        for (const key of ['href', 'src', 'poster']) {
          const value = node.properties[key];
          if (typeof value === 'string') node.properties[key] = prefixBase(value, base);
        }
        for (const key of ['srcSet', 'srcset']) {
          const value = node.properties[key];
          if (typeof value === 'string') node.properties[key] = rewriteSrcset(value, url => prefixBase(url, base));
          else if (Array.isArray(value)) node.properties[key] = value.map(item => typeof item === 'string' ? rewriteSrcset(item, url => prefixBase(url, base)) : item);
        }
      }
      if (Array.isArray(node.attributes)) {
        for (const attr of node.attributes) {
          if (!attr || attr.type !== 'mdxJsxAttribute' || typeof attr.value !== 'string') continue;
          if (['href', 'src', 'poster'].includes(attr.name)) attr.value = prefixBase(attr.value, base);
          else if (attr.name === 'srcset' || attr.name === 'srcSet') attr.value = rewriteSrcset(attr.value, url => prefixBase(url, base));
        }
      }
      node.children?.forEach(walk);
    };
    walk(tree);
  };
}
