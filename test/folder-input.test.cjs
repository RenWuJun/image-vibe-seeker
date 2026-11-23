const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
const {folderPath, validateFolder} = require('../src/folder-input.cjs');

test('folder input resolves native absolute, home, Windows drive and UNC paths', () => {
  assert.equal(folderPath('~/旅行 images', path.posix, '/home/user'), '/home/user/旅行 images');
  assert.equal(folderPath('~\\Images', path.win32, 'C:\\Users\\user'), 'C:\\Users\\user\\Images');
  assert.equal(folderPath('C:/Images', path.win32), 'C:\\Images');
  assert.equal(folderPath('\\\\server\\share\\images', path.win32), '\\\\server\\share\\images');
  assert.equal(folderPath('/Volumes/Pictures', path.posix), '/Volumes/Pictures');
  for(const value of ['', 'relative/folder', 'file:///tmp/images', null, 'bad\0path'])
    assert.equal(folderPath(value, path.posix), null);
  assert.equal(folderPath('C:relative', path.win32), null);
});

test('validation distinguishes existing folders, missing paths and ordinary files', async t => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'ivs-folder-input-')));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const folder = path.join(root,'旅行 images');await fs.mkdir(folder);
  assert.deepEqual(await validateFolder(folder),{valid:true,folder,input:folder});
  const missing=path.join(root,'missing');
  assert.equal((await validateFolder(missing)).reason,'missing');
  const file=path.join(root,'photo.png');await fs.writeFile(file,'fixture');
  assert.equal((await validateFolder(file)).reason,'not-directory');
  assert.equal((await validateFolder('relative')).reason,'invalid');
  await fs.symlink(folder,path.join(root,'alias'));
  assert.equal((await validateFolder(path.join(root,'alias'))).folder,folder);
});

test('registered folder detection resolves aliases without confusing sibling or nested folders', async t => {
 const {registeredFolder}=require('../src/folder-input.cjs');
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'ivs-registered-folder-')));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const folder=path.join(root,'Library'),nested=path.join(folder,'nested'),sibling=path.join(root,'Other');
 await fs.mkdir(nested,{recursive:true});await fs.mkdir(sibling);
 const profile={id:'existing',name:'旅行',folder};
 const profiles=[{id:'offline',folder:path.join(root,'missing')},profile];
 assert.equal(await registeredFolder(folder+path.sep,profiles),profile);
 assert.equal(await registeredFolder(path.join(folder,'nested','..'),profiles),profile);
 const alias=path.join(root,'alias');await fs.symlink(folder,alias,process.platform==='win32'?'junction':'dir');
 assert.equal(await registeredFolder(alias,profiles),profile);
 assert.equal(await registeredFolder(nested,profiles),null);
 assert.equal(await registeredFolder(sibling,profiles),null);
 // Respect the actual volume's case semantics, rather than assuming macOS is case-insensitive.
 const variant=path.join(root,'library');
 try {await fs.mkdir(variant);} catch(error) {if(error.code!=='EEXIST')throw error;}
 const a=await fs.stat(folder),b=await fs.stat(variant);
 assert.equal(await registeredFolder(variant,profiles),a.ino===b.ino&&a.dev===b.dev?profile:null);
});

test('Add library blocks an existing folder before database work, but preserves same-attempt retry', async t => {
 const {Features}=require('../src/features.cjs');
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'ivs-duplicate-setup-')));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const features=new Features({root});
 const existing={id:'registered',name:'Existing',folder:root,mode:'sqlite',modelId:'mobileclip2-s0',setupAttemptId:'original',database:path.join(root,'library.sqlite')};
 features.settings.profiles.push(existing);
 const input={addLibrary:true,folder:root,modelId:existing.modelId,setupAttemptId:'new-attempt',database:{mode:'sqlite',replace:true,database:existing.database}};
 features.replaceSetupDatabase=()=>assert.fail('Must not replace a registered library database');
 features.add=()=>assert.fail('Must not add a duplicate');
 await assert.rejects(features.configureSetup(input),/already set up/);
 await assert.rejects(features.configureSetup({...input,database:{mode:'postgres'}}),/already set up/);
 await features.assertNewLibraryFolder({...input,setupAttemptId:'original'});
 await assert.rejects(features.assertNewLibraryFolder({...input,setupAttemptId:'original',modelId:'different-model'}),/already set up/);
 features.settings.profiles=[];
 await features.assertNewLibraryFolder(input);
 assert.deepEqual(await fs.readdir(root),[]);
});
