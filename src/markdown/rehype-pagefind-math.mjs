/**
 * Mark duplicate KaTeX visual trees (.katex-html) and raw TeX <annotation>
 * nodes with data-pagefind-ignore so Pagefind indexes each equation once
 * via its MathML representation.
 */
function hasClass(node, name) {
  const cls = node.properties?.className;
  if (Array.isArray(cls)) return cls.includes(name);
  if (typeof cls === 'string') return cls.split(/\s+/).includes(name);
  return false;
}

export default function rehypePagefindMath() {
  return (tree) => {
    const visit = (node) => {
      if (node.type === 'element' && (node.tagName === 'annotation' || hasClass(node, 'katex-html'))) {
        node.properties ??= {};
        node.properties.dataPagefindIgnore = '';
      }
      node.children?.forEach(visit);
    };
    visit(tree);
  };
}
