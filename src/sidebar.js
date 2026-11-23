(() => {
  const workspace=document.getElementById('workspace');
  const resize=document.getElementById('sidebar-resize');
  const sidebar=document.getElementById('sidebar');
  let animationTimer;
  const reducedMotion=matchMedia('(prefers-reduced-motion: reduce)');
  function stopAnimation() { clearTimeout(animationTimer); document.body.classList.remove('sidebar-animating'); }
  function animateToggle() {
    if (reducedMotion.matches) return;
    clearTimeout(animationTimer);
    document.body.classList.add('sidebar-animating');
    animationTimer=setTimeout(stopAnimation,260);
  }
  reducedMotion.addEventListener('change',stopAnimation);
  const hide=document.getElementById('sidebar-hide');
  const show=document.getElementById('sidebar-show');
  const status=document.getElementById('sidebar-status');
  const settingsToggle=document.getElementById('settings-toggle');
  const settingsContent=document.getElementById('settings-content');
  settingsToggle.addEventListener('click',()=>{
    const expanded=settingsToggle.getAttribute('aria-expanded')!=='true';
    if(!expanded && settingsContent.contains(document.activeElement)) settingsToggle.focus();
    settingsToggle.setAttribute('aria-expanded',String(expanded));
    settingsToggle.closest('.sidebar-settings').classList.toggle('expanded',expanded);
    settingsContent.inert=!expanded;
    settingsContent.setAttribute('aria-hidden',String(!expanded));
  });
  let width=220, hidden=false, drag=null, touched=false, pendingSaves=0;
  const maximum=()=>Math.max(160,Math.min(420,Math.floor(innerWidth*0.45)));
  const clamp=value=>Math.max(160,Math.min(maximum(),value));
  function paint() {
    const visibleWidth=clamp(width);
    document.documentElement.style.setProperty('--sidebar-width',`${visibleWidth}px`);
    workspace.classList.toggle('sidebar-hidden',hidden);
    sidebar.inert=hidden;
    sidebar.setAttribute('aria-hidden',String(hidden));
    document.documentElement.style.setProperty('--titlebar-sidebar-width',`${hidden ? 48 : visibleWidth}px`);
    show.hidden=!hidden;
    resize.setAttribute('aria-valuemin','160');
    resize.setAttribute('aria-valuemax',String(maximum()));
    resize.setAttribute('aria-valuenow',String(Math.round(visibleWidth)));
    resize.setAttribute('aria-valuetext',`${Math.round(visibleWidth)} pixels`);
  }
  async function save() {
    touched=true;status.hidden=true;pendingSaves++;
    try {await window.desktop.setSidebar({width,hidden});}
    catch(error){i18n.text(status, error.message);status.hidden=false;}
    finally {pendingSaves--;}
  }
  hide.addEventListener('click',()=>{animateToggle();hidden=true;paint();show.focus();save();});
  show.addEventListener('click',()=>{animateToggle();hidden=false;paint();hide.focus();save();});
  resize.addEventListener('pointerdown',event=>{
    if(event.button!==0)return;
    stopAnimation();
    touched=true;drag={id:event.pointerId,start:width};
    resize.setPointerCapture(event.pointerId);resize.focus();
    document.body.classList.add('sidebar-resizing');event.preventDefault();
  });
  resize.addEventListener('pointermove',event=>{
    if(!drag || drag.id!==event.pointerId)return;
    width=clamp(event.clientX-workspace.getBoundingClientRect().left);paint();
  });
  function finish(event,cancel=false) {
    if(!drag || drag.id!==event.pointerId)return;
    if(cancel)width=drag.start;
    const id=drag.id;drag=null;
    document.body.classList.remove('sidebar-resizing');
    if(resize.hasPointerCapture(id))resize.releasePointerCapture(id);
    paint();if(!cancel)save();
  }
  resize.addEventListener('pointerup',event=>finish(event));
  resize.addEventListener('pointercancel',event=>finish(event,true));
  resize.addEventListener('lostpointercapture',event=>finish(event,true));
  resize.addEventListener('keydown',event=>{
    if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
    stopAnimation();
    event.preventDefault();touched=true;
    width=clamp(event.key==='Home'?160:event.key==='End'?maximum():clamp(width)+(event.key==='ArrowLeft'?-1:1)*(event.shiftKey?40:10));
    paint();save();
  });
  resize.addEventListener('dblclick',()=>{stopAnimation();width=220;paint();save();});
  window.addEventListener('resize',()=>{stopAnimation();paint();});
  window.desktop.state().then(state=>{
    if(touched)return;
    width=state.sidebarWidth ?? 220;hidden=state.sidebarHidden===true;paint();
  }).catch(error=>{i18n.text(status, error.message);status.hidden=false;});
  window.desktop.onState(state => {
    // An earlier save can emit while the next local resize is still pending.
    if (drag || pendingSaves) return;
    const nextHidden = state.sidebarHidden === true;
    if (hidden !== nextHidden) animateToggle();
    width = state.sidebarWidth ?? width; hidden = nextHidden; paint();
  });
  paint();
})();
