const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const sharp = require('sharp');
const { thumbnail } = require('../src/thumbnail.cjs');
test('thumbnails fit portrait and landscape bounds without stretching or square padding', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ivs-fit-'));
  t.after(() => fs.rm(root, { recursive:true, force:true }));
  for (const [width,height] of [[1600,400],[400,1600],[120,60]]) {
    const file=path.join(root, `${width}-${height}.png`);
    await sharp({create:{width,height,channels:3,background:'#888'}}).png().toFile(file);
    const result=await thumbnail(file,800);
    const info=await sharp(Buffer.from(result.split(',')[1],'base64')).metadata();
    assert.equal(info.width/info.height,width/height);
    assert.ok(info.width<=800 && info.height<=800);
    assert.ok(info.width<=width && info.height<=height);
  }
});
test('thumbnail dimensions follow EXIF orientation', async t => {
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'ivs-orientation-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const file=path.join(root,'rotated.jpg');
  await sharp({create:{width:120,height:60,channels:3,background:'#888'}}).withMetadata({orientation:6}).jpeg().toFile(file);
  const info=await sharp(Buffer.from((await thumbnail(file)).split(',')[1],'base64')).metadata();
  assert.equal(info.width,60);assert.equal(info.height,120);
});
