'use strict';
const copy=document.querySelector('#copy'),save=document.querySelector('#save'),status=document.querySelector('#status'),image=document.querySelector('#image');
// Only close this extension preview tab, never the originating page.
async function closePreview(){
  try{
    const tab=await chrome.tabs.getCurrent();
    if(tab?.id!=null){await chrome.tabs.remove(tab.id);return;}
  }catch{}
  window.close();
}
document.querySelector('#close').addEventListener('click',closePreview);
(async()=>{
  try{
    const token=location.hash.slice(1);
    history.replaceState(null,'',location.pathname);
    const result=await chrome.runtime.sendMessage({type:'region-snap:preview-get',token});
    if(!result?.ok)throw new Error(result?.error||'Image unavailable.');
    if(result.mode==='full')document.querySelector('#description').textContent='Full-page capture complete. Copy or save the stitched image.';
    else document.querySelector('#description').textContent='Direct clipboard access was unavailable on the original webpage. Copy or save your image here.';
    const blob=await (await fetch(result.png)).blob();
    const url=URL.createObjectURL(blob);
    image.src=url;image.hidden=false;save.href=result.png;save.hidden=false;save.download='page-capture-'+new Date().toISOString().replace(/[:.]/g,'-')+'.png';
    copy.disabled=false;status.textContent='Ready.';
    copy.addEventListener('click',async()=>{
      try{await navigator.clipboard.write([new ClipboardItem({'image/png':blob})]);status.textContent='Copied to clipboard.';await closePreview();}
      catch(e){status.textContent='Clipboard access failed. You can still save the PNG.';}
    });
    // A download link uses its own data URL, rather than the preview blob
    // URL, so closing the tab cannot revoke its source. Let the native
    // click default action hand the download to the browser before closing.
    save.addEventListener('click',event=>{
      if(event.defaultPrevented)return;
      status.textContent='Download started.';
      setTimeout(()=>{if(!event.defaultPrevented)closePreview();},700);
    });
    window.addEventListener('pagehide',()=>URL.revokeObjectURL(url),{once:true});
  }catch(e){status.textContent=e.message||'Image unavailable.';}
})();
