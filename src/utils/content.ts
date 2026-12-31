import { getCollection, type CollectionEntry } from 'astro:content';
import { isEnabled } from '../config';
import { withBase } from './url';
import { t } from '../i18n';
import { contentDir, resolveContentUrl } from './content-urls.mjs';
import { readingStats as countReading, relatedTo as rankRelated, compareEntriesDesc } from './editorial.mjs';

type PostCollection = 'academic' | 'insight' | 'dailies' | 'library' | 'projects';

/** 开发环境显示草稿，生产环境隐藏 */
export function isPublished(entry: { data: { draft?: boolean } }): boolean {
  return import.meta.env.DEV || !entry.data.draft;
}

export function byDateDesc<T extends { data: { date: Date; series?: { name: string; order: number } } }>(a: T, b: T): number {
  return compareEntriesDesc(a, b);
}

/* ------------------------------------------------------------------
   附件：每篇内容的 attachments/ 文件夹与 Markdown 文件同目录，发布到同名路径。
   frontmatter 里的相对路径（./attachments/cover.webp）在这里解析成站内绝对路径。
   ------------------------------------------------------------------ */
/** 内容文件所在目录（相对 src/content），例如 "projects/arm-grasp" 或 "dailies" */
export function entryDir(entry: { filePath?: string }): string {
  return contentDir(entry.filePath) ?? '';
}

/** 把条目 frontmatter 中的相对路径（封面、视频、图片列表）解析为站内绝对路径 */
export function resolveEntryAssets<T extends { filePath?: string; data: object }>(entry: T): T {
  const dir = contentDir(entry.filePath);
  if (dir === undefined) return entry;
  const data: Record<string, unknown> = { ...entry.data };
  for (const key of ['cover', 'video']) {
    if (typeof data[key] === 'string') data[key] = resolveContentUrl(data[key], dir);
  }
  if (Array.isArray(data.images)) data.images = data.images.map((url) => (typeof url === 'string' ? resolveContentUrl(url, dir) : url));
  return { ...entry, data };
}

/* ------------------------------------------------------------------
   项目文档：projects/<项目>/<文档>/index.md 是项目内的一篇文档，id 形如 "arm-grasp/log"。
   ------------------------------------------------------------------ */
export function isProjectDoc(entry: { id: string }): boolean {
  return entry.id.includes('/');
}

export function projectIdOf(entry: { id: string }): string {
  return entry.id.split('/')[0];
}

/** 某个项目下的全部文档（输入已按日期倒序时保持顺序） */
export function projectDocs<T extends { id: string }>(entries: T[], projectId: string): T[] {
  return entries.filter((e) => e.id.startsWith(projectId + '/'));
}

const postsCache = new Map<PostCollection, Promise<CollectionEntry<PostCollection>[]>>();

/** 已发布条目，按日期倒序。板块在 config 里关闭时返回空数组，从而在全站消失 */
export async function getPosts<C extends PostCollection>(
  collection: C,
): Promise<CollectionEntry<C>[]> {
  if (!isEnabled(collection)) return [];
  const compute = async () => {
    const entries = (await getCollection(collection, isPublished)).map(resolveEntryAssets).sort(byDateDesc);
    if (collection !== 'projects') return entries;
    // A document is only public while its project is.
    const projects = new Set(entries.filter((e) => !isProjectDoc(e)).map((e) => e.id));
    return entries.filter((e) => !isProjectDoc(e) || projects.has(projectIdOf(e)));
  };
  if (import.meta.env.DEV) return compute();
  let cached = postsCache.get(collection) as Promise<CollectionEntry<C>[]> | undefined;
  if (!cached) {
    cached = compute();
    postsCache.set(collection, cached as Promise<CollectionEntry<PostCollection>[]>);
  }
  return cached;
}

export type TaggedEntry =
  | CollectionEntry<'academic'>
  | CollectionEntry<'insight'>
  | CollectionEntry<'dailies'>
  | CollectionEntry<'library'>
  | CollectionEntry<'projects'>;

let allTaggedCache: Promise<TaggedEntry[]> | undefined;

/** 汇总五个板块，用于标签页、归档与 RSS。 */
export async function getAllTagged(): Promise<TaggedEntry[]> {
  const compute = async () => {
    const [academic, insight, dailies, library, projects] = await Promise.all([
      getPosts('academic'),
      getPosts('insight'),
      getPosts('dailies'),
      getPosts('library'),
      getPosts('projects'),
    ]);
    return [...academic, ...insight, ...dailies, ...library, ...projects].sort(byDateDesc);
  };
  if (import.meta.env.DEV) return compute();
  allTaggedCache ??= compute();
  return allTaggedCache;
}

export function collectTags(entries: { data: { tags: string[] } }[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const e of entries) {
    for (const t of new Set(e.data.tags)) map.set(t, (map.get(t) ?? 0) + 1);
  }
  return new Map([...map.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])));
}

