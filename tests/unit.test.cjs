'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');
const read=n=>fs.readFileSync(path.join(__dirname,'..',n),'utf8');
class DOMRect {
 constructor(x,y,width,height){Object.assign(this,{x,y,width,height,left:x,top:y,right:x+width,bottom:y+height});}
}
function node(tag,w,h,x=0,y=0,parent=null,role=null){
 const n={tagName:tag,nodeType:1,parentNode:parent,nextSibling:null,childNodes:[],getAttribute:k=>k==='role'?role:null,getBoundingClientRect:()=>new DOMRect(x,y,w,h)};
 if(parent){const prev=parent.childNodes.at(-1);if(prev)prev.nextSibling=n;parent.childNodes.push(n);}
 return n;
}
const ctx=vm.createContext({DOMRect,console});
vm.runInContext(read('region-detector.js'),ctx);
const engine=ctx.RegionSnapDetector;
const doc={ELEMENT_NODE:1,documentElement:{clientWidth:900,clientHeight:650}};
const best=n=>engine.getBestRectForElement(n,doc);
test('original minimum thresholds and preferred region',()=>{
 assert.equal(best(node('DIV',29,50)),null);
 assert.equal(best(node('DIV',50,9)),null);
 assert.equal(best(node('DIV',30,10)).width,30);
 assert.equal(best(node('DIV',85,20)).width,85);
});
test('first qualifying non-heading rectangle wins',()=>{
 const outer=node('DIV',500,600), child=node('P',200,50,20,10,outer);
 assert.equal(best(child).width,200);
});
test('heading climbs to eligible parent',()=>{
 const parent=node('DIV',420,200), h=node('H2',200,35,10,10,parent);
 assert.equal(best(h).width,420);
});
test('explicit ARIA article ancestor wins, oversized article does not',()=>{
 const article=node('DIV',440,300,0,0,null,'article'), para=node('P',200,60,5,5,article);
 assert.equal(best(para).width,440);
 const large=node('DIV',2500,1000,0,0,null,'article'), p=node('P',200,60,0,0,large);
 assert.equal(best(p).width,200);
});
test('Mozilla sibling extension when heading parent too large',()=>{
 const parent=node('DIV',1600,900), h=node('H2',400,40,0,0,parent), sibling=node('P',450,80,0,50,parent);
 const r=best(h);assert.equal(r.width,450);assert.equal(r.height,130);
});
test('viewport-aware maximum',()=>{
 const wide=node('DIV',1400,800);
 assert.equal(engine.detect(0,0,{...doc,elementFromPoint:()=>wide}),null);
 assert.equal(engine.detect(0,0,{...doc,documentElement:{clientWidth:1500,clientHeight:900},elementFromPoint:()=>wide}).width,1400);
});
test('open shadow hit testing and circular host protection',()=>{
 const host=node('DIV',220,120);const child=node('DIV',180,60);
 host.shadowRoot={elementFromPoint:()=>child};
 assert.equal(engine.detect(5,5,{...doc,elementFromPoint:()=>host}).width,180);
 host.shadowRoot={elementFromPoint:()=>host};
 assert.equal(engine.detect(5,5,{...doc,elementFromPoint:()=>host}).width,220);
});
test('same-origin iframe mapping and frame fallback',()=>{
 const f=node('IFRAME',400,300,100,150);Object.assign(f,{offsetWidth:400,offsetHeight:300,clientWidth:398,clientHeight:298,clientLeft:1,clientTop:1,contentWindow:{}});
 const child=node('DIV',180,60,10,20);
 f.contentDocument={...doc,elementFromPoint:()=>child};
 const rect=engine.detect(120,180,{...doc,elementFromPoint:()=>f});
 assert.equal(rect.left,111);assert.equal(rect.top,171);assert.equal(rect.width,180);
 f.contentDocument=null;
 assert.equal(engine.detect(120,180,{...doc,elementFromPoint:()=>f}).width,400);
});
test('shipped manifest is MV3, narrowly permissioned, all files exist',()=>{
 const m=JSON.parse(read('manifest.json'));
 assert.equal(m.manifest_version,3);
 assert.deepEqual(m.permissions,['activeTab','scripting','clipboardWrite']);
 assert.equal(m.host_permissions,undefined);
 assert.equal(m.content_scripts,undefined);
 for(const f of [m.background.service_worker,...Object.values(m.icons)])assert.ok(fs.existsSync(path.join(__dirname,'..',f)));
});
function workerMock(scale,changed=false){
 let listener,activeCb,draw,closed=false,calls=0;
 const noop={addListener(){}};
 const chrome={runtime:{id:'x',onMessage:{addListener(fn){listener=fn;}}},action:{onClicked:noop},windows:{onRemoved:noop},
 tabs:{onActivated:{addListener(fn){activeCb=fn;}},query:async()=>[{id:4}],captureVisibleTab:async()=>{calls++;if(changed)activeCb({windowId:7});return 'data:image/png;base64,AA==';}}};
 const context=vm.createContext({chrome,fetch:async()=>({blob:async()=>({})}),createImageBitmap:async()=>({width:900*scale,height:650*scale,close(){closed=true;}}),
 OffscreenCanvas:class{constructor(w,h){this.w=w;this.h=h;}getContext(){return{drawImage:(...args)=>{draw=args.slice(1);}};}async convertToBlob(){return new Blob(['png']);}},Blob,Uint8Array,btoa,console});
 vm.runInContext(read('background.js'),context);
 const capture=rect=>new Promise(resolve=>listener({type:'region-snap:capture',rect,viewport:{width:900,height:650}},{id:'x',frameId:0,tab:{id:4,windowId:7}},resolve));
 return {capture,get draw(){return draw;},get closed(){return closed;},get calls(){return calls;}};
}
for(const scale of [1,1.25,2])test('PNG crop pixel scaling '+scale,async()=>{
 const w=workerMock(scale),r=await w.capture({left:80,top:100,right:470,bottom:320});
 assert.equal(r.ok,true);assert.equal(r.width,Math.ceil(470*scale)-Math.floor(80*scale));assert.equal(r.height,Math.ceil(320*scale)-Math.floor(100*scale));
 assert.equal(w.draw[0],Math.floor(80*scale));assert.equal(w.closed,true);
});
test('reject invalid selection before capture',async()=>{
 const w=workerMock(1);const res=await w.capture({left:-1,top:0,right:20,bottom:20});assert.equal(res.ok,false);assert.equal(w.calls,0);
});
test('reject changed active tab before returning screenshot',async()=>{
 const w=workerMock(1,true);const res=await w.capture({left:0,top:0,right:20,bottom:20});assert.equal(res.ok,false);assert.match(res.error,/active tab changed/);
});

