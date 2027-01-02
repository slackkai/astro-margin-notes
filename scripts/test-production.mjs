import { writeFileSync, unlinkSync, rmSync } from 'node:fs';
import { readFile, writeFile, unlink, access, mkdir, rm, cp } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { tagSlug } from '../src/utils/base-path.mjs';

// Real production-build regression: use unique temporary fixtures and always restore them.
const marker = `regression-${process.pid}`;
const file = `src/content/insight/${marker}.md`;
const dailyFixture = `src/content/dailies/${marker}.md`;
const published = `src/content/library/${marker}.md`;
const projectDir = `src/content/projects/${marker}`;
const project = `${projectDir}/index.md`;
const showcaseDir = `src/content/projects/${marker}-showcase`;
const showcaseFile = `${showcaseDir}/index.md`;
const aboutFile = 'src/content/about/about.md';
const cmsConfigFile = 'public/admin/config.yml';
const created = [];
const originalAbout = await readFile(aboutFile, 'utf8').catch(() => undefined);
const originalCmsConfig = await readFile(cmsConfigFile, 'utf8').catch(() => undefined);
const original = await readFile('src/data/theme.json', 'utf8');
const originalInteractions = await readFile('src/data/interactions.json', 'utf8');

function restoreWorkingTreeSync() {
  try { writeFileSync('src/data/theme.json', original); } catch {}
  try { writeFileSync('src/data/interactions.json', originalInteractions); } catch {}
  try {
    if (originalAbout === undefined) unlinkSync(aboutFile);
    else writeFileSync(aboutFile, originalAbout);
  } catch {}
  try {
    if (originalCmsConfig === undefined) unlinkSync(cmsConfigFile);
    else writeFileSync(cmsConfigFile, originalCmsConfig);
  } catch {}
  for (const path of created) { try { unlinkSync(path); } catch {} }
  try { rmSync(projectDir, { recursive: true, force: true }); } catch {}
  try { rmSync(showcaseDir, { recursive: true, force: true }); } catch {}
}
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => { restoreWorkingTreeSync(); process.exit(130); });
}

