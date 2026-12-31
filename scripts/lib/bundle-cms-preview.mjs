import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { dirname } from 'node:path';

/**
 * The site's own remark/rehype pipeline for the preview iframe (src/markdown/cms-preview.mjs).
 * Build-time-only imports are replaced: KaTeX comes from the vendored global, file access is
 * never reached without a file path, and only the interface language is taken from config.ts.
 */
export async function bundlePreviewRenderer(outfile = 'public/admin/vendor/notebook-markdown.js', langOverride) {
  const theme = JSON.parse(await readFile(new URL('../../src/data/theme.json', import.meta.url), 'utf8'));
  const effectiveTheme = langOverride ? { ...theme, lang: langOverride } : theme;
  const stubs = {
    katex: 'export default { renderToString: (...args) => globalThis.katex.renderToString(...args) };',
    'node:fs': 'const unavailable = () => { throw new Error("No file access in the CMS preview"); };\nexport const readFileSync = unavailable;\nexport const realpathSync = unavailable;',
    'node:path': 'const unavailable = () => { throw new Error("No file paths in the CMS preview"); };\nexport default { resolve: unavailable, join: unavailable, dirname: unavailable, isAbsolute: unavailable, extname: unavailable, sep: "/", posix: { normalize: unavailable } };',
    theme: `export default ${JSON.stringify(effectiveTheme)};`,
  };
  await build({
    entryPoints: ['src/markdown/cms-preview.mjs'],
    outfile,
    bundle: true, format: 'iife', globalName: 'NotebookMarkdown', minify: true, target: 'es2022',
    legalComments: 'none', logLevel: 'warning',
    plugins: [{
      name: 'cms-preview-stubs',
      setup(b) {
        b.onResolve({ filter: /^\.\/cms-code\.mjs$/ }, () => ({ path: './notebook-code.js', external: true }));
        b.onResolve({ filter: /^(katex|node:fs|node:path)$/ }, args => ({ path: args.path, namespace: 'stub' }));
        if (langOverride) b.onResolve({ filter: /^\.\/data\/theme\.json$/ }, () => ({ path: 'theme', namespace: 'stub' }));
        b.onLoad({ filter: /.*/, namespace: 'stub' }, args => ({ contents: stubs[args.path], loader: 'js' }));
      },
    }],
  });
  await build({
    entryPoints: { 'notebook-code': 'src/markdown/cms-code.mjs' }, outdir: dirname(outfile),
    bundle: true, format: 'esm', splitting: true, chunkNames: 'code/[name]-[hash]',
    minify: true, target: 'es2022', legalComments: 'none', logLevel: 'warning',
  });
}

