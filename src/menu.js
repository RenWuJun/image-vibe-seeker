// Native menus invoke the same renderer workflows as in-window controls.
(() => {
  let last = '', scheduled = false, preferences = Promise.resolve();
  function blocked() {
    return !!document.querySelector('dialog[open]') || !!document.getElementById('workspace')?.inert || !!document.fullscreenElement;
  }
  function publish() {
    scheduled = false;
    const context = {ready:true,view:window.setupNavigation.current(),blocked:blocked()};
    const signature = JSON.stringify(context);
    if (last === signature) return;
    last = signature;
    window.desktop.menuState(context).catch(()=>{});
  }
  function schedule() {if (!scheduled) {scheduled=true;queueMicrotask(publish);}}
  for (const event of ['app:view','workspace:page','fullscreenchange']) window.addEventListener(event,schedule);
  new MutationObserver(schedule).observe(document.body,{attributes:true,subtree:true,attributeFilter:['inert','open']});
  window.desktop.onMenuAction(command => {
    if (blocked()) return;
    if (command.type === 'new-tab') {window.appTabs.newTab();return;}
    if (command.type === 'close-tab') {window.appTabs.closeActiveTab();return;}
    if (command.type === 'close-window') {window.desktop.closeWindow();return;}
    const navigate = ['page','library','add-library','open-folder','updates','sidebar'].includes(command.type);
    if (navigate && !['library','backends','models'].includes(window.setupNavigation.current())) return;
    if (['scale','appearance','sidebar'].includes(command.type)) preferences = preferences.then(() => window.workspaceNavigation.executeMenu(command));
    else window.workspaceNavigation.executeMenu(command);
  });
  i18n.ready.then(schedule);
})();
