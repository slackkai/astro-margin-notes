import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';

const defaultExecFileAsync = promisify(execFile);

export const COMMIT_PREFIX = '__COMMIT__';

export const BATCH_GIT_ARGS = [
  '-c',
  'core.quotepath=false',
  'log',
  `--format=${COMMIT_PREFIX}%cI`,
  '--name-only',
  '--',
  'src/content',
];

export const BATCH_EXEC_OPTIONS = {
  encoding: 'utf8',
  maxBuffer: 16 * 1024 * 1024,
  timeout: 15_000,
};

export const SINGLE_EXEC_OPTIONS = {
  encoding: 'utf8',
  timeout: 5_000,
};

/**
 * Normalize an arbitrary content file path (relative, absolute, or Windows-separated)
 * to a POSIX path rooted at `src/content/...`. Returns `null` if empty or outside `src/content/`.
 *
 * @param {string | undefined} filePath
 * @returns {string | null}
 */
export function normalizeContentPath(filePath) {
  if (!filePath) return null;
  const normalized = path.posix.normalize(String(filePath).replace(/\\/g, '/'));
  const marker = '/src/content/';
  const index = normalized.lastIndexOf(marker);
  const rel = index >= 0
    ? normalized.slice(index + marker.length)
    : normalized.startsWith('src/content/')
      ? normalized.slice('src/content/'.length)
      : null;
  if (!rel || rel === '.') return null;
  return `src/content/${rel}`;
}

/**
 * Parse `git log --format=__COMMIT__%cI --name-only` output from newest commit to oldest,
 * storing the first valid commit timestamp seen for each file path.
 *
 * @param {string} stdout
 * @returns {Map<string, Date>}
 */
export function parseGitLogDates(stdout) {
  const dates = new Map();
  if (!stdout) return dates;

  /** @type {Date | null} */
  let currentDate = null;
  for (const line of stdout.split(/\r?\n/)) {
    if (line.startsWith(COMMIT_PREFIX)) {
      const iso = line.slice(COMMIT_PREFIX.length).trim();
      const parsed = iso ? new Date(iso) : null;
      currentDate = parsed && !Number.isNaN(parsed.valueOf()) ? parsed : null;
      continue;
    }
    if (!line || !currentDate) continue;
    if (!dates.has(line)) dates.set(line, currentDate);
  }
  return dates;
}

/**
 * @param {unknown} result
 * @returns {string}
 */
function extractStdout(result) {
  if (typeof result === 'string') return result;
  if (result && typeof result === 'object' && 'stdout' in result && typeof result.stdout === 'string') {
    return result.stdout;
  }
  return '';
}

/**
 * Create a `gitLastModified` lookup function with module-scoped batch memoization in production
 * and async per-file fallback in dev mode, on batch failure, or on cache miss.
 *
 * @param {{ execFileAsync?: typeof defaultExecFileAsync, isDev?: boolean | (() => boolean) }} [options]
 * @returns {(filePath: string | undefined) => Promise<Date | null>}
 */
export function createGitLastModified(options = {}) {
  const execFileAsync = options.execFileAsync ?? defaultExecFileAsync;
  const isDevCheck = typeof options.isDev === 'function' ? options.isDev : () => Boolean(options.isDev);

  /** @type {Promise<Map<string, Date> | null> | null} */
  let batchPromise = null;

  async function loadBatchDates() {
    try {
      const result = await execFileAsync('git', BATCH_GIT_ARGS, BATCH_EXEC_OPTIONS);
      return parseGitLogDates(extractStdout(result));
    } catch {
      return null;
    }
  }

  /**
   * @param {string} filePath
   * @returns {Promise<Date | null>}
   */
  async function lookupSingleFile(filePath) {
    try {
      const result = await execFileAsync(
        'git',
        ['log', '-1', '--format=%cI', '--', filePath],
        SINGLE_EXEC_OPTIONS,
      );
      const out = extractStdout(result).trim();
      if (!out) return null;
      const parsed = new Date(out);
      return Number.isNaN(parsed.valueOf()) ? null : parsed;
    } catch {
      return null;
    }
  }

  /**
   * @param {string | undefined} filePath
   * @returns {Promise<Date | null>}
   */
  return async function gitLastModified(filePath) {
    if (!filePath) return null;

    if (!isDevCheck()) {
      const normalized = normalizeContentPath(filePath);
      if (normalized) {
        batchPromise ??= loadBatchDates();
        const dates = await batchPromise;
        const cached = dates?.get(normalized);
        if (cached) return new Date(cached.valueOf());
      }
    }

    return lookupSingleFile(filePath);
  };
}
