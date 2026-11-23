const test=require('node:test'),assert=require('node:assert/strict');
const {template,pageGroups}=require('../src/application-menu.cjs');
const i18n=require('../src/i18n.cjs');
const find=(items,id)=>{for(const item of items){if(item.id===id)return item;const child=item.submenu&&find(item.submenu,id);if(child)return child;}};
const make=overrides=>template({state:{setupComplete:true,uiScale:1,appearanceMode:'dark'},profiles:[{id:'a',name:'A'},{id:'b',name:'B'}],recentLibraries:['b','a'],active:'b',context:{ready:true,view:'library'},send:()=>{},...overrides});
test('macOS menu contains the four requested categories, default Window, and all sidebar pages',()=>{
 const menu=make();assert.deepEqual(menu.map(item=>item.role||item.label),['Image Vibe Seeker','File','View','windowMenu','help']);
 assert.deepEqual(menu[1].submenu.map(item=>item.id),['new-tab','new-window',undefined,'open-recent','add-library','open-library-folder',undefined,'close-tab','close-window']);
 assert.deepEqual(find(menu,'open-recent').submenu.map(item=>item.label),['B','A']);
 assert.deepEqual(pageGroups.flatMap(([,pages])=>pages).sort(),['Home','Vibe Search','Path Finder','Turntable','Leaderboard','Batch Delete','Score Oracle','Maintenance','Add-ons','Score and sidecar','Interface','Embedding backends','Embedding models','Experimental','Promos','About'].sort());
 assert.equal(menu.some(item=>item.role==='editMenu'),false);
 assert.equal(menu[0].submenu.find(item=>item.role==='copy').visible,false);
 assert.equal(find(menu,'appearance:dark').checked,true);
});
test('menu actions carry library IDs/page identities, never executable text or arbitrary URLs',()=>{
 const sent=[];const menu=make({send:command=>sent.push(command)});
 find(menu,'recent:a').click();find(menu,'page:Maintenance').click();find(menu,'open-library-folder').click();find(menu,'help-docs').click();find(menu,'zoom-reset').click();
 assert.deepEqual(sent,[{type:'library',id:'a'},{type:'page',page:'Maintenance'},{type:'open-folder'},{type:'link',key:'documentation'},{type:'scale',direction:0}]);
});
test('menu respects startup, first-run setup, modal restrictions, missing libraries and scale limits',()=>{
 for(const context of [{ready:false},{ready:true,view:'library',blocked:true},{ready:true,view:'welcome'},{ready:true,view:'setup'}]) {
  const menu=make({context});assert.equal(find(menu,'add-library').enabled,false);assert.equal(find(menu,'page:Home').enabled,false);assert.equal(find(menu,'open-library-folder').enabled,false);
 }
 const welcome=make({state:{setupComplete:false},context:{ready:true,view:'welcome'}});
 assert.equal(find(welcome,'help-docs').enabled,true);assert.equal(find(welcome,'help-about').enabled,false);
 assert.equal(find(make({profiles:[],active:null}),'open-library-folder').enabled,false);
 assert.equal(find(make({state:{setupComplete:true,uiScale:2}}),'zoom-in').enabled,false);
 assert.equal(find(make({state:{setupComplete:true,uiScale:.75}}),'zoom-out').enabled,false);
});
test('native application menu labels exist in every locale',()=>{
 const english=make();const labels=[];const walk=items=>items.forEach(item=>{if(item.label)labels.push(item.label);if(item.submenu)walk(item.submenu);});walk(english);
 for(const locale of i18n.languages){const catalogue=require('../src/locales/'+locale.id+'.json');for(const label of labels.filter(label=>!['A','B','Image Vibe Seeker'].includes(label)))assert.ok(catalogue[label],locale.id+': '+label);}
});

test('macOS text shortcuts remain available without an Edit category',()=>{
 const {editingCommand}=require('../src/application-menu.cjs');
 const key=key=>({type:'keyDown',meta:true,key});
 for(const [letter,action] of Object.entries({a:'selectAll',c:'copy',v:'paste',x:'cut',z:'undo'}))assert.equal(editingCommand(key(letter)),action);
 assert.equal(editingCommand({...key('z'),shift:true}),'redo');
 assert.equal(editingCommand({...key('v'),shift:true}),'pasteAndMatchStyle');
 for(const input of [{...key('a'),type:'keyUp'},{...key('a'),alt:true},{...key('a'),control:true},{...key('a'),meta:false},{...key('a'),shift:true},key('k')])assert.equal(editingCommand(input),null);
});

test('File groups tab/window actions with standard macOS shortcuts',()=>{
 const sent=[],menu=make({send:command=>sent.push(command)});
 for(const [id,accelerator] of [['new-tab','Cmd+T'],['new-window','Cmd+N'],['close-tab','Cmd+W'],['close-window','Cmd+Shift+W']]) {
  const item=find(menu,id);assert.equal(item.enabled,true);assert.equal(item.accelerator,accelerator);item.click();
 }
 assert.deepEqual(sent.map(c=>c.type),['new-tab','new-window','close-tab','close-window']);
 for (const id of ['new-tab','close-tab']) {
  assert.equal(find(make({context:{ready:true,view:'setup'}}),id).enabled,true);
  assert.equal(find(make({state:{setupComplete:false},context:{ready:true,view:'setup'}}),id).enabled,false);
 }
 assert.equal(find(make({context:{ready:false}}),'new-window').enabled,true);
 assert.equal(find(make({state:{setupComplete:false}}),'new-window').enabled,false);
 assert.equal(find(make({context:{ready:true,blocked:true}}),'new-window').enabled,false);
});
