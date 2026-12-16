/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. See LICENSE. */
'use strict';
// Worker and content script share geometry logic.
if(typeof importScripts==='function')importScripts('full-page-math.js');
const inflight = new Set();
const activationEpoch = new Map();
const previews = new Map();
const fullSessions=new Map();
let captureQueue=Promise.resolve(),lastCaptureAt=0;
const bump = windowId => activationEpoch.set(windowId, (activationEpoch.get(windowId) || 0) + 1);
chrome.tabs.onActivated.addListener(({windowId}) => bump(windowId));
chrome.windows.onRemoved.addListener(id => activationEpoch.delete(id));
chrome.action.onClicked.addListener(async tab => {
  if (!tab.id || inflight.has(tab.id)) return;
  inflight.add(tab.id);
  try {
    await chrome.scripting.executeScript({target:{tabId:tab.id},files:['region-detector.js','full-page-math.js','full-page.js','overlay.js']});
    await chrome.action.setBadgeText({tabId:tab.id,text:''});
    await chrome.action.setTitle({tabId:tab.id,title:'Page Capture — region or full-page capture'});
  } catch (e) {
    await chrome.action.setBadgeBackgroundColor({tabId:tab.id,color:'#b45309'}).catch(()=>{});
    await chrome.action.setBadgeText({tabId:tab.id,text:'!'}).catch(()=>{});
    await chrome.action.setTitle({tabId:tab.id,title:'Page Capture cannot run on this page. Try a normal website.'}).catch(()=>{});
  } finally { inflight.delete(tab.id); }
});
async function assertActive(tab, epoch) {
  const [active] = await chrome.tabs.query({active:true,windowId:tab.windowId});
  if (active?.id !== tab.id || (activationEpoch.get(tab.windowId)||0) !== epoch)
    throw new Error('The active tab changed. Please try again.');
}
// Chromium allows at most two captureVisibleTab calls per second. Serialize
// all region and full-page captures across tabs and space them conservatively.
function captureActive(tab,epoch){
  const work=captureQueue.then(async()=>{
    const delay=Math.max(0,560-(Date.now()-lastCaptureAt));
    if(delay)await new Promise(resolve=>setTimeout(resolve,delay));
    await assertActive(tab,epoch);
    lastCaptureAt=Date.now();
    const image=await chrome.tabs.captureVisibleTab(tab.windowId,{format:'png'});
    await assertActive(tab,epoch);
    return image;
  });
  captureQueue=work.catch(()=>{});
  return work;
}
async function pngData(canvas,limit=32*1024*1024){
  const blob=await canvas.convertToBlob({type:'image/png'});
  if(blob.size>limit)throw new Error('The PNG is too large to transfer safely. Zoom out and retry.');
  const bytes=new Uint8Array(await blob.arrayBuffer()),chunks=[];
  for(let i=0;i<bytes.length;i+=16384)chunks.push(String.fromCharCode(...bytes.subarray(i,i+16384)));
  return 'data:image/png;base64,'+btoa(chunks.join(''));
}
function badge(tabId,text){
  chrome.action.setBadgeText({tabId,text}).catch(()=>{});
}
function dropSession(tabId){
  fullSessions.delete(tabId);badge(tabId,'');
}
function matching(sender,message){
  const s=fullSessions.get(sender.tab.id);
  if(!s||s.token!==message.token||s.documentId!==sender.documentId||s.expires<Date.now())
    throw new Error('Full-page capture session expired. Try again.');
  return s;
}
async function fullStart(sender,message){
  const tab=sender.tab,v=message.viewport;
  if(!v||![v.width,v.height,v.clientWidth,v.clientHeight,v.insetX,v.insetY,message.width,message.height].every(Number.isFinite)||
     v.width<=0||v.height<=0||v.clientWidth<=0||v.clientHeight<=0||v.insetX<0||v.insetY<0||
     v.insetX+v.clientWidth>v.width+0.01||v.insetY+v.clientHeight>v.height+0.01)
    throw new Error('Invalid viewport.');
  const tiles=PageCaptureMath.plan(message.width,message.height,v.clientWidth,v.clientHeight);
  for(const [id,s] of fullSessions)if(s.expires<Date.now())dropSession(id);
  if(fullSessions.size&&!fullSessions.has(tab.id))throw new Error('A full-page capture is already running in another tab.');
  const epoch=activationEpoch.get(tab.windowId)||0;
  await assertActive(tab,epoch);
  const token=crypto.randomUUID();
  fullSessions.set(tab.id,{token,tab,documentId:sender.documentId,epoch,viewport:v,width:message.width,height:message.height,tiles,index:0,expires:Date.now()+30000});
  badge(tab.id,'0%');
  return {token,tiles:tiles.length};
}
async function fullTile(sender,message){
  const s=matching(sender,message);
  if(s.busy||message.index!==s.index||s.index>=s.tiles.length)throw new Error('Unexpected screenshot tile.');
  s.busy=true;
  try{
    const t=s.tiles[s.index];
    if(Math.abs(message.x-t.scrollX)>1.5||Math.abs(message.y-t.scrollY)>1.5)throw new Error('Page scroll changed during capture.');
    const raw=await captureActive(s.tab,s.epoch);
    const bitmap=await createImageBitmap(await (await fetch(raw)).blob());
    try{
      if(fullSessions.get(s.tab.id)!==s)throw new Error('Capture cancelled.');
      const sx=bitmap.width/s.viewport.width,sy=bitmap.height/s.viewport.height;
      if(!s.canvas){
        const {w,h}=PageCaptureMath.canvasSize(s.width,s.height,sx,sy);
        s.canvas=new OffscreenCanvas(w,h);s.ctx=s.canvas.getContext('2d',{alpha:false});
        if(!s.ctx)throw new Error('Could not allocate full-page image.');
        s.sx=sx;s.sy=sy;
      }
      if(Math.abs(sx-s.sx)>0.000001||Math.abs(sy-s.sy)>0.000001)throw new Error('Screenshot scale changed. Retry without resizing or zooming.');
      const tile=PageCaptureMath.tileRect(t,message.x,message.y,sx,sy,s.viewport,bitmap);
      s.ctx.drawImage(bitmap,...tile);
    }finally{bitmap.close();}
    s.index++;s.expires=Date.now()+30000;
    badge(s.tab.id,Math.round(100*s.index/s.tiles.length)+'%');
    return {index:s.index};
  }finally{s.busy=false;}
}
async function fullFinish(sender,message){
  const s=matching(sender,message);
  if(s.busy||s.index!==s.tiles.length||!s.canvas)throw new Error('Capture is incomplete.');
  await assertActive(s.tab,s.epoch);
  s.busy=true;
  try{
    const png=await pngData(s.canvas);
    if(fullSessions.get(s.tab.id)!==s)throw new Error('Capture cancelled.');
    const token=crypto.randomUUID();
    for(const [key,value] of previews)if(value.expires<Date.now())previews.delete(key);
    previews.set(token,{png,mode:'full',owner:s.tab.id,expires:Date.now()+120000});
    return {previewToken:token,width:s.canvas.width,height:s.canvas.height};
  }finally{if(fullSessions.get(s.tab.id)===s)dropSession(s.tab.id);}
}
async function crop(tab, data) {
  const {rect, viewport} = data;
  if (!rect || !viewport || ![rect.left,rect.top,rect.right,rect.bottom,viewport.width,viewport.height].every(Number.isFinite) ||
    viewport.width <= 0 || viewport.height <= 0 || rect.left < 0 || rect.top < 0 ||
    rect.right > viewport.width || rect.bottom > viewport.height || rect.right <= rect.left || rect.bottom <= rect.top)
    throw new Error('Invalid selection. Please select another area.');
  const epoch = activationEpoch.get(tab.windowId)||0;
  const raw = await captureActive(tab,epoch);
  // Scale against actual screenshot pixels, not an assumed devicePixelRatio.
  const bitmap = await createImageBitmap(await (await fetch(raw)).blob());
  try {
    const sx=bitmap.width/viewport.width, sy=bitmap.height/viewport.height;
    const x=Math.max(0,Math.floor(rect.left*sx)), y=Math.max(0,Math.floor(rect.top*sy));
    const right=Math.min(bitmap.width,Math.ceil(rect.right*sx)), bottom=Math.min(bitmap.height,Math.ceil(rect.bottom*sy));
    const w=right-x,h=bottom-y;
    if(w<=0||h<=0) throw new Error('Empty crop.');
    const canvas=new OffscreenCanvas(w,h);
    canvas.getContext('2d').drawImage(bitmap,x,y,w,h,0,0,w,h);
    const blob=await canvas.convertToBlob({type:'image/png'});
    const bytes=new Uint8Array(await blob.arrayBuffer());
    const chunks=[];
    for(let i=0;i<bytes.length;i+=16384) chunks.push(String.fromCharCode(...bytes.subarray(i,i+16384)));
    return {png:'data:image/png;base64,'+btoa(chunks.join('')),width:w,height:h};
  } finally { bitmap.close(); }
}
chrome.runtime.onMessage.addListener((message,sender,reply)=>{
  if(sender.id!==chrome.runtime.id) return;
  const type=message?.type;
  if(type==='region-snap:preview-get' && sender.url?.startsWith(chrome.runtime.getURL('preview.html'))) {
    const entry=previews.get(message.token); previews.delete(message.token);
    reply(entry && entry.expires>Date.now()?{ok:true,png:entry.png,mode:entry.mode}:{ok:false,error:'The temporary image expired. Capture again.'});
    return;
  }
  if(!sender.tab || sender.frameId!==0) return;
  if(type==='page-capture:full-start'||type==='page-capture:full-tile'||type==='page-capture:full-finish'){
    const fn=type.endsWith('start')?fullStart:type.endsWith('tile')?fullTile:fullFinish;
    fn(sender,message).then(result=>reply({ok:true,...result}),e=>{
      const existing=fullSessions.get(sender.tab.id);
      if(type.endsWith('start')||existing?.token===message.token)dropSession(sender.tab.id);
      reply({ok:false,error:String(e.message||e)});
    });
    return true;
  }
  if(type==='page-capture:full-cancel'){
    if(fullSessions.get(sender.tab.id)?.token===message.token)dropSession(sender.tab.id);
    if(previews.get(message.previewToken)?.owner===sender.tab.id)previews.delete(message.previewToken);
    reply({ok:true});return;
  }
  if(type==='page-capture:full-open'){
    const entry=previews.get(message.previewToken);
    if(!entry||entry.owner!==sender.tab.id||entry.expires<Date.now()){reply({ok:false,error:'Full-page image expired.'});return;}
    chrome.tabs.create({url:chrome.runtime.getURL('preview.html')+'#'+message.previewToken,active:true})
      .then(()=>reply({ok:true}),e=>reply({ok:false,error:String(e.message||e)}));
    return true;
  }
  if(type==='region-snap:capture') {
    crop(sender.tab,message).then(result=>reply({ok:true,...result}),e=>reply({ok:false,error:String(e.message||e)}));
    return true;
  }
  if(type==='region-snap:preview-open') {
    if(typeof message.png!=='string'||!message.png.startsWith('data:image/png;base64,')) {reply({ok:false,error:'Invalid PNG.'});return;}
    const token=crypto.randomUUID();
    for(const [key,value] of previews) if(value.expires<Date.now()) previews.delete(key);
    previews.set(token,{png:message.png,expires:Date.now()+120000});
    chrome.tabs.create({url:chrome.runtime.getURL('preview.html')+'#'+token,active:true})
      .then(()=>reply({ok:true}),e=>{previews.delete(token);reply({ok:false,error:String(e.message||e)});});
    return true;
  }
});
