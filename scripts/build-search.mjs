import { cp, readFile, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { themeSchema } from '../src/utils/theme.mjs';

const root = new URL('../', import.meta.url);
const distDir = fileURLToPath(new URL('dist', root));
const distPagefind = new URL('dist/pagefind/', root);
const publicPagefind = new URL('public/pagefind/', root);
const syncPublic = process.argv.includes('--sync-public');

const syncOnly = process.argv.includes('--sync-only');

const theme = themeSchema.parse(JSON.parse(await readFile(new URL('src/data/theme.json', root), 'utf8')));
if (!syncOnly) {
  // Always clean stale fragments (including any copied from public/pagefind during astro build).
  await rm(distPagefind, { recursive: true, force: true });
  if (theme.features.search) {
    execFileSync(process.execPath, [fileURLToPath(new URL('node_modules/pagefind/lib/runner/bin.cjs', root)), '--site', distDir], { stdio: 'inherit' });
  }
}
if (syncPublic || syncOnly) {
  await rm(publicPagefind, { recursive: true, force: true });
  if (theme.features.search) await cp(distPagefind, publicPagefind, { recursive: true });
}
