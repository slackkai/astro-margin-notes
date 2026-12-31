import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  BATCH_GIT_ARGS,
  createGitLastModified,
  normalizeContentPath,
  parseGitLogDates,
} from '../src/utils/git-last-modified.mjs';

const execFileAsync = promisify(execFile);

test('normalizeContentPath normalizes POSIX, absolute, and Windows paths under src/content', () => {
  assert.equal(normalizeContentPath('src/content/academic/paper/index.md'), 'src/content/academic/paper/index.md');
  assert.equal(normalizeContentPath('./src/content/insight/note/index.md'), 'src/content/insight/note/index.md');
  assert.equal(
    normalizeContentPath('/Users/dev/astro-margin-notes/src/content/library/3天速通具身基础.md'),
    'src/content/library/3天速通具身基础.md',
  );
  assert.equal(
    normalizeContentPath('C:\\repo\\astro-margin-notes\\src\\content\\projects\\demo\\index.md'),
    'src/content/projects/demo/index.md',
  );
  assert.equal(normalizeContentPath('README.md'), null);
  assert.equal(normalizeContentPath('src/content/'), null);
  assert.equal(normalizeContentPath(''), null);
  assert.equal(normalizeContentPath(undefined), null);
});

test('parseGitLogDates handles multi-commit logs, duplicate entries, and non-ASCII filenames', () => {
  const sample = [
    '__COMMIT__2026-03-15T10:20:30+08:00',
    '',
    'src/content/library/3天速通具身基础.md',
    'src/content/academic/attention/index.md',
    '',
    '__COMMIT__2026-02-01T08:00:00Z',
    'src/content/academic/attention/index.md',
    'src/content/projects/demo/index.md',
    '',
    '__COMMIT__2025-12-31T23:59:59+00:00',
    'src/content/library/3天速通具身基础.md',
    'src/content/insight/hello world.md',
  ].join('\r\n');

  const dates = parseGitLogDates(sample);

  assert.equal(dates.size, 4);
  assert.equal(
    dates.get('src/content/library/3天速通具身基础.md')?.toISOString(),
    new Date('2026-03-15T10:20:30+08:00').toISOString(),
  );
  assert.equal(
    dates.get('src/content/academic/attention/index.md')?.toISOString(),
    new Date('2026-03-15T10:20:30+08:00').toISOString(),
  );
  assert.equal(
    dates.get('src/content/projects/demo/index.md')?.toISOString(),
    new Date('2026-02-01T08:00:00Z').toISOString(),
  );
  assert.equal(
    dates.get('src/content/insight/hello world.md')?.toISOString(),
    new Date('2025-12-31T23:59:59+00:00').toISOString(),
  );
});

test('production mode memoizes a single batch git log pass across concurrent and sequential calls', async () => {
  /** @type {Array<{ file: string, args: string[], options: Record<string, unknown> }>} */
  const calls = [];
  const mockExecFile = async (file, args, options) => {
    calls.push({ file, args, options });
    return {
      stdout: [
        '__COMMIT__2026-04-01T12:00:00Z',
        'src/content/academic/a/index.md',
        'src/content/library/3天速通具身基础.md',
        '__COMMIT__2026-03-10T09:30:00+08:00',
        'src/content/projects/p/index.md',
      ].join('\n'),
      stderr: '',
    };
  };

  const gitLastModified = createGitLastModified({ execFileAsync: mockExecFile, isDev: () => false });

  const [a, b, c] = await Promise.all([
    gitLastModified('src/content/academic/a/index.md'),
    gitLastModified('/workspace/repo/src/content/library/3天速通具身基础.md'),
    gitLastModified('C:\\workspace\\repo\\src\\content\\projects\\p\\index.md'),
  ]);
  const aAgain = await gitLastModified('./src/content/academic/a/index.md');

  assert.equal(calls.length, 1);
  assert.equal(calls[0].file, 'git');
  assert.deepEqual(calls[0].args, BATCH_GIT_ARGS);
  assert.ok(typeof calls[0].options.maxBuffer === 'number' && calls[0].options.maxBuffer > 0);
  assert.ok(typeof calls[0].options.timeout === 'number' && calls[0].options.timeout > 0);

  assert.equal(a?.toISOString(), '2026-04-01T12:00:00.000Z');
  assert.equal(b?.toISOString(), '2026-04-01T12:00:00.000Z');
  assert.equal(c?.toISOString(), new Date('2026-03-10T09:30:00+08:00').toISOString());
  assert.equal(aAgain?.toISOString(), '2026-04-01T12:00:00.000Z');
});

