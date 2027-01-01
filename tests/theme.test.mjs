import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,readFile,mkdir,writeFile,rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { themeSchema, sectionKeys, resolveNav } from '../src/utils/theme.mjs';
import { setup } from '../scripts/setup.mjs';
import { makeCmsConfig } from '../cms.config.mjs';

test('theme defaults are neutral, profiles validate, and invalid configuration stays strict',async()=>{
  const defaults=themeSchema.parse({});
  assert.equal(defaults.sections.insight.enabled,true);
  assert.equal(defaults.sections.academic.enabled,false);
  assert.equal(defaults.home.hero,'doodle');assert.equal(defaults.academic.topics.length,0);
  assert.equal(defaults.guestbook.web3formsKey,'');assert.equal(defaults.features.guestbook,false);
  assert.deepEqual(defaults.customLinks,[]);
  for(const profile of ['minimal','research','knowledge'])themeSchema.parse(JSON.parse(await readFile(new URL('../examples/config/'+profile+'.json',import.meta.url),'utf8')));
  for(const value of [{lang:'typo'},{features:{toc:'false'}},{library:{pageSize:0}},{sections:{typo:{enabled:true}}}])assert.equal(themeSchema.safeParse(value).success,false);
  const cms=makeCmsConfig({repo:'owner/theme',siteUrl:'https://example.com',theme:defaults});
  assert.deepEqual(cms.collections.filter(x=>x.folder).map(x=>x.name),['insight']);
  assert.ok(cms.collections.find(x=>x.name==='settings').files.some(x=>x.name==='theme'));
});

test('CMS settings cover all site.json and theme.json keys, enforce rotate patterns, and localize to en',async()=>{
  const siteJson=JSON.parse(await readFile(new URL('../src/data/site.json',import.meta.url),'utf8'));
  const themeJson=JSON.parse(await readFile(new URL('../src/data/theme.json',import.meta.url),'utf8'));
  const parsedTheme=themeSchema.parse(themeJson);
  const zhCms=makeCmsConfig({repo:'owner/site',siteUrl:'https://example.com',theme:{...parsedTheme,lang:'zh'}});
  const enCms=makeCmsConfig({repo:'owner/site',siteUrl:'https://example.com',theme:{...parsedTheme,lang:'en'}});

  for(const [lang,cms] of [['zh',zhCms],['en',enCms]]){
    const settings=cms.collections.find(c=>c.name==='settings');
    const siteFields=settings.files.find(f=>f.name==='site').fields;
    const themeFields=settings.files.find(f=>f.name==='theme').fields;

    for(const key of Object.keys(siteJson)){
      assert.ok(siteFields.some(f=>f.name===key),`${lang}: settings.site missing key ${key}`);
    }
    const signoffsField=siteFields.find(f=>f.name==='signoffs');
    assert.equal(signoffsField.widget,'list');
    assert.equal(signoffsField.required,false);

    for(const key of Object.keys(themeJson)){
      assert.ok(themeFields.some(f=>f.name===key),`${lang}: settings.theme missing key ${key}`);
    }
    const customLinksField=themeFields.find(f=>f.name==='customLinks');
    assert.equal(customLinksField.widget,'list');
    assert.equal(customLinksField.required,false);
    const hrefField=customLinksField.fields.find(f=>f.name==='href');
    assert.equal(hrefField.pattern[0],'^(https?://|mailto:|/|#)');

    const sectionsField=themeFields.find(f=>f.name==='sections');
    assert.deepEqual(sectionsField.fields.map(f=>f.name),sectionKeys);
    for(const key of sectionKeys){
      const rotateField=sectionsField.fields.find(f=>f.name===key).fields.find(f=>f.name==='rotate');
      assert.equal(rotateField.pattern[0],'^-?\\d+(\\.\\d+)?deg$',`${lang}: sections.${key}.rotate pattern`);
      assert.ok(rotateField.hint && rotateField.hint.includes('deg'),`${lang}: sections.${key}.rotate hint`);
      if(lang==='en'){
        assert.doesNotMatch(rotateField.pattern[1],/\p{Script=Han}/u);
        assert.doesNotMatch(rotateField.hint,/\p{Script=Han}/u);
      }
    }

    if(lang==='en'){
      assert.equal(signoffsField.label,'Sign-off lines');
      assert.equal(customLinksField.label,'Custom navigation links');
      assert.equal(hrefField.label,'Link URL');
      assert.doesNotMatch(hrefField.pattern[1],/\p{Script=Han}/u);
      assert.doesNotMatch(hrefField.hint,/\p{Script=Han}/u);
    }
  }
});

