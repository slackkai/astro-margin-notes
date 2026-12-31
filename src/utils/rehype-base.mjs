import { prefixBase } from './base-path.mjs';

/** Also make Markdown links and uploaded images work on project Pages sites. */
export default function rehypeBase({ base = '/' } = {}) {
  return (tree) => {
    const walk = (node) => {
      if (node.properties) {
        for (const key of ['href', 'src', 'poster']) {
          const value = node.properties[key];
          if (typeof value === 'string') node.properties[key] = prefixBase(value, base);
        }
      }
      if (node.type === 'raw' && typeof node.value === 'string') {
        node.value = node.value.replace(
          /(\s(?:href|src|poster)\s*=\s*)(["'])([^"']*)\2/gi,
          (_, prefix, quote, url) => `${prefix}${quote}${prefixBase(url, base)}${quote}`,
        );
      }
      node.children?.forEach(walk);
    };
    walk(tree);
  };
}
