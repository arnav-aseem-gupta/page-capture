/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. See LICENSE. */
(() => {
  'use strict';
  if (globalThis.__regionSnapSession) {
    globalThis.__regionSnapSession.cancel();
    return;
  }
  if (!document.documentElement || document.contentType !== 'text/html') return;
  const detector = globalThis.RegionSnapDetector;
  const abort = new AbortController(), signal=abort.signal;
  const host=document.createElement('div');
  host.setAttribute('data-region-snap','');
  for(const [key,value] of Object.entries({
    all:'initial',position:'fixed',inset:'0',width:'100vw',height:'100vh',
    margin:'0',padding:'0',border:'0','z-index':'2147483647',
    display:'block',visibility:'visible','pointer-events':'auto',
    transform:'none',opacity:'1','box-sizing':'border-box','color-scheme':'dark'
  })) host.style.setProperty(key,value,'important');
  const shadow=host.attachShadow({mode:'closed'});
  const sheet=new CSSStyleSheet();
  sheet.replaceSync(`
    * {box-sizing:border-box}
    :host {font-family:system-ui,sans-serif;font-size:13px;line-height:1.4;color:#f7fafc}
    #shield {position:absolute;inset:0;cursor:crosshair;overflow:hidden;touch-action:none;user-select:none;outline:none;}
    #shade {position:absolute;inset:0;background:#07172480;pointer-events:none}
    #rect {position:absolute;display:none;box-shadow:0 0 0 100vmax #07172480,inset 0 0 0 2px #5de5ca;pointer-events:none}
    #rect.selected {pointer-events:auto;cursor:move;box-shadow:0 0 0 100vmax #07172480,inset 0 0 0 2px #5de5ca;}
    #size {position:absolute;top:0;left:0;transform:translateY(-100%);padding:4px 8px;border-radius:5px 5px 0 0;background:#15354a;color:#fff;font:600 11px system-ui;white-space:nowrap;pointer-events:none}
    .handle {position:absolute;width:13px;height:13px;background:#f6fffc;border:2px solid #187964;border-radius:3px;display:none;pointer-events:auto;touch-action:none}
    .selected .handle{display:block}
    [data-edge="nw"] {left:0;top:0;transform:translate(-50%,-50%);cursor:nwse-resize}
    [data-edge="n"] {left:50%;top:0;transform:translate(-50%,-50%);cursor:ns-resize}
    [data-edge="ne"] {right:0;top:0;transform:translate(50%,-50%);cursor:nesw-resize}
    [data-edge="e"] {right:0;top:50%;transform:translate(50%,-50%);cursor:ew-resize}
    [data-edge="se"] {right:0;bottom:0;transform:translate(50%,50%);cursor:nwse-resize}
    [data-edge="s"] {left:50%;bottom:0;transform:translate(-50%,50%);cursor:ns-resize}
    [data-edge="sw"] {left:0;bottom:0;transform:translate(-50%,50%);cursor:nesw-resize}
    [data-edge="w"] {left:0;top:50%;transform:translate(-50%,-50%);cursor:ew-resize}
    #hint,#toolbar,#notice {position:absolute;display:flex;align-items:center;gap:8px;background:#15354a;color:#f7fafc;border:1px solid #527287;border-radius:9px;padding:8px;box-shadow:0 6px 25px #0005;pointer-events:auto;cursor:default;}
    #hint {flex-wrap:wrap;justify-content:center;left:50%;top:12px;transform:translateX(-50%);white-space:nowrap;max-width:calc(100% - 20px)}
    #hint span {padding-left:5px;white-space:normal}
    #toolbar {display:none;flex-wrap:wrap;max-width:calc(100% - 12px)}
    #notice {left:50%;bottom:12px;transform:translateX(-50%);display:none;max-width:90%;color:#fff}
    button {font:600 12px system-ui;border:0;border-radius:6px;padding:8px 12px;background:#34556a;color:#fff;cursor:pointer;white-space:nowrap}
    button:hover {background:#486c82}
    button:focus-visible {outline:2px solid #f9e2a2;outline-offset:2px}
    #copy {color:#0a342e;background:#6be4cc}
    #copy:hover {background:#9af3e2}
    #shield[aria-busy=true]{cursor:wait}
    `);
  shadow.adoptedStyleSheets=[sheet];
  const shield=document.createElement('div');
  shield.id='shield';shield.tabIndex=-1;shield.setAttribute('role','dialog');shield.setAttribute('aria-label','Page Capture screenshot selection');
  // Constant extension-owned markup; no page/user text is inserted as HTML.
  // Build nodes instead of innerHTML to support pages enforcing Trusted Types.
  function el(tag,id,parent,text) {
    const n=document.createElement(tag);if(id)n.id=id;if(text)n.textContent=text;parent.append(n);return n;
  }
  const shade=el('div','shade',shield), box=el('div','rect',shield), size=el('div','size',box);
  for(const edge of ['nw','n','ne','e','se','s','sw','w']) {
    const h=el('div','',box);h.className='handle';h.dataset.edge=edge;
  }
  const hint=el('div','hint',shield);
  const help=el('span','',hint,'Click an element or drag an area • Esc to cancel');
  const full=el('button','full-page',hint,'Full page');
  const closeHint=el('button','cancel-hint',hint,'Cancel');
  const toolbar=el('div','toolbar',shield);
  const copy=el('button','copy',toolbar,'Copy image');
  const save=el('button','save',toolbar,'Save PNG');
  const reset=el('button','reset',toolbar,'Reselect');
  const fullSelected=el('button','full-selected',toolbar,'Full page');
  const close=el('button','cancel',toolbar,'Cancel');
  const notice=el('div','notice',shield);notice.setAttribute('role','status');
  shadow.append(shield);document.documentElement.append(host);
  const previousFocus=document.activeElement;
  let state='hover', region=null, gesture=null, lastPoint=null, raf=0, alive=true, noticeTimer=0;
  let fullAbort=null;
  globalThis.__regionSnapSession={cancel:()=>{if(fullAbort)fullAbort.abort();else cleanup();}};
  // Focus the overlay to prevent page keyboard shortcuts; restore on exit.
  shield.focus({preventScroll:true});
  const on=(node,type,fn,opts={})=>node.addEventListener(type,fn,{...opts,signal});
  const limits=()=>({width:Math.min(innerWidth,document.documentElement.clientWidth||innerWidth),height:Math.min(innerHeight,document.documentElement.clientHeight||innerHeight)});
  const clamp=(v,min,max)=>Math.max(min,Math.min(max,v));
  const point=e=>{const {width,height}=limits();return {x:clamp(e.clientX,0,width),y:clamp(e.clientY,0,height)};};
  function normalize(a,b) {return {left:Math.min(a.x,b.x),top:Math.min(a.y,b.y),right:Math.max(a.x,b.x),bottom:Math.max(a.y,b.y)};}
  function clip(r) {
    if(!r)return null;
    const {width,height}=limits();
    const result={left:clamp(r.left,0,width),top:clamp(r.top,0,height),right:clamp(r.right,0,width),bottom:clamp(r.bottom,0,height)};
    return result.right>result.left&&result.bottom>result.top?result:null;
  }
  function draw() {
    const selected=state==='selected'||state==='adjust';
    shade.style.display=region?'none':'block';
    box.style.display=region?'block':'none';
    box.classList.toggle('selected', selected);
    hint.style.display=state==='hover'?'flex':'none';
    toolbar.style.display=state==='selected'?'flex':'none';
    if(!region)return;
    const {left,top,right,bottom}=region;
    Object.assign(box.style,{left:left+'px',top:top+'px',width:(right-left)+'px',height:(bottom-top)+'px'});
    size.textContent=Math.round(right-left)+' × '+Math.round(bottom-top);
    size.style.transform=top<26?'none':'translateY(-100%)';
    if(state==='selected'){
      const {width,height}=limits();
      const w=toolbar.offsetWidth,h=toolbar.offsetHeight;
      const x=clamp(right-w,6,Math.max(6,width-w-6));
      const y=bottom+h+12<=height?bottom+8:top-h-8>=6?top-h-8:clamp(bottom-h-8,6,Math.max(6,height-h-6));
      Object.assign(toolbar.style,{left:x+'px',top:y+'px'});
    }
  }
  function detect(p) {
    // Synchronously hide our shield for Firefox-style actual DOM hit-testing.
    host.style.setProperty('visibility','hidden','important');
    try {return clip(detector.detect(p.x,p.y));}
    catch {return null;}
    finally {host.style.setProperty('visibility','visible','important');}
  }
  function hover(p) {
    lastPoint=p;
    if(raf)return;
    raf=requestAnimationFrame(()=>{raf=0;if(alive&&state==='hover'&&lastPoint){region=detect(lastPoint);draw();}});
  }
  function showNotice(text) {
    notice.textContent=text;notice.style.display='flex';clearTimeout(noticeTimer);
    noticeTimer=setTimeout(()=>notice.style.display='none',5500);
  }
  function cleanup() {
    if(!alive)return;
    alive=false;abort.abort();cancelAnimationFrame(raf);clearTimeout(noticeTimer);
    host.remove();delete globalThis.__regionSnapSession;
    if(previousFocus?.isConnected)try{previousFocus.focus({preventScroll:true});}catch{}
  }
  function reselect() {state='hover';gesture=null;region=null;draw();if(lastPoint)hover(lastPoint);}
  function suppress(e){e.preventDefault();e.stopImmediatePropagation();}
  on(shield,'pointerdown',e=>{
    if(state==='full'){suppress(e);return;}
    if(e.button!==0||state==='capture'||e.target.closest('button,#hint,#notice,#toolbar'))return;
    const p=point(e);
    if(state==='hover'){
      const initial=detect(p);
      gesture={start:p,initial,pointer:e.pointerId,kind:'new'};
      region=initial;state='pending';
    } else if(state==='selected'){
      if(!e.target.closest('#rect'))return;
      gesture={start:p,initial:{...region},pointer:e.pointerId,kind:e.target.dataset.edge||'move'};
      state='adjust';
    } else return;
    suppress(e);shield.setPointerCapture(e.pointerId);draw();
  });
  on(shield,'pointermove',e=>{
    const p=point(e);
    if(state==='hover') {if(!e.target.closest('#hint,#notice'))hover(p);return;}
    if(!gesture||gesture.pointer!==e.pointerId)return;
    suppress(e);
    const dx=p.x-gesture.start.x,dy=p.y-gesture.start.y;
    if(state==='pending'&&Math.hypot(dx,dy)>=4) state='drag';
    if(state==='drag')region=normalize(gesture.start,p);
    if(state==='adjust'){
      const r=gesture.initial,{width,height}=limits(),kind=gesture.kind;
      if(kind==='move'){
        const x=clamp(dx,-r.left,width-r.right),y=clamp(dy,-r.top,height-r.bottom);
        region={left:r.left+x,right:r.right+x,top:r.top+y,bottom:r.bottom+y};
      }else{
        const next={...r};
        if(kind.includes('w'))next.left=clamp(r.left+dx,0,r.right-1);
        if(kind.includes('e'))next.right=clamp(r.right+dx,r.left+1,width);
        if(kind.includes('n'))next.top=clamp(r.top+dy,0,r.bottom-1);
        if(kind.includes('s'))next.bottom=clamp(r.bottom+dy,r.top+1,height);
        region=next;
      }
    }
    draw();
  });
  on(shield,'pointerup',e=>{
    if(!gesture||gesture.pointer!==e.pointerId)return;
    suppress(e);
    const p=point(e);
    if(state==='pending') {
      region=Math.hypot(p.x-gesture.start.x,p.y-gesture.start.y)>=4?normalize(gesture.start,p):gesture.initial;
    } else if(state==='drag')region=normalize(gesture.start,p);
    gesture=null;
    if(shield.hasPointerCapture(e.pointerId))shield.releasePointerCapture(e.pointerId);
    region=clip(region);
    if(region){state='selected';draw();}
    else{state='hover';draw();}
  });
  on(shield,'pointercancel',()=>{if(gesture)reselect();});
  on(shield,'lostpointercapture',()=>{if(gesture)reselect();});
  on(shield,'click',e=>{e.stopPropagation();if(!e.target.closest('button'))e.preventDefault();});
  on(shield,'contextmenu',suppress);
  on(shield,'wheel',e=>{if(state!=='hover')e.preventDefault();},{passive:false});
  on(window,'scroll',()=>{if(state==='hover'&&lastPoint)hover(lastPoint);else if(state!=='capture'&&state!=='full'&&state!=='hover')reselect();},{passive:true,capture:true});
  on(window,'resize',()=>{if(state==='full')fullAbort?.abort();else if(state!=='capture')reselect();});
  on(window,'keydown',e=>{
    if(e.key==='Escape'){suppress(e);if(state==='full')fullAbort?.abort();else if(state!=='capture')cleanup();}
    else if(state==='full'){suppress(e);}
    else if(state==='selected'&&e.key==='Enter'&&!e.composedPath().some(n=>n.tagName==='BUTTON')){suppress(e);perform('copy');}
    else if(state==='selected'&&e.key.startsWith('Arrow')){
      suppress(e);const step=e.shiftKey?10:1,{width,height}=limits();
      const dx=clamp(e.key==='ArrowLeft'?-step:e.key==='ArrowRight'?step:0,-region.left,width-region.right);
      const dy=clamp(e.key==='ArrowUp'?-step:e.key==='ArrowDown'?step:0,-region.top,height-region.bottom);
      region={left:region.left+dx,right:region.right+dx,top:region.top+dy,bottom:region.bottom+dy};draw();
    }
  },{capture:true});
  on(closeHint,'click',cleanup);on(close,'click',cleanup);on(reset,'click',reselect);
  on(copy,'click',()=>perform('copy'));on(save,'click',()=>perform('save'));
  on(full,'click',performFull);on(fullSelected,'click',performFull);
  on(document,'visibilitychange',()=>{if(document.visibilityState!=='visible')fullAbort?.abort();});
  async function performFull(){
    if(state!=='hover'&&state!=='selected')return;
    fullAbort=new AbortController();
    state='full';gesture=null;region=null;cancelAnimationFrame(raf);raf=0;
    // Transparent but interactive shield prevents the user from accidentally
    // clicking the page during automatic scrolling. Badge shows progress.
    host.style.setProperty('opacity','0','important');
    shield.setAttribute('aria-busy','true');
    shield.focus({preventScroll:true});
    let result;
    try{
      result=await globalThis.PageCaptureFull.run({host,signal:fullAbort.signal});
      if(fullAbort.signal.aborted)throw new Error('Full-page capture cancelled.');
      // The original page has already been restored before switching tabs.
      await globalThis.PageCaptureFull.open(result.previewToken);
      cleanup();
    }catch(e){
      if(result?.previewToken)globalThis.PageCaptureFull.cancel(null,result.previewToken).catch(()=>{});
      if(!alive)return;
      if(fullAbort.signal.aborted){cleanup();return;}
      host.style.setProperty('opacity','1','important');
      shield.removeAttribute('aria-busy');
      reselect();showNotice(e.message||'Full-page capture failed.');
    }finally{fullAbort=null;}
  }
  function pngBlob(png) {
    const bytes=Uint8Array.from(atob(png.slice(png.indexOf(',')+1)),c=>c.charCodeAt(0));
    return new Blob([bytes],{type:'image/png'});
  }
  async function capture() {
    const viewport={width:innerWidth,height:innerHeight};
    const initialScroll={x:scrollX,y:scrollY};
    if(visualViewport && Math.abs(visualViewport.scale-1)>0.01)throw new Error('Reset pinch zoom before capturing. Browser zoom is supported.');
    const rect={...region};
    // Hide UI before requesting browser compositor pixels.
    host.style.setProperty('display','none','important');
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    await new Promise(resolve=>setTimeout(resolve,70));
    if(!alive||!document.hasFocus()||viewport.width!==innerWidth||viewport.height!==innerHeight||scrollX!==initialScroll.x||scrollY!==initialScroll.y)
      throw new Error('Page focus or size changed. Select again.');
    const result=await chrome.runtime.sendMessage({type:'region-snap:capture',rect,viewport});
    if(!result?.ok)throw new Error(result?.error||'Screenshot failed.');
    if(!alive||viewport.width!==innerWidth||viewport.height!==innerHeight||scrollX!==initialScroll.x||scrollY!==initialScroll.y)throw new Error('The viewport changed. Select again.');
    return result;
  }
  async function perform(action) {
    if(state!=='selected'||!region)return;
    state='capture';shield.setAttribute('aria-busy','true');
    const pending=capture();
    // Pass a promise into ClipboardItem immediately, preserving the click activation.
    let clipboard;
    if(action==='copy'&&navigator.clipboard?.write&&typeof ClipboardItem!=='undefined'){
      try{clipboard=navigator.clipboard.write([new ClipboardItem({'image/png':pending.then(r=>pngBlob(r.png))})]).then(()=>true,()=>false);}
      catch{}
    }
    try{
      const result=await pending;
      if(!alive)return;
      if(action==='save'){
        const url=URL.createObjectURL(pngBlob(result.png));
        const a=el('a','',shadow);a.href=url;a.download='page-capture-'+new Date().toISOString().replace(/[:.]/g,'-')+'.png';a.click();a.remove();
        setTimeout(()=>URL.revokeObjectURL(url),30000);
      } else if(!(await clipboard)){
        const response=await chrome.runtime.sendMessage({type:'region-snap:preview-open',png:result.png});
        if(!response?.ok)throw new Error(response?.error||'Could not open copy preview.');
      }
      cleanup();
    }catch(e){
      if(!alive)return;
      host.style.setProperty('display','block','important');
      state='selected';shield.removeAttribute('aria-busy');region=clip(region);
      if(!region)reselect();else draw();
      showNotice(e.message||'Capture failed.');
    }
  }
  draw();
})();
