import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { access, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const scriptPath = path.resolve('scripts/migrate-bundles.mjs');
const exists = async file => access(file).then(() => true, () => false);

async function runMigrate(cwd, args = []) {
  return execFileAsync(process.execPath, [scriptPath, ...args], { cwd });
}

test('migrate-bundles relocates flat files and in-bounds uploads (including nested subdirs)', async () => {
  const workDir = await mkdtemp(path.join(tmpdir(), 'migrate-bundles-valid-'));
  try {
    const site = path.join(workDir, 'site');
    await mkdir(path.join(site, 'public/uploads/nested'), { recursive: true });
    await mkdir(path.join(site, 'src/content/insight'), { recursive: true });
    await mkdir(path.join(site, 'src/content/dailies'), { recursive: true });

    await writeFile(path.join(site, 'public/uploads/photo.png'), 'png-bytes');
    await writeFile(path.join(site, 'public/uploads/nested/diagram.svg'), '<svg/>');
    await writeFile(
      path.join(site, 'src/content/insight/post.md'),
      '![photo](/uploads/photo.png)\n![diagram](/uploads/nested/diagram.svg)\n',
    );
    await writeFile(
      path.join(site, 'src/content/dailies/2026-01-01-note.md'),
      '![shared](/uploads/photo.png)\n',
    );

    const { stdout } = await runMigrate(site);
    assert.match(stdout, /done: 2 uploads relocated/);

    assert.equal(await exists(path.join(site, 'src/content/insight/post.md')), false);
    const migratedPost = await readFile(path.join(site, 'src/content/insight/post/index.md'), 'utf8');
    assert.equal(migratedPost, '![photo](./attachments/photo.png)\n![diagram](./attachments/diagram.svg)\n');
    assert.equal(await readFile(path.join(site, 'src/content/insight/post/attachments/photo.png'), 'utf8'), 'png-bytes');
    assert.equal(await readFile(path.join(site, 'src/content/insight/post/attachments/diagram.svg'), 'utf8'), '<svg/>');

    const migratedDaily = await readFile(path.join(site, 'src/content/dailies/2026-01-01-note.md'), 'utf8');
    assert.equal(migratedDaily, '![shared](./attachments/photo.png)\n');
    assert.equal(await readFile(path.join(site, 'src/content/dailies/attachments/photo.png'), 'utf8'), 'png-bytes');

    assert.equal(await exists(path.join(site, 'public/uploads/photo.png')), false);
    assert.equal(await exists(path.join(site, 'public/uploads/nested/diagram.svg')), false);
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
});

test('migrate-bundles --dry-run does not modify files or delete uploads', async () => {
  const workDir = await mkdtemp(path.join(tmpdir(), 'migrate-bundles-dry-'));
  try {
    const site = path.join(workDir, 'site');
    await mkdir(path.join(site, 'public/uploads'), { recursive: true });
    await mkdir(path.join(site, 'src/content/insight/sample'), { recursive: true });

    const originalMd = '![img](/uploads/pic.webp)\n';
    await writeFile(path.join(site, 'public/uploads/pic.webp'), 'webp-bytes');
    await writeFile(path.join(site, 'src/content/insight/sample/index.md'), originalMd);

    const { stdout } = await runMigrate(site, ['--dry-run']);
    assert.match(stdout, /\[dry-run\] copy/);
    assert.match(stdout, /\[dry-run\] remove/);
    assert.equal(await exists(path.join(site, 'public/uploads/pic.webp')), true);
    assert.equal(await exists(path.join(site, 'src/content/insight/sample/attachments/pic.webp')), false);
    assert.equal(await readFile(path.join(site, 'src/content/insight/sample/index.md'), 'utf8'), originalMd);
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
});

test('migrate-bundles blocks .. path traversal and keeps valid uploads working', async () => {
  const workDir = await mkdtemp(path.join(tmpdir(), 'migrate-bundles-traversal-'));
  try {
    const site = path.join(workDir, 'site');
    const outsideFile = path.join(workDir, 'outside-marker.txt');
    await mkdir(path.join(site, 'public/uploads'), { recursive: true });
    await mkdir(path.join(site, 'src/content/insight/sample'), { recursive: true });

    await writeFile(outsideFile, 'do-not-touch');
    await writeFile(path.join(site, 'public/uploads/safe.txt'), 'safe-content');
    const mdPath = path.join(site, 'src/content/insight/sample/index.md');
    await writeFile(
      mdPath,
      [
        '![canary](/uploads/../../../outside-marker.txt)',
        '![canary2](/uploads/sub/../../../../outside-marker.txt)',
        '![encoded](/uploads/%2e%2e/outside-marker.txt)',
        '![dot](/uploads/.)',
        '![dotdot](/uploads/..)',
        '![safe](/uploads/safe.txt)',
      ].join('\n') + '\n',
    );

    const { stdout, stderr } = await runMigrate(site);
    assert.match(stderr, /Skipping unsafe upload path: \/uploads\/\.\.\/\.\.\/\.\.\/outside-marker\.txt/);
    assert.match(stdout, /done: 1 upload relocated/);

    // Outside file must remain intact and never be copied into attachments.
    assert.equal(await readFile(outsideFile, 'utf8'), 'do-not-touch');
    assert.equal(await exists(path.join(site, 'src/content/insight/sample/attachments/outside-marker.txt')), false);

    // Valid upload was still relocated and rewritten; unsafe references were left untouched.
    assert.equal(await exists(path.join(site, 'public/uploads/safe.txt')), false);
    assert.equal(await readFile(path.join(site, 'src/content/insight/sample/attachments/safe.txt'), 'utf8'), 'safe-content');
    const updatedMd = await readFile(mdPath, 'utf8');
    assert.match(updatedMd, /!\[canary\]\(\/uploads\/\.\.\/\.\.\/\.\.\/outside-marker\.txt\)/);
    assert.match(updatedMd, /!\[safe\]\(\.\/attachments\/safe\.txt\)/);
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
});

test('migrate-bundles blocks symlinks inside public/uploads pointing outside', async (t) => {
  const workDir = await mkdtemp(path.join(tmpdir(), 'migrate-bundles-symlink-'));
  try {
    const site = path.join(workDir, 'site');
    const outsideDir = path.join(workDir, 'outside-dir');
    const outsideFile = path.join(workDir, 'outside-secret.txt');
    const outsideNested = path.join(outsideDir, 'nested.txt');
    await mkdir(path.join(site, 'public/uploads'), { recursive: true });
    await mkdir(outsideDir, { recursive: true });
    await mkdir(path.join(site, 'src/content/insight/sample'), { recursive: true });

    await writeFile(outsideFile, 'secret-file');
    await writeFile(outsideNested, 'secret-nested');
    const fileLink = path.join(site, 'public/uploads/escape-link.txt');
    const dirLink = path.join(site, 'public/uploads/escape-dir');
    try {
      await symlink(outsideFile, fileLink);
      await symlink(outsideDir, dirLink);
    } catch (error) {
      if (process.platform === 'win32' && error?.code === 'EPERM') {
        t.skip('Creating symlinks requires elevated privileges or Developer Mode on Windows');
        return;
      }
      throw error;
    }

    const mdPath = path.join(site, 'src/content/insight/sample/index.md');
    const originalMd = '![a](/uploads/escape-link.txt)\n![b](/uploads/escape-dir/nested.txt)\n';
    await writeFile(mdPath, originalMd);

    const { stdout, stderr } = await runMigrate(site);
    assert.match(stderr, /Skipping unsafe upload path: \/uploads\/escape-link\.txt/);
    assert.match(stderr, /Skipping unsafe upload path: \/uploads\/escape-dir\/nested\.txt/);
    assert.match(stdout, /done: 0 uploads relocated/);

    // Neither the outside targets nor the symlinks are copied or deleted.
    assert.equal(await readFile(outsideFile, 'utf8'), 'secret-file');
    assert.equal(await readFile(outsideNested, 'utf8'), 'secret-nested');
    assert.equal(await exists(fileLink), true);
    assert.equal(await exists(dirLink), true);
    assert.equal(await exists(path.join(site, 'src/content/insight/sample/attachments')), false);
    assert.equal(await readFile(mdPath, 'utf8'), originalMd);
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
});

test('migrate-bundles handles missing public/uploads directory gracefully', async () => {
  const workDir = await mkdtemp(path.join(tmpdir(), 'migrate-bundles-nouploads-'));
  try {
    const site = path.join(workDir, 'site');
    const outsideFile = path.join(workDir, 'outside.txt');
    await mkdir(path.join(site, 'src/content/insight/sample'), { recursive: true });
    await writeFile(outsideFile, 'keep-me');
    const mdPath = path.join(site, 'src/content/insight/sample/index.md');
    const originalMd = '![missing](/uploads/missing.png)\n![escape](/uploads/../../../outside.txt)\n';
    await writeFile(mdPath, originalMd);

    const { stdout, stderr } = await runMigrate(site);
    assert.match(stderr, /Referenced but missing: public\/uploads\/missing\.png/);
    assert.match(stderr, /Skipping unsafe upload path: \/uploads\/\.\.\/\.\.\/\.\.\/outside\.txt/);
    assert.match(stdout, /done: 0 uploads relocated/);
    assert.equal(await readFile(outsideFile, 'utf8'), 'keep-me');
    assert.equal(await readFile(mdPath, 'utf8'), originalMd);
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
});
