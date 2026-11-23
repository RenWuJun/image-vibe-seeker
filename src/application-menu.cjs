const i18n = require('./i18n.cjs');
const pageGroups = [
  ['Library', ['Home','Vibe Search','Path Finder','Turntable','Leaderboard','Batch Delete','Score Oracle']],
  ['Manage this library', ['Maintenance','Add-ons','Score and sidecar']],
  ['Settings', ['Interface','Embedding backends','Embedding models','Experimental','Promos','About']],
];
function template({state = {}, profiles = [], recentLibraries = [], active, context = {}, send}) {
  const t = key => i18n.t(i18n.m(key));
  const available = context.ready && !context.blocked;
  const navigate = available && state.setupComplete && ['library','backends','models'].includes(context.view);
  const item = (id,label,command,options={}) => ({id,label:t(label),enabled:!!available,click:()=>send(command),...options});
  const page = name => item(`page:${name}`,name,{type:'page',page:name},{enabled:!!navigate});
  const recent = [...new Set([active,...recentLibraries,...profiles.map(p=>p.id)].filter(Boolean))]
    .map(id=>profiles.find(p=>p.id===id)).filter(Boolean);
  const appearance = mode => item(`appearance:${mode}`,{dark:'Dark mode',light:'Light mode',system:'Follow system appearance'}[mode],{type:'appearance',mode}, {type:'radio',checked:state.appearanceMode===mode});
  return [
    {label:'Image Vibe Seeker',submenu:[
      item('app-about','About Image Vibe Seeker',{type:'page',page:'About'},{enabled:!!navigate}),
      item('app-settings','Settings',{type:'page',page:'Interface'},{enabled:!!navigate,accelerator:'Cmd+,'}),
      {type:'separator'},{role:'hide'},{role:'hideOthers'},{role:'unhide'},{type:'separator'},{role:'quit'},
      // Keep standard text editing accelerators without adding an Edit category.
      ...['undo','redo','cut','copy','paste','selectAll'].map(role=>({role,visible:false,acceleratorWorksWhenHidden:true})),
    ]},
    {label:t('File'),submenu:[
      item('new-tab','New tab',{type:'new-tab'},{enabled:!!available && !!state.setupComplete,accelerator:'Cmd+T'}),
      item('new-window','New window',{type:'new-window'},{enabled:!!state.setupComplete && (!context.ready || !context.blocked),accelerator:'Cmd+N'}),
      {type:'separator'},
      {id:'open-recent',label:t('Open recent'),enabled:!!navigate,submenu:recent.length ? recent.map(p=>({id:`recent:${p.id}`,label:p.name,click:()=>send({type:'library',id:p.id})})) : [{label:t('No libraries yet'),enabled:false}]},
      item('add-library','Add library',{type:'add-library'},{enabled:!!navigate}),
      item('open-library-folder','Open current library folder',{type:'open-folder'},{enabled:!!navigate && profiles.some(p=>p.id===active)}),
      {type:'separator'},
      item('close-tab','Close tab',{type:'close-tab'},{enabled:!!available && !!state.setupComplete,accelerator:'Cmd+W'}),
      item('close-window','Close window',{type:'close-window'},{accelerator:'Cmd+Shift+W'}),
    ]},
    {label:t('View'),submenu:[
      ...pageGroups.map(([label,pages])=>({label:t(label),submenu:pages.map(page)})),
      {type:'separator'},
      item('toggle-sidebar',state.sidebarHidden?'Show sidebar':'Hide sidebar',{type:'sidebar'},{enabled:!!navigate,accelerator:'Cmd+\\'}),
      item('zoom-in','Zoom in',{type:'scale',direction:1},{enabled:!!available && (state.uiScale||1)<2,accelerator:'Cmd+Plus'}),
      item('zoom-out','Zoom out',{type:'scale',direction:-1},{enabled:!!available && (state.uiScale||1)>.75,accelerator:'Cmd+-'}),
      item('zoom-reset','Reset UI scale',{type:'scale',direction:0},{accelerator:'Cmd+0'}),
      {role:'togglefullscreen',label:t(context.fullscreen?'Exit fullscreen':'Enter fullscreen'),enabled:!!available},
      {type:'separator'},appearance('dark'),appearance('light'),appearance('system'),
    ]},
    {role:'windowMenu'},
    {role:'help',label:t('Help'),submenu:[
      item('help-about','About Image Vibe Seeker',{type:'page',page:'About'},{enabled:!!navigate}),
      item('help-updates','Check for updates',{type:'updates'},{enabled:!!navigate}),
      item('help-docs','Documentation',{type:'link',key:'documentation'}),
      item('help-github','GitHub',{type:'link',key:'repository'}),
      item('help-issues','Report an issue',{type:'link',key:'issues'}),
    ]},
  ];
}
function editingCommand(input) {
  if (input.type !== 'keyDown' || !input.meta || input.control || input.alt) return null;
  const key = input.key?.toLowerCase();
  if (input.shift) return key === 'z' ? 'redo' : key === 'v' ? 'pasteAndMatchStyle' : null;
  return {a:'selectAll',c:'copy',v:'paste',x:'cut',z:'undo'}[key] || null;
}
module.exports = {template,pageGroups,editingCommand};
