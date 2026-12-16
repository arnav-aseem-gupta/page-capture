"""Optional integration tests (requires Python Playwright, Pillow, Chromium).
Run from any directory: python tests/browser_test.py
The copied TEST manifest adds host access solely so automation can invoke the
extension without a human clicking the toolbar. The shipped manifest does not.
"""
import contextlib, functools, http.server, json, os, pathlib, shutil, tempfile, threading
from playwright.sync_api import sync_playwright
from PIL import Image

ROOT=pathlib.Path(__file__).resolve().parents[1]
CHROME=os.environ.get("CHROMIUM", "/usr/bin/chromium")
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*args): pass
def launch(p, profile, ext, scale=1):
    return p.chromium.launch_persistent_context(str(profile),executable_path=CHROME,headless=True,ignore_default_args=["--disable-extensions"],
      args=["--no-sandbox",f"--disable-extensions-except={ext}",f"--load-extension={ext}"],
      viewport={"width":900,"height":650},device_scale_factor=scale,accept_downloads=True)
def worker(ctx):
    return ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event("serviceworker",timeout=20000)
def js_worker_load(w):
    return w.evaluate("""async()=>{const [t]=await chrome.tabs.query({active:true,currentWindow:true});
      await chrome.scripting.executeScript({target:{tabId:t.id},files:['region-detector.js','full-page-math.js','full-page.js','overlay.js']});
      return t.id;}""")
def actual_rect(w, tab, x,y):
    return w.evaluate("""async ({tab,x,y})=>{const [r]=await chrome.scripting.executeScript({target:{tabId:tab},func:(x,y)=>{
      const d=globalThis.RegionSnapDetector.detect(x,y);return d&&[d.left,d.top,d.width,d.height];},args:[x,y]});return r.result;}""",{"tab":tab,"x":x,"y":y})
# actual_rect called while overlay is inactive only, after detector injection.
def detector_only(w):
    return w.evaluate("""async()=>{const [t]=await chrome.tabs.query({active:true,currentWindow:true});await chrome.scripting.executeScript({target:{tabId:t.id},files:['region-detector.js']});return t.id;}""")
def main():
    with tempfile.TemporaryDirectory() as temp, sync_playwright() as p:
        tmp=pathlib.Path(temp)
        with http.server.ThreadingHTTPServer(("127.0.0.1",0),functools.partial(Quiet,directory=str(ROOT/"tests"))) as server:
            thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
            url=f"http://127.0.0.1:{server.server_port}/fixture.html"
            original=launch(p,tmp/"original",ROOT)
            assert worker(original).url.endswith("/background.js")
            original.close();print("PASS: shipped manifest loads and MV3 worker starts")
            ext=tmp/"test-extension";shutil.copytree(ROOT,ext)
            manifest=json.loads((ext/"manifest.json").read_text());manifest["host_permissions"]=["<all_urls>"]
            (ext/"manifest.json").write_text(json.dumps(manifest))
            for scale in (1,2):
                ctx=launch(p,tmp/f"profile-{scale}",ext,scale)
                page=ctx.pages[0];page.goto(url);page.bring_to_front()
                w=worker(ctx);tab=detector_only(w)
                assert actual_rect(w,tab,120,125)==[80,100,420,240]
                assert actual_rect(w,tab,120,200)==[80,100,420,240]
                assert actual_rect(w,tab,110,415)==[100,410,40,20]
                assert actual_rect(w,tab,110,453) is None
                assert actual_rect(w,tab,310,420)==[300,400,240,140]
                assert actual_rect(w,tab,620,420)==[600,400,140,60]
                print(f"PASS: actual DOM article, heading, small, tiny, standalone and shadow tests at scale {scale}")
                js_worker_load(w)
                page.mouse.move(120,125);page.wait_for_timeout(150);page.mouse.click(120,125);page.wait_for_timeout(150)
                # Toolbar anchored at bottom-right of selection. Read closed shadow via extension API.
                def inspect():
                    return w.evaluate("""async tab=>{const [r]=await chrome.scripting.executeScript({target:{tabId:tab},func:()=>{
                      const host=document.querySelector('[data-region-snap]');if(!host)return null;
                      const root=chrome.dom.openOrClosedShadowRoot(host);
                      const a=root.getElementById('rect').getBoundingClientRect(), b=root.getElementById('save').getBoundingClientRect();
                      return {rect:[a.x,a.y,a.width,a.height],save:[b.x+b.width/2,b.y+b.height/2],notice:root.getElementById('notice').textContent};}});return r.result;}""",tab)
                sel=inspect();assert sel["rect"]==[80,100,420,240],sel
                # Resize from bottom-right inward.
                page.mouse.move(500,340);page.mouse.down();page.mouse.move(470,320,steps=5);page.mouse.up()
                sel=inspect();assert sel["rect"]==[80,100,390,220],sel
                with page.expect_download(timeout=15000) as event: page.mouse.click(*sel["save"])
                d=event.value; path=tmp/f"capture-{scale}.png";d.save_as(path)
                im=Image.open(path);assert im.size==(390*scale,220*scale),im.size
                assert im.convert("RGB").getpixel((5,5))==(228,58,54),im.getpixel((5,5))
                assert inspect() is None
                print(f"PASS: click, resize, real screenshot PNG and clean pixels at device scale {scale}: {im.size}")
                page.wait_for_timeout(600)
                js_worker_load(w)
                page.mouse.move(550,175);page.mouse.down();page.mouse.move(700,300,steps=8);page.mouse.up()
                sel=inspect();assert sel["rect"]==[550,175,150,125],sel
                page.keyboard.press("Escape");assert inspect() is None
                print(f"PASS: manual drag and Escape at scale {scale}")
                page.goto(url.replace('fixture.html','full-page-fixture.html'));page.bring_to_front()
                page.evaluate("window.scrollTo(120,180)")
                original_scroll=page.evaluate("[scrollX,scrollY]")
                tab=js_worker_load(w)
                full_button=w.evaluate("""async tab=>{const [r]=await chrome.scripting.executeScript({target:{tabId:tab},func:()=>{
                  const root=chrome.dom.openOrClosedShadowRoot(document.querySelector('[data-region-snap]'));
                  const b=root.getElementById('full-page').getBoundingClientRect();
                  return [b.x+b.width/2,b.y+b.height/2];}});return r.result;}""",tab)
                with ctx.expect_page(timeout=30000) as result: page.mouse.click(*full_button)
                preview=result.value;preview.wait_for_selector('#image:not([hidden])',timeout=20000)
                assert page.evaluate("[scrollX,scrollY]")==original_scroll
                with preview.expect_download(timeout=15000) as event: preview.click('#save')
                path=tmp/f"full-{scale}.png";event.value.save_as(path);im=Image.open(path).convert("RGB")
                assert im.size==(1700*scale,1400*scale),im.size
                for (x,y),rgb in [((400,400),(184,49,56)),((1200,400),(32,111,185)),((400,1100),(32,128,88)),((1200,1100),(171,117,21))]:
                    assert im.getpixel((x*scale,y*scale))==rgb
                print(f"PASS: two-axis stitched full PNG and restored scroll at scale {scale}: {im.size}")
                if not preview.is_closed():
                    preview.wait_for_event("close", timeout=5000)
                ctx.close()
            server.shutdown()
if __name__=="__main__":main()
