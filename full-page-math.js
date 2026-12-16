/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. See LICENSE. */
(() => {
  'use strict';
  const MAX_TILES=96, MAX_SIDE=32767, MAX_PIXELS=80000000;
  function plan(width,height,vw,vh) {
    if (![width,height,vw,vh].every(n=>Number.isFinite(n)&&n>0) || width<vw-1 || height<vh-1)
      throw new Error('Invalid page geometry.');
    const cols=Math.ceil(width/vw),rows=Math.ceil(height/vh);
    if(cols*rows>MAX_TILES)throw new Error('Page requires more than '+MAX_TILES+' screenshot tiles. Zoom out or capture a region.');
    const tiles=[];
    for(let row=0;row<rows;row++)for(let col=0;col<cols;col++){
      const x=col*vw,y=row*vh;
      tiles.push({x,y,w:Math.min(vw,width-x),h:Math.min(vh,height-y),scrollX:Math.min(x,Math.max(0,width-vw)),scrollY:Math.min(y,Math.max(0,height-vh))});
    }
    return tiles;
  }
  function canvasSize(width,height,sx,sy) {
    const w=Math.round(width*sx),h=Math.round(height*sy);
    if(!Number.isSafeInteger(w)||!Number.isSafeInteger(h)||w<1||h<1||w>MAX_SIDE||h>MAX_SIDE||w*h>MAX_PIXELS)
      throw new Error('Full image exceeds the safe PNG size (32,767 pixels per side or 80 megapixels). Zoom out or capture a smaller region.');
    return {w,h};
  }
  // Target pixel edges share global rounding; the final clamped viewport is
  // cropped to the still-uncovered part, without duplicated strips.
  function tileRect(tile,actualX,actualY,sx,sy,viewport,bitmap) {
    if(![actualX,actualY,sx,sy,viewport.insetX,viewport.insetY].every(Number.isFinite)||sx<=0||sy<=0)
      throw new Error('Invalid tile geometry.');
    if(Math.abs(actualX-tile.scrollX)>1.5||Math.abs(actualY-tile.scrollY)>1.5)
      throw new Error('The page refused to scroll to the requested position.');
    const dx=Math.round(tile.x*sx),dy=Math.round(tile.y*sy);
    const dw=Math.round((tile.x+tile.w)*sx)-dx,dh=Math.round((tile.y+tile.h)*sy)-dy;
    const vx=viewport.insetX*sx,vy=viewport.insetY*sy;
    const vr=Math.min(bitmap.width,(viewport.insetX+viewport.clientWidth)*sx);
    const vb=Math.min(bitmap.height,(viewport.insetY+viewport.clientHeight)*sy);
    const x1=Math.max(vx,(viewport.insetX+tile.x-actualX)*sx);
    const y1=Math.max(vy,(viewport.insetY+tile.y-actualY)*sy);
    const x2=Math.min(vr,(viewport.insetX+tile.x+tile.w-actualX)*sx);
    const y2=Math.min(vb,(viewport.insetY+tile.y+tile.h-actualY)*sy);
    if(!(x2>x1&&y2>y1&&dw>0&&dh>0))throw new Error('Invalid screenshot tile.');
    return [x1,y1,x2-x1,y2-y1,dx,dy,dw,dh];
  }
  globalThis.PageCaptureMath={plan,canvasSize,tileRect,MAX_TILES};
})();