const mathCtx=vm.createContext({});
vm.runInContext(read('full-page-math.js'),mathCtx);
const math=mathCtx.PageCaptureMath;
const plain=o=>JSON.parse(JSON.stringify(o));
test('single viewport plans a single tile',()=>{
 assert.deepEqual(plain(math.plan(900,650,900,650)),[{x:0,y:0,w:900,h:650,scrollX:0,scrollY:0}]);
});
test('vertical, horizontal and bidirectional tile grids',()=>{
 assert.equal(math.plan(900,2200,900,650).length,4);
 assert.equal(math.plan(2220,650,900,650).length,3);
 const tiles=math.plan(2220,2200,900,650);
 assert.equal(tiles.length,12);
 assert.deepEqual(plain(tiles.at(-1)),{x:1800,y:1950,w:420,h:250,scrollX:1320,scrollY:1550});
 assert.equal(tiles.reduce((area,t)=>area+t.w*t.h,0),2220*2200);
});
test('clamped final tile removes horizontal and vertical overlap and scrollbars',()=>{
 const t=math.plan(2220,2200,900,650).at(-1);
 const viewport={clientWidth:900,clientHeight:650,insetX:0,insetY:0};
 const r=math.tileRect(t,1320,1550,2,2,viewport,{width:1830,height:1330});
 assert.deepEqual(plain(r),[960,800,840,500,3600,3900,840,500]);
});
test('left-side scrollbar inset and fractional pixel rounding produce adjoining destination edges',()=>{
 const tiles=math.plan(1801,1301,899,649),s=1.25;
 const v={clientWidth:899,clientHeight:649,insetX:15,insetY:0},bm={width:Math.round(914*s),height:Math.round(664*s)};
 const result=tiles.map(t=>math.tileRect(t,t.scrollX,t.scrollY,s,s,v,bm));
 assert.equal(result[0][0],18.75);
 assert.equal(result[0][4]+result[0][6],result[1][4]);
 assert.equal(result[0][5]+result[0][7],result[3][5]);
 const last=result.at(-1);
 assert.equal(last[4]+last[6],Math.round(1801*s));
 assert.equal(last[5]+last[7],Math.round(1301*s));
});
test('tile count, canvas side, pixel limit and wrong scroll are rejected',()=>{
 assert.throws(()=>math.plan(100000,100000,900,650),/more than/);
 assert.throws(()=>math.canvasSize(33000,1000,1,1),/safe PNG size/);
 assert.throws(()=>math.canvasSize(10000,10000,1,1),/safe PNG size/);
 assert.deepEqual(plain(math.canvasSize(2000,3000,2,2)),{w:4000,h:6000});
 assert.throws(()=>math.tileRect({scrollX:0,scrollY:0},30,0,1,1,{insetX:0,insetY:0},{width:900,height:650}),/refused/);
});
function fullWorker(){
 let listener,activeCb,draws=[],badges=[],canvasDimensions,closed=0,clock=0,activeId=4;
 const noop={addListener(){}};
 const chrome={runtime:{id:'x',getURL:p=>'chrome-extension://x/'+p,onMessage:{addListener(fn){listener=fn;}}},action:{onClicked:noop,setBadgeText:async({text})=>badges.push(text)},windows:{onRemoved:noop},
 tabs:{onActivated:{addListener(fn){activeCb=fn;}},query:async()=>[{id:activeId}],captureVisibleTab:async()=> 'data:image/png;base64,AA==',create:async()=>({id:9})}};
 const context=vm.createContext({chrome,crypto:require('node:crypto').webcrypto,Date:{now:()=>clock+=1000},setTimeout,
 fetch:async()=>({blob:async()=>({})}),createImageBitmap:async()=>({width:915,height:665,close(){closed++;}}),
 OffscreenCanvas:class{constructor(w,h){this.width=w;this.height=h;canvasDimensions=[w,h];}getContext(){return{drawImage:(...args)=>draws.push(args.slice(1))};}async convertToBlob(){return new Blob(['png']);}},Blob,Uint8Array,btoa,console});
 vm.runInContext(read('full-page-math.js'),context);
 vm.runInContext(read('background.js'),context);
 const sender={id:'x',frameId:0,documentId:'doc',tab:{id:4,windowId:7}};
 return {send:(type,args={},other=sender)=>new Promise(resolve=>listener({type:'page-capture:'+type,...args},other,resolve)),draws,badges,
 get size(){return canvasDimensions;},get closed(){return closed;},switchTab(){activeId=9;activeCb({windowId:7});}};
}
test('worker assembles and exposes a full two-axis PNG preview, all four tiles',async()=>{
 const w=fullWorker(),viewport={width:915,height:665,clientWidth:900,clientHeight:650,insetX:0,insetY:0};
 const start=await w.send('full-start',{viewport,width:1450,height:990});
 assert.equal(start.ok,true);assert.equal(start.tiles,4);
 const tiles=math.plan(1450,990,900,650);
 for(let i=0;i<tiles.length;i++){
  const t=tiles[i],r=await w.send('full-tile',{token:start.token,index:i,x:t.scrollX,y:t.scrollY});
  assert.equal(r.ok,true);assert.equal(r.index,i+1);
 }
 assert.deepEqual(w.size,[1450,990]);assert.equal(w.closed,4);assert.equal(w.draws.length,4);
 assert.deepEqual(w.draws.at(-1),[350,310,550,340,900,650,550,340]);
 const done=await w.send('full-finish',{token:start.token});assert.equal(done.ok,true);assert.equal(done.width,1450);
 assert.ok(done.previewToken);assert.ok(w.badges.includes('100%'));
 assert.equal((await w.send('full-open',{previewToken:done.previewToken})).ok,true);
});
test('worker rejects out-of-order or cancelled full capture',async()=>{
 const w=fullWorker(),viewport={width:915,height:665,clientWidth:900,clientHeight:650,insetX:0,insetY:0};
 const start=await w.send('full-start',{viewport,width:1450,height:990});
 assert.equal((await w.send('full-tile',{token:start.token,index:1,x:0,y:0})).ok,false);
 const next=await w.send('full-start',{viewport,width:1450,height:990});
 assert.equal((await w.send('full-cancel',{token:next.token})).ok,true);
 assert.equal((await w.send('full-tile',{token:next.token,index:0,x:0,y:0})).ok,false);
 assert.equal(w.draws.length,0);
});
test('worker rejects active-tab changes during full-page capture',async()=>{
 const w=fullWorker(),viewport={width:915,height:665,clientWidth:900,clientHeight:650,insetX:0,insetY:0};
 const start=await w.send('full-start',{viewport,width:900,height:650});
 w.switchTab();
 const result=await w.send('full-tile',{token:start.token,index:0,x:0,y:0});
 assert.equal(result.ok,false);assert.match(result.error,/active tab changed/);assert.equal(w.draws.length,0);
});

