/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. See LICENSE. */
(() => {
  'use strict';
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  async function settle(){
    // A timer fallback prevents a suspended animation frame from trapping the
    // original scroll position when switching tabs.
    await Promise.race([new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))),wait(180)]);
    await wait(130);
  }
  async function send(type,args={}){
    const response=await chrome.runtime.sendMessage({type:'page-capture:'+type,...args});
    if(!response?.ok)throw new Error(response?.error||'Full-page capture failed.');
    return response;
  }
  function viewport(){
    const root=document.documentElement,clientWidth=root.clientWidth,clientHeight=root.clientHeight;
    // The left scrollbar on some RTL pages occupies pixels at the viewport's
    // start. Get the root client inset, excluding its actual border.
    const style=getComputedStyle(root);
    const insetX=Math.max(0,Math.min(innerWidth-clientWidth,root.clientLeft-(parseFloat(style.borderLeftWidth)||0)));
    const insetY=Math.max(0,Math.min(innerHeight-clientHeight,root.clientTop-(parseFloat(style.borderTopWidth)||0)));
    return {width:innerWidth,height:innerHeight,clientWidth,clientHeight,insetX,insetY};
  }
  function setTemp(el,prop,value,restore){
    const old=el.style.getPropertyValue(prop),priority=el.style.getPropertyPriority(prop);
    el.style.setProperty(prop,value,'important');
    restore.push(()=>{if(old)el.style.setProperty(prop,old,priority);else el.style.removeProperty(prop);});
  }
  function visibleFixed(host){
    // Avoid duplicate viewport-fixed overlays in subsequent tiles. Restrict
    // changes to fixed elements that were visible in the first tile, and
    // never change their positioning or layout. Sticky elements are left alone.
    const list=[];
    const walker=document.createTreeWalker(document.documentElement,NodeFilter.SHOW_ELEMENT);
    let count=0,el;
    while((el=walker.nextNode())&&count++<20000){
      if(el===host||host.contains(el)||!el.style)continue;
      const style=getComputedStyle(el);
      if(style.position!=='fixed'||style.visibility==='hidden'||style.display==='none')continue;
      const rect=el.getBoundingClientRect();
      if(rect.right>0&&rect.bottom>0&&rect.left<innerWidth&&rect.top<innerHeight)list.push(el);
    }
    return list;
  }
  async function run({host,signal,onProgress}){
    if(visualViewport&&Math.abs(visualViewport.scale-1)>0.01)throw new Error('Reset pinch zoom before capturing. Normal browser zoom is supported.');
    const scroller=document.scrollingElement;
    if(!scroller)throw new Error('This page has no document scroll surface.');
    const original={x:scrollX,y:scrollY};
    const restore=[];
    let token=null,previewToken=null,success=false;
    const check=()=>{
      if(signal.aborted)throw new Error('Full-page capture cancelled.');
      if(document.visibilityState!=='visible'||!document.hasFocus())throw new Error('The tab lost focus. Retry while keeping this tab active.');
    };
    const scroll=(x,y)=>window.scrollTo({left:x,top:y,behavior:'instant'});
    try{
      check();
      // Override smooth scrolling, scroll snapping and anchoring only during capture.
      for(const el of new Set([document.documentElement,document.body,scroller].filter(Boolean))){
        for(const [prop,value] of [['scroll-behavior','auto'],['scroll-snap-type','none'],['overflow-anchor','none']])setTemp(el,prop,value,restore);
      }
      // Discover the actual range on both axes, including negative RTL scroll
      // coordinates. This also avoids guessing the final clamped scroll offset.
      scroll(-1e8,-1e8);await settle();check();
      const min={x:scrollX,y:scrollY};
      scroll(1e8,1e8);await settle();check();
      const max={x:scrollX,y:scrollY};
      const v=viewport(),width=max.x-min.x+v.clientWidth,height=max.y-min.y+v.clientHeight;
      const geometry={width:scroller.scrollWidth,height:scroller.scrollHeight};
      if(Math.abs(geometry.width-width)>2||Math.abs(geometry.height-height)>2)
        throw new Error('Some page content cannot be reached by document scrolling. Try zooming out or capturing a region.');
      const tiles=globalThis.PageCaptureMath.plan(width,height,v.clientWidth,v.clientHeight);
      // Early conservative screen-pixel estimate; the worker validates
      // actual bitmap dimensions before allocating the final canvas.
      globalThis.PageCaptureMath.canvasSize(width,height,devicePixelRatio,devicePixelRatio);
      token=(await send('full-start',{width,height,viewport:v})).token;
      const stable=()=>{
        check();
        const now=viewport();
        if(Object.keys(v).some(key=>Math.abs(now[key]-v[key])>0.01)||
           Math.abs(scroller.scrollWidth-geometry.width)>1||Math.abs(scroller.scrollHeight-geometry.height)>1)
          throw new Error('The page changed size while scrolling. Let content load, then try again.');
      };
      let fixed=[];
      for(let index=0;index<tiles.length;index++){
        const tile=tiles[index];
        stable();scroll(min.x+tile.scrollX,min.y+tile.scrollY);await settle();stable();
        const x=scrollX-min.x,y=scrollY-min.y;
        if(Math.abs(x-tile.scrollX)>1.5||Math.abs(y-tile.scrollY)>1.5)throw new Error('This page does not allow the required scroll position.');
        if(index===0&&tiles.length>1)fixed=visibleFixed(host);
        const response=await send('full-tile',{token,index,x,y});
        stable();
        if(Math.abs(scrollX-min.x-x)>0.01||Math.abs(scrollY-min.y-y)>0.01)throw new Error('Scroll position changed during capture.');
        if(index===0)for(const el of fixed)setTemp(el,'visibility','hidden',restore);
        onProgress?.(response.index,tiles.length);
      }
      check();
      const result=await send('full-finish',{token});
      previewToken=result.previewToken;check();
      success=true;
      return result;
    }finally{
      // Restore scroll while snap/anchoring overrides are still present,
      // then undo every temporary style in reverse order.
      try{scroll(original.x,original.y);}catch{}
      for(let i=restore.length-1;i>=0;i--)try{restore[i]();}catch{}
      if(!success&&(token||previewToken))try{await send('full-cancel',{token,previewToken});}catch{}
    }
  }
  globalThis.PageCaptureFull={run,open:previewToken=>send('full-open',{previewToken}),cancel:(token,previewToken)=>send('full-cancel',{token,previewToken})};
})();
