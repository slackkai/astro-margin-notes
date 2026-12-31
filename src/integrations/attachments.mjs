/**
 * Attachments live next to the Markdown that uses them and are published at the same path:
 *   src/content/projects/arm/attachments/demo/index.html  →  /projects/arm/attachments/demo/
 * The dev server streams them straight from src/content; the build copies them into dist.
 * Attachments of a draft entry (a folder whose index.md has draft: true) are not published.
 */
import { createReadStream } from 'node:fs';
import { cp, readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream';
import { fileURLToPath } from 'node:url';

export const ATTACHMENTS = 'attachments';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.json': 'application/json', '.jsonl': 'application/x-ndjson; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8', '.py': 'text/x-python; charset=utf-8',
  '.yaml': 'text/yaml; charset=utf-8', '.yml': 'text/yaml; charset=utf-8', '.vtt': 'text/vtt; charset=utf-8',
  '.csv': 'text/csv', '.xml': 'application/xml', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.gif': 'image/gif', '.avif': 'image/avif', '.ico': 'image/x-icon', '.mp4': 'video/mp4', '.webm': 'video/webm',
  '.mov': 'video/quicktime', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.pdf': 'application/pdf',
  '.zip': 'application/zip', '.wasm': 'application/wasm', '.woff': 'font/woff', '.woff2': 'font/woff2',
  '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.stl': 'model/stl',
};

/** Content-relative path for an attachment URL, or undefined when the URL is not an attachment. */
export function attachmentPath(pathname, base = '/') {
  const root = '/' + base.replace(/^\/+|\/+$/g, '');
  let local = pathname;
  if (root !== '/') {
    if (!local.startsWith(root + '/')) return undefined;
    local = local.slice(root.length);
  }
  let decoded;
  try { decoded = decodeURIComponent(local); } catch { return undefined; }
  if (decoded.includes('\\') || decoded.includes('\0')) return undefined;
  const segments = decoded.split('/').filter(Boolean);
  if (segments.indexOf(ATTACHMENTS) < 1 || segments.some(s => s.startsWith('.'))) return undefined;
  return segments.join('/');
}

/** Frontmatter check that does not need the content collections: `draft: true` in the YAML block. */
export function isDraftSource(source) {
  const frontmatter = String(source).replace(/^\uFEFF/, '').match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  return !!frontmatter && /^draft:\s*true(?:\s+#.*|\s*)$/m.test(frontmatter[1]);
}

/** Every attachments folder below a directory, with whether its owning entry (and ancestors) is published. */
export async function findAttachmentDirs(contentRoot) {
  const found = [];
  async function ownPublished(entryDir, depth) {
    for (const name of ['index.md', 'index.mdx']) {
      try { return !isDraftSource(await readFile(path.join(entryDir, name), 'utf8')); } catch { /* not a bundle */ }
    }
    if (depth === 1) return true; // Section-level attachments (e.g. dailies/attachments) are shared and published.
    const items = await readdir(entryDir, { withFileTypes: true }).catch(() => []);
    return items.some(item => item.isFile() && /\.mdx?$/i.test(item.name));
  }
  async function walk(dir, depth = 0, ancestorPublished = true) {
    const published = depth === 0 ? ancestorPublished : (ancestorPublished && await ownPublished(dir, depth));
    for (const item of await readdir(dir, { withFileTypes: true })) {
      if (!item.isDirectory() || item.name.startsWith('.')) continue;
      const full = path.join(dir, item.name);
      if (item.name === ATTACHMENTS) found.push({ dir: full, published });
      else await walk(full, depth + 1, published);
    }
  }
  await walk(contentRoot);
  return found;
}

/**
 * @param {{disabled?: string[]}} [options]
 */
export default function attachments({ disabled = [] } = {}) {
  let contentRoot = path.resolve('src/content');
  let base = '/';
  return {
    name: 'attachments',
    hooks: {
      'astro:config:setup': ({ config }) => {
        contentRoot = path.join(fileURLToPath(config.srcDir), 'content');
        base = config.base;
      },
      'astro:server:setup': ({ server }) => {
        server.middlewares.use(async (req, res, next) => {
          if (req.method !== 'GET' && req.method !== 'HEAD') return next();
          const url = new URL(req.url ?? '/', 'http://localhost');
          const rel = attachmentPath(url.pathname, base);
          if (!rel || disabled.includes(rel.split('/')[0])) return next();
          let file = path.join(contentRoot, rel);
          if (!file.startsWith(contentRoot + path.sep)) return next();
          let info;
          try { info = await stat(file); } catch { return next(); }
          if (info.isDirectory()) {
            if (!url.pathname.endsWith('/')) {
              res.statusCode = 301;
              res.setHeader('Location', url.pathname + '/' + url.search);
              return res.end();
            }
            file = path.join(file, 'index.html');
            try { info = await stat(file); } catch { return next(); }
          }
          res.setHeader('Content-Type', TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream');
          res.setHeader('Accept-Ranges', 'bytes');
          res.setHeader('Cache-Control', 'no-cache');
          const range = req.headers.range;
          if (range && info.size > 0) {
            const match = /^bytes=(\d*)-(\d*)$/.exec(range);
            let start = match?.[1] ? Number(match[1]) : 0;
            let end = match?.[2] ? Number(match[2]) : info.size - 1;
            if (match && !match[1] && match[2]) { start = Math.max(0, info.size - Number(match[2])); end = info.size - 1; }
            if (!match || start >= info.size || end >= info.size || start > end) {
              res.statusCode = 416;
              res.setHeader('Content-Range', `bytes */${info.size}`);
              return res.end();
            }
            res.statusCode = 206;
            res.setHeader('Content-Range', `bytes ${start}-${end}/${info.size}`);
            res.setHeader('Content-Length', end - start + 1);
            if (req.method === 'HEAD') return res.end();
            return pipeline(createReadStream(file, { start, end }), res, () => {});
          }
          res.setHeader('Content-Length', info.size);
          if (req.method === 'HEAD') return res.end();
          pipeline(createReadStream(file), res, () => {});
        });
      },
      'astro:build:done': async ({ dir, logger }) => {
        const out = fileURLToPath(dir);
        let count = 0;
        for (const { dir: source, published } of await findAttachmentDirs(contentRoot)) {
          const rel = path.relative(contentRoot, source);
          if (!published || disabled.includes(rel.split(path.sep)[0])) continue;
          await cp(source, path.join(out, rel), {
            recursive: true,
            filter: file => !path.basename(file).startsWith('.'),
          });
          count++;
        }
        logger.info(`Published ${count} attachments folder${count === 1 ? '' : 's'}.`);
      },
    },
  };
}