test('dev mode skips batch cache and runs async per-file git log', async () => {
  const calls = [];
  const mockExecFile = async (file, args) => {
    calls.push({ file, args });
    return { stdout: '2026-05-01T00:00:00Z\n', stderr: '' };
  };

  const gitLastModified = createGitLastModified({ execFileAsync: mockExecFile, isDev: () => true });
  const d1 = await gitLastModified('src/content/insight/a.md');
  const d2 = await gitLastModified('src/content/insight/a.md');

  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0].args, ['log', '-1', '--format=%cI', '--', 'src/content/insight/a.md']);
  assert.equal(d1?.toISOString(), '2026-05-01T00:00:00.000Z');
  assert.equal(d2?.toISOString(), '2026-05-01T00:00:00.000Z');
});

test('falls back to per-file git log on batch failure or cache miss and returns null on missing history', async () => {
  const calls = [];
  const mockExecFile = async (file, args) => {
    calls.push(args);
    if (args.includes('--name-only')) {
      throw new Error('batch failed');
    }
    if (args.at(-1) === 'src/content/insight/untracked.md') {
      return { stdout: '', stderr: '' };
    }
    return { stdout: '2026-06-01T15:00:00Z\n', stderr: '' };
  };

  const gitLastModified = createGitLastModified({ execFileAsync: mockExecFile, isDev: () => false });

  const tracked = await gitLastModified('src/content/insight/tracked.md');
  const untracked = await gitLastModified('src/content/insight/untracked.md');
  const empty = await gitLastModified(undefined);

  assert.equal(tracked?.toISOString(), '2026-06-01T15:00:00.000Z');
  assert.equal(untracked, null);
  assert.equal(empty, null);
  assert.equal(calls.filter((a) => a.includes('--name-only')).length, 1);
  assert.deepEqual(calls[1], ['log', '-1', '--format=%cI', '--', 'src/content/insight/tracked.md']);
  assert.deepEqual(calls[2], ['log', '-1', '--format=%cI', '--', 'src/content/insight/untracked.md']);
});

test('falls back to per-file lookup when a path is absent from the batch map', async () => {
  const calls = [];
  const mockExecFile = async (file, args) => {
    calls.push(args);
    if (args.includes('--name-only')) {
      return { stdout: '__COMMIT__2026-04-01T12:00:00Z\nsrc/content/academic/known.md\n', stderr: '' };
    }
    return { stdout: '2026-04-02T12:00:00Z\n', stderr: '' };
  };

  const gitLastModified = createGitLastModified({ execFileAsync: mockExecFile, isDev: () => false });
  const known = await gitLastModified('src/content/academic/known.md');
  const missing = await gitLastModified('src/content/academic/shallow-miss.md');

  assert.equal(known?.toISOString(), '2026-04-01T12:00:00.000Z');
  assert.equal(missing?.toISOString(), '2026-04-02T12:00:00.000Z');
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1], ['log', '-1', '--format=%cI', '--', 'src/content/academic/shallow-miss.md']);
});

test('matches per-file git log -1 --format=%cI for every tracked file under src/content', async () => {
  const { stdout } = await execFileAsync('git', ['-c', 'core.quotepath=false', 'ls-files', 'src/content'], {
    encoding: 'utf8',
  });
  const files = stdout.split(/\r?\n/).filter(Boolean);
  assert.ok(files.length > 0, 'expected tracked files under src/content');

  const gitLastModified = createGitLastModified({ isDev: () => false });
  for (const file of files) {
    const [batched, single] = await Promise.all([
      gitLastModified(file),
      execFileAsync('git', ['log', '-1', '--format=%cI', '--', file], { encoding: 'utf8' }),
    ]);
    const expected = single.stdout.trim() ? new Date(single.stdout.trim()) : null;
    assert.equal(
      batched?.valueOf() ?? null,
      expected?.valueOf() ?? null,
      `timestamp mismatch for ${file}`,
    );
  }
});