export function entryHref(entry: { collection: string; id: string }): string {
  return withBase(`/${entry.collection}/${entry.id}/`);
}

export function formatDate(date: Date, style: 'long' | 'short' | 'month' = 'long'): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  if (style === 'month') return t.date.month(y, date.getUTCMonth() + 1);
  if (style === 'short') return `${m}-${d}`;
  return `${y}-${m}-${d}`;
}

/* ------------------------------------------------------------------
   阅读统计：中文按字、英文按词，分别按 400 字/分、200 词/分估算
   ------------------------------------------------------------------ */
export function readingStats(body: string | undefined): { words: number; minutes: number } {
  return countReading(body);
}

/* ------------------------------------------------------------------
   最后修改时间：构建时读 git 提交时间；没有 git 历史时回退到 frontmatter
   ------------------------------------------------------------------ */
let gitModifiedMap: Promise<Map<string, Date>> | undefined;

function normalizeContentRepoPath(filePath: string): string {
  const posix = filePath.replace(/\\/g, '/');
  const idx = posix.lastIndexOf('/src/content/');
  return idx >= 0 ? posix.slice(idx + 1) : posix;
}

async function loadGitModifiedMap(): Promise<Map<string, Date>> {
  const map = new Map<string, Date>();
  try {
    const { execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    const { stdout } = await promisify(execFile)(
      'git',
      ['-c', 'core.quotepath=false', 'log', '--format=COMMIT:%cI', '--name-only', '--', 'src/content'],
      { encoding: 'utf8', timeout: 15000, maxBuffer: 16 * 1024 * 1024 },
    );
    let current: Date | null = null;
    for (const raw of stdout.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line) continue;
      if (line.startsWith('COMMIT:')) {
        const parsed = new Date(line.slice(7));
        current = Number.isNaN(parsed.getTime()) ? null : parsed;
      } else if (current && !map.has(line)) {
        map.set(line, current);
      }
    }
  } catch { /* Fall back to single-file git log. */ }
  return map;
}

export async function gitLastModified(filePath: string | undefined): Promise<Date | null> {
  if (!filePath) return null;
  if (!import.meta.env.DEV) {
    gitModifiedMap ??= loadGitModifiedMap();
    const cached = (await gitModifiedMap).get(normalizeContentRepoPath(filePath));
    if (cached) return cached;
  }
  try {
    const { execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    const { stdout } = await promisify(execFile)('git', ['log', '-1', '--format=%cI', '--', filePath], { encoding: 'utf8', timeout: 5000 });
    const value = stdout.trim();
    return value ? new Date(value) : null;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------
   相关文章：标签重合度 + 同板块加权，排除自身
   ------------------------------------------------------------------ */
export function relatedTo<T extends { collection: string; id: string; data: { tags: string[]; date: Date; draft?: boolean } }>(
  current: T,
  pool: T[],
  limit = 3,
): T[] {
  return rankRelated(current, pool, limit);
}

/* ------------------------------------------------------------------
   合集
   ------------------------------------------------------------------ */
export type SeriesEntry = CollectionEntry<'academic'> | CollectionEntry<'insight'>;

export async function getSeries(name: string): Promise<SeriesEntry[]> {
  const [a, i] = await Promise.all([getPosts('academic'), getPosts('insight')]);
  return [...a, ...i]
    .filter((e) => e.data.series?.name === name)
    .sort((x, y) => (x.data.series!.order ?? 0) - (y.data.series!.order ?? 0));
}

export async function getAllSeries(): Promise<Map<string, SeriesEntry[]>> {
  const [a, i] = await Promise.all([getPosts('academic'), getPosts('insight')]);
  const map = new Map<string, SeriesEntry[]>();
  for (const e of [...a, ...i]) {
    const s = e.data.series;
    if (!s) continue;
    if (!map.has(s.name)) map.set(s.name, []);
    map.get(s.name)!.push(e);
  }
  for (const list of map.values()) list.sort((x, y) => x.data.series!.order - y.data.series!.order);
  return map;
}

/* ------------------------------------------------------------------
   归档：全站按年 / 月分组
   ------------------------------------------------------------------ */
export type ArchiveEntry = TaggedEntry;

export async function getArchive(): Promise<Map<number, Map<number, ArchiveEntry[]>>> {
  const all = await getAllTagged();
  const years = new Map<number, Map<number, ArchiveEntry[]>>();
  for (const e of all) {
    const y = e.data.date.getUTCFullYear(), m = e.data.date.getUTCMonth() + 1;
    if (!years.has(y)) years.set(y, new Map());
    const months = years.get(y)!;
    if (!months.has(m)) months.set(m, []);
    months.get(m)!.push(e);
  }
  return years;
}
