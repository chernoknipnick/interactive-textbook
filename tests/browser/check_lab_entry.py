"""Verify the entry points, instructions, SQL overview and initial editor on desktop and phone."""
from playwright.sync_api import sync_playwright,expect
from pathlib import Path
from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
import threading,functools,sys,contextlib
from urllib.parse import urlparse
import re
class Quiet(SimpleHTTPRequestHandler):
 def log_message(self,*a):pass
@contextlib.contextmanager
def site():
 if len(sys.argv)>1 and sys.argv[1].startswith('https:'):
    yield sys.argv[1].rstrip('/')+'/'
 else:
    with ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(Path(__file__).resolve().parents[2]/'build'))) as server:
        threading.Thread(target=server.serve_forever,daemon=True).start()
        try: yield f'http://127.0.0.1:{server.server_port}/'
        finally:server.shutdown()
def check(page):
 assert page.evaluate('document.documentElement.scrollWidth <= innerWidth+1'),page.url
 assert page.locator('a[href="#practice"],a[href*="practice.html"]:not([href*="it/"])').count()==0,page.url
def run():
 with site() as url,sync_playwright() as pw:
    b=pw.chromium.launch(channel='chrome',headless=True)
    for width,theme in [(1366,'light'),(360,'dark')]:
        ctx=b.new_context(viewport={'width':width,'height':860},color_scheme=theme,reduced_motion="reduce")
        p=ctx.new_page()
        p.set_default_timeout(20000)
        p.goto(url,wait_until='domcontentloaded')
        for part in ['#library','#java','#java-practice','#all-practice']:
            p.goto(url+part)
            btn=p.get_by_role('link',name="Начать ЛР1",exact=True)
            expect(btn).to_have_count(1)
            expect(btn).to_be_visible()
            expect(btn).to_have_attribute("href","java-lab/?task=lr1-int")
            check(p)
            if part=='#java-practice':
                btn.scroll_into_view_if_needed()
                expect(p.locator('#java-work-cards .lab-sheet').first).to_have_attribute('href','#java-work-lab01')
                if '--screens' in sys.argv:p.screenshot(path=f'../labs-{width}.png')
        p.locator('#all-java-work-cards .lab-sheet').first.click()
        expect(p).to_have_url(url+'#java-work-lab01')
        top=p.locator('#reader-practice')
        expect(top).to_have_text('К практическим работам')
        expect(top).to_have_attribute('href','#java-practice')
        frame=p.frame_locator('#frame')
        expect(frame.locator('a.lab-start')).to_be_visible()
        expect(frame.locator('a.lab-start')).to_have_text('Начать ЛР1')
        frame.locator('a.lab-start').click()
        expect(p).to_have_url(url+'java-lab/?task=lr1-int')
        expect(p.locator('#exercisePicker')).to_have_value('lr1-int')
        expect(p.locator('#instruction')).to_contain_text('Проверить решение')
        expect(p.locator('#run')).to_be_enabled()
        check(p)
        p.locator('.jump-code').click()
        expect(p.locator('#editorTitle')).to_be_in_viewport()
        if '--screens' in sys.argv:p.screenshot(path=f'../editor-{width}.png')
        ctx.close()
        print('OK',width,theme,flush=True)
    b.close()
if __name__=='__main__':run()