async function previewHarness({copyFails=false}={}){
 const elems=new Map(),removed=[],timers=[],revoked=[];
 for(const selector of ['#copy','#save','#status','#image','#close','#description']) elems.set(selector,{listeners:{},addEventListener(type,fn){this.listeners[type]=fn;}});
 const ctx=vm.createContext({
  document:{querySelector:s=>elems.get(s)},location:{hash:'#test',pathname:'/preview.html'},
  history:{replaceState(){}},chrome:{runtime:{sendMessage:async()=>({ok:true,mode:'full',png:'data:image/png;base64,AA=='})},
   tabs:{getCurrent:async()=>({id:42}),remove:async id=>{removed.push(id);}}},
  navigator:{clipboard:{write:async()=>{if(copyFails)throw new Error('denied');}}},
  ClipboardItem:class{},fetch:async()=>({blob:async()=>new Blob(['png'])}),Blob,
  URL:{createObjectURL:()=> 'blob:preview',revokeObjectURL:url=>revoked.push(url)},
  window:{close:()=>removed.push('fallback'),addEventListener(){}},
  setTimeout:(callback,delay)=>{timers.push({callback,delay});},console
 });
 await vm.runInContext(read('preview.js'),ctx);
 return {elems,removed,timers,revoked};
}
test('preview successful copy closes only the current preview tab',async()=>{
 const p=await previewHarness();await p.elems.get('#copy').listeners.click();
 assert.deepEqual(p.removed,[42]);
});
test('preview clipboard failure keeps tab open for retry or save',async()=>{
 const p=await previewHarness({copyFails:true});await p.elems.get('#copy').listeners.click();
 assert.deepEqual(p.removed,[]);assert.match(p.elems.get('#status').textContent,/Clipboard access failed/);
});
test('preview save preserves data URL for download and closes after browser handoff',async()=>{
 const p=await previewHarness();const save=p.elems.get('#save');
 assert.equal(save.href,'data:image/png;base64,AA==');
 save.listeners.click({defaultPrevented:false});assert.deepEqual(p.removed,[]);
 assert.ok(p.timers[0].delay>=500);
 await p.timers[0].callback();await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(p.removed,[42]);assert.deepEqual(p.revoked,[]);
});