const baseline = JSON.parse(original);
for (const value of Object.values(baseline.sections)) value.enabled = true;
baseline.lang='zh';baseline.features.guestbook=true;baseline.features.cms=true;
// Use synthetic public IDs: builds exercise integration without contacting GitHub.
const interactions = { autoHideHeader: true, comments: { enabled: true, repo: 'example/comments', repoId: 'R_fixture', category: 'Announcements', categoryId: 'DIC_fixture' } };
const env = { ...process.env, BASE_PATH: '/test-site', SITE_URL: 'https://example.org' };
const build = () => { execFileSync(process.execPath,['scripts/prepare-cms.mjs'],{env,stdio:'pipe'}); execFileSync(process.execPath, ['node_modules/astro/bin/astro.mjs', 'build'], { env, stdio: 'pipe' }); };
const missing = async path => { try { await access(path); return false; } catch { return true; } };
try {
  await writeFile('src/data/theme.json',JSON.stringify(baseline));
  await writeFile('src/data/interactions.json', JSON.stringify(interactions));
  await writeFile(file, `---\ntitle: ${marker}\ndate: 2026-01-01\ntags: [${marker}]\ndraft: true\n---\nSecret draft fixture.\n`, { flag: 'wx' });
  created.push(file);
  const todayIso = new Date().toISOString().slice(0, 10);
  await writeFile(dailyFixture, `---\ntitle: Daily ${marker}\ndate: ${todayIso}\ndraft: false\n---\nDaily heatmap fixture.\n`, { flag: 'wx' });
  created.push(dailyFixture);
  await writeFile(published, `---\ntitle: Published fixture\ndate: 2026-01-01\nupdated: ''\nurl: ''\nauthor: null\nrating: null\nstatus: ''\ncover: ''\nsummary: null\ntags: [${marker}-public, "中文", "C++", "C#", "AI/ML", "..", "con"]\n---\n[Home](/)\n![Icon](/favicon.svg)\n`, { flag: 'wx' });
  created.push(published);
  // A project bundle as the CMS writes it: index.md, attachments next to it, and a document of its own.
  const cmsProject = (await readFile('tests/fixtures/cms-project.md', 'utf8')).replace('/uploads/cover.png', './attachments/cover.svg')
    + '\n![封面](./attachments/cover.svg)\n\n::embed[演示]{page=./attachments/demo}\n\n[文档](note/index.md)\n';
  await mkdir(`${projectDir}/attachments/demo`, { recursive: true });
  await mkdir(`${projectDir}/note/attachments`, { recursive: true });
  await cp('public/favicon.svg', `${projectDir}/attachments/cover.svg`);
  await writeFile(`${projectDir}/attachments/demo/index.html`, '<!doctype html><title>demo</title><p>embedded</p>\n');
  await writeFile(project, cmsProject, { flag: 'wx' });
  await cp('public/favicon.svg', `${projectDir}/note/attachments/figure.svg`);
  await writeFile(`${projectDir}/note/index.md`, `---\ntitle: Project note\ndate: 2026-01-02\ntags: [${marker}-note]\ndraft: false\n---\n![图](./attachments/figure.svg)\n\n## Fixture section\n\n:note[One] :note[Two] :note[Three] :mark[Important]\n\n## Another section\n\nEnd.\n`);
  // Self-contained directive showcase fixture (decoupled from personal content).
  await mkdir(`${showcaseDir}/attachments/ik-arm`, { recursive: true });
  await cp('public/favicon.svg', `${showcaseDir}/attachments/cover.svg`);
  await writeFile(`${showcaseDir}/attachments/arm-demo.mp4`, 'fixture');
  await writeFile(`${showcaseDir}/attachments/sketch.html`, '<figure><img src="./attachments/cover.svg" alt=""></figure>\n');
  await writeFile(`${showcaseDir}/attachments/ik-arm/index.html`, '<!doctype html><title>ik</title>\n');
  await writeFile(showcaseFile, [
    '---', `title: Showcase ${marker}`, 'date: 2026-01-03', 'draft: false', '---', '',
    ':::postit[Tip]{tip}', 'Body', ':::', '',
    ':::note[Margin]', 'Paragraph', ':::', '',
    ':::photos{scatter}', '![Cover](./attachments/cover.svg)', '![Cover 2](./attachments/cover.svg)', ':::', '',
    ':::fold[Fold]', 'Inside', ':::', '',
    ':::steps', '1. First', ':::', '',
    ':::layout{wide}', 'Wide', ':::', '',
    ':pen[Hidden]{hide} :stamp[OK]{green} :mark[Key]{yellow}', '',
    '::video[Demo]{src=./attachments/arm-demo.mp4}', '',
    '::video{youtube=dQw4w9WgXcQ}', '',
    '::embed[Sketch]{snippet=./attachments/sketch.html}', '',
    '::embed[Arm]{page=./attachments/ik-arm}', '',
    '::bookmark[Astro]{url=https://docs.astro.build/}', '',
  ].join('\n'), { flag: 'wx' });
  await mkdir('src/content/about', { recursive: true });
  await writeFile(aboutFile, ['---', 'highlights:', '  - title: 自定义板块', '    desc: 来自 about.md', 'workbench:', '  tools:', '    - name: 测试工具', '  hardware: []', '  questions: []', '---', '', '自我介绍来自 Markdown，:mark[可在后台编辑]。', ''].join(String.fromCharCode(10)));
  build();
  assert.ok(await missing(`dist/insight/${marker}/index.html`), 'draft page leaked');
  assert.ok(await missing(`dist/tags/${marker}/index.html`), 'draft tag leaked');
  assert.ok(await missing('dist/drafts/index.html'), 'draft list leaked');
  assert.ok(await missing(`dist/projects/${marker}/index.html`), 'CMS draft project leaked');
  assert.ok(await missing(`dist/projects/${marker}/attachments`), 'attachments of a draft project were published');
  assert.ok(await missing(`dist/projects/${marker}/note/index.html`), 'document of a draft project leaked');
  assert.ok(await missing(`dist/projects/${marker}/note/attachments`), 'attachments of a draft project child document were published');
  assert.ok(await missing(`dist/tags/${marker}-note/index.html`), 'tag of a hidden document leaked');
  const rss = await readFile('dist/rss.xml', 'utf8');
  assert.ok(!rss.includes(`<title>${marker}</title>`), 'draft leaked to RSS');
  assert.ok(rss.includes(`/test-site/library/${marker}/`), 'library missing from RSS or base lost');
  assert.ok(rss.includes('note-wrap'), 'RSS full text missing rendered margin notes'); // attribute quotes are XML-escaped
  assert.ok(rss.includes('https://example.org/test-site/favicon.svg'), 'RSS full text lost site origin or base');
  const page = await readFile(`dist/library/${marker}/index.html`, 'utf8');
  assert.ok(page.includes('<site-comments') && page.includes(`data-term="library/${marker}"`), 'default comments missing or base leaked into discussion identity');
  assert.ok(!page.includes('data-term="/test-site/'), 'deployment base must not change discussion identity');
  assert.ok(page.includes('data-theme-path="/test-site/giscus/"'), 'comment stylesheet base lost');
  assert.ok(page.includes(`name="giscus:backlink" content="https://example.org/test-site/library/${marker}/"`), 'comment backlink must be canonical, not a preview URL');
  for (const palette of ['blue', 'classic', 'green', 'mono']) for (const mode of ['light', 'dark']) {
    const css = await readFile(`dist/giscus/${palette}-${mode}.css`, 'utf8');
    assert.ok(css.includes('--paper:') && css.includes('.gsc-comment-box'), 'notebook comment theme missing');
    assert.ok(css.includes('/test-site/_astro/'), 'comment font paths lost deployment base');
  }
  assert.ok(page.includes('href="/test-site/"'), 'Markdown link base lost');
  assert.ok(page.includes('src="/test-site/favicon.svg"'), 'Markdown image base lost');
  assert.ok(!(await missing(`dist/tags/${marker}-public/index.html`)), 'library tag route missing');
  for (const tag of ['中文', 'C++', 'C#', 'AI/ML', '..', 'con']) assert.ok(!(await missing(`dist/tags/${tagSlug(tag)}/index.html`)), `tag route missing: ${tag}`);
  const dailiesPage = await readFile('dist/dailies/index.html', 'utf8');
  assert.ok(dailiesPage.includes(`aria-label="${todayIso}`), 'heatmap active day anchor missing accessible aria-label');
  assert.match(dailiesPage, new RegExp(`class="sr-only"[^>]*>${todayIso}`), 'heatmap active day anchor missing .sr-only text');
  assert.ok(dailiesPage.includes('role="status"') && dailiesPage.includes('data-heat-status'), 'heatmap missing live status readout');
  assert.ok(dailiesPage.includes('class="cell l4"') && dailiesPage.includes('aria-hidden="true"'), 'heatmap legend/inactive cells missing aria-hidden');

  const disabled = structuredClone(baseline);
  disabled.sections.library.enabled = false;
  for (const key of ['readingProgress','toc','postMeta','relatedPosts','heatmap','guestbook','nowCard']) disabled.features[key] = false;
  disabled.defaultPalette = 'green';
  await writeFile('src/data/theme.json', JSON.stringify(disabled));
  await writeFile(project, cmsProject.replace('draft: true', 'draft: false'));
  const docFile = `${projectDir}/note/index.md`;
  await writeFile(docFile, (await readFile(docFile, 'utf8')).replace('draft: false', 'draft: false\ncomments: false'));
  build();
  const projectPage = await readFile(`dist/projects/${marker}/index.html`, 'utf8');
  assert.ok(projectPage.includes(`data-term="projects/${marker}"`), 'project comments missing');
  assert.ok(projectPage.includes(`src="/test-site/projects/${marker}/attachments/cover.svg"`), 'bundle cover not resolved next to the entry (or base lost)');
  assert.ok(!(await missing(`dist/projects/${marker}/attachments/demo/index.html`)), 'published attachments not copied');
  assert.ok(projectPage.includes(`<iframe class="embed-page" src="/test-site/projects/${marker}/attachments/demo/"`), 'embedded page not rendered as a same-origin iframe');
  assert.ok(projectPage.includes(`href="/test-site/projects/${marker}/note/"`), 'link to a sibling Markdown file not turned into a page URL');
  assert.ok(projectPage.includes('project-docs') && projectPage.includes('Project note'), 'project page does not list its documents');
  assert.ok(!projectPage.includes('1970-01-01'), 'empty updated became the Unix epoch');
  assert.ok(projectPage.includes('https://github.com/example/project'), 'valid link lost while clearing other links');
  const docPage = await readFile(`dist/projects/${marker}/note/index.html`, 'utf8');
  assert.ok(!docPage.includes('<site-comments'), 'per-document comments=false ignored');
  assert.ok(docPage.includes(`src="/test-site/projects/${marker}/note/attachments/figure.svg"`), 'document attachment not resolved');
  assert.ok(docPage.includes(`href="/test-site/projects/${marker}/"`) && docPage.includes('doc-parent'), 'document page lacks the link back to its project');
  const projectsIndex = await readFile('dist/projects/index.html', 'utf8');
  assert.ok(projectsIndex.includes(`/projects/${marker}/"`) && !projectsIndex.includes(`/projects/${marker}/note/`), 'documents must not appear as projects');
  assert.ok((await readFile('dist/projects/rss.xml', 'utf8')).includes(`/test-site/projects/${marker}/`), 'published CMS project missing from feed');
  assert.ok(await missing(`dist/library/${marker}/index.html`), 'disabled content still built');
  assert.ok(await missing('dist/library/rss.xml'), 'disabled feed still built');
  assert.ok(await missing('dist/library/index.html'), 'disabled index still built');
  assert.deepEqual(JSON.parse(await readFile('dist/catalog/library.json','utf8')),[], 'disabled catalog leaked content');
  assert.ok(!JSON.parse(await readFile('dist/admin/config.yml','utf8')).collections.some(c=>c.name==='library'),'disabled collection still in CMS');
  assert.ok(await missing(`dist/tags/${marker}-public/index.html`), 'disabled tag still built');
  const home = await readFile('dist/index.html', 'utf8');
  assert.ok(!home.includes('<site-comments'), 'comments leaked into index');
  assert.ok(!home.includes('href="/test-site/library/"'), 'disabled section still linked');
  assert.ok(home.includes('data-default-palette="green"'), 'default palette ignored');
  const article = docPage;
  for (const id of ['read-progress', 'toc']) assert.ok(!article.includes(`id="${id}"`), `${id} toggle ignored`);
  assert.equal((article.match(/class="note-wrap"/g) ?? []).length, 3, 'Markdown margin notes missing');
  assert.ok(article.includes('class="mark"'), 'Markdown highlights missing');
  assert.ok(!article.includes(':note[') && !article.includes(':mark['), 'directive syntax leaked into the page');
  // The directive showcase fixture exercises every directive family (docs/SYNTAX.md).
  const showcase = await readFile(`dist/projects/${marker}-showcase/index.html`, 'utf8');
  for (const needle of ['class="sticky sticky-tip"', 'class="note-block"', 'class="photos photos-scatter"', 'class="fold"', 'class="steps-list"', 'class="layout layout-wide"',
    'class="pen pen-hide"', 'class="stamp stamp-green"', 'class="mark mark-yellow"', 'class="media-frame taped media-video"', 'class="media-facade"', 'class="embed-snippet"', 'class="bookmark hand-card is-link"',
    `src="/test-site/projects/${marker}-showcase/attachments/ik-arm/"`, `src="/test-site/projects/${marker}-showcase/attachments/arm-demo.mp4"`, `src="/test-site/projects/${marker}-showcase/attachments/cover.svg"`]) {
    assert.ok(showcase.includes(needle), `showcase page missing ${needle}`);
  }
  assert.ok(!/:::|::video|::embed|:pen\[/.test(showcase.replace(/<code>[\s\S]*?<\/code>/g, '')), 'directive syntax leaked into the showcase page');
  assert.ok(!(await missing(`dist/projects/${marker}-showcase/attachments/ik-arm/index.html`)), 'showcase embed page not published');
  const about = await readFile('dist/about/index.html', 'utf8');
  assert.ok(about.includes('自我介绍来自 Markdown'), 'About intro from src/content/about not rendered');
  assert.ok(about.includes('自定义板块') && about.includes('来自 about.md'), 'About highlights from about.md not rendered');
  assert.ok(about.includes('测试工具') && about.includes('bench-title'), 'About workbench from about.md not rendered');
  for (const comments of [{ ...interactions.comments, enabled: false }, { ...interactions.comments, repoId: '' }]) {
    await writeFile('src/data/interactions.json', JSON.stringify({ autoHideHeader: false, comments }));
    build();
    const html = await readFile(`dist/projects/${marker}/index.html`, 'utf8');
    assert.ok(!html.includes('<site-comments'), 'disabled or unconfigured comments rendered');
    assert.ok(html.includes('data-auto-hide="false"'), 'CMS navigation switch ignored');
  }
  console.log('Production regression passed: comments defaults, per-document opt-out, disabled/unconfigured comments, navigation switch, base paths, bundles, drafts, directives, CMS fields, RSS, tags and features.');
} catch (error) {
  if (error.stdout) console.error(error.stdout.toString().slice(-5000));
  if (error.stderr) console.error(error.stderr.toString().slice(-5000));
  throw error;
} finally {
  await writeFile('src/data/theme.json', original).catch(() => {});
  await writeFile('src/data/interactions.json', originalInteractions).catch(() => {});
  if (originalAbout === undefined) await unlink(aboutFile).catch(() => {}); else await writeFile(aboutFile, originalAbout).catch(() => {});
  if (originalCmsConfig === undefined) await unlink(cmsConfigFile).catch(() => {}); else await writeFile(cmsConfigFile, originalCmsConfig).catch(() => {});
  for (const path of created) await unlink(path).catch(() => {});
  await rm(projectDir, { recursive: true, force: true }).catch(() => {});
  await rm(showcaseDir, { recursive: true, force: true }).catch(() => {});
}