test('themeSchema accepts null cleared optional fields and still rejects invalid rotate or URLs',()=>{
  const parsed=themeSchema.parse({
    navLabels:null,
    customLinks:null,
    home:{hero:'doodle',badge:null,armIdle:false},
    academic:{topics:null},
    guestbook:{web3formsKey:null},
  });
  assert.deepEqual(parsed.navLabels,{});
  assert.deepEqual(parsed.customLinks,[]);
  assert.equal(parsed.home.badge,'');
  assert.deepEqual(parsed.academic.topics,[]);
  assert.equal(parsed.guestbook.web3formsKey,'');

  // Strict checks remain active for malformed non-empty values
  assert.equal(themeSchema.safeParse({sections:{academic:{enabled:true,rotate:'-1'}}}).success,false);
  assert.equal(themeSchema.safeParse({customLinks:[{label:'Bad',href:'javascript:alert(1)'}]}).success,false);
  assert.equal(themeSchema.safeParse({customLinks:[{label:'',href:'https://example.com'}]}).success,false);
  assert.equal(themeSchema.safeParse({navigation:[{label:'Bad',href:'ftp://example.com'}]}).success,false);
  assert.equal(themeSchema.safeParse({customLinks:[{label:'CV',href:'https://example.com',extra:true}]}).success,false);
});

test('resolveNav renders built-in items, legacy inline links, and customLinks without duplicates',()=>{
  const theme=themeSchema.parse({
    sections:{
      academic:{enabled:true,label:'Academic'},
      insight:{enabled:true,label:'Writing'},
      dailies:{enabled:false},
      library:{enabled:false},
      projects:{enabled:false},
    },
    navigation:['home','academic',{label:'CV',href:'https://example.com/cv'},'about'],
    customLinks:[
      {label:'CV',href:'https://example.com/cv'},
      {label:'GitHub',href:'https://github.com/example'},
      {label:'Duplicate About',href:'/about/'},
    ],
  });
  const sections=Object.fromEntries(sectionKeys.map(key=>[key,{enabled:theme.sections[key].enabled,label:theme.sections[key].label || key,href:'/'+key+'/'}]));
  const extra={home:'Home',tags:'Tags',about:'About',archive:'Archive',guestbook:'Guestbook'};
  assert.deepEqual(resolveNav(theme,sections,extra),[
    {label:'Home',href:'/'},
    {label:'Academic',href:'/academic/'},
    {label:'CV',href:'https://example.com/cv'},
    {label:'About',href:'/about/'},
    {label:'GitHub',href:'https://github.com/example'},
  ]);
});
test('first-use setup writes a neutral profile, dry-run preserves files and existing personal settings are protected',async()=>{
  const root=await mkdtemp(join(tmpdir(),'notebook-setup-'));
  try{
    await mkdir(join(root,'src/data'),{recursive:true});await mkdir(join(root,'examples/config'),{recursive:true});
    await writeFile(join(root,'src/data/site.json'),JSON.stringify({author:'Your Name',title:'Margin Notes',url:'https://example.com'}));
    await writeFile(join(root,'examples/config/minimal.json'),await readFile(new URL('../examples/config/minimal.json',import.meta.url)));
    const answers={author:'Alex',title:'Alex’s notebook',lang:'en',profile:'minimal',url:'https://alex.example'};
    await setup({root,answers,dryRun:true});assert.match(await readFile(join(root,'src/data/site.json'),'utf8'),/Your Name/);
    await setup({root,answers});const theme=JSON.parse(await readFile(join(root,'src/data/theme.json'),'utf8'));
    assert.equal(theme.lang,'en');assert.equal(theme.sections.library.enabled,false);
    assert.equal(JSON.parse(await readFile(join(root,'src/data/interactions.json'),'utf8')).comments.enabled,false);
    await assert.rejects(setup({root,answers}),/Existing personal settings/);
  }finally{await rm(root,{recursive:true,force:true});}
});
