"""Verify mobile lessons and navigation in the built textbook."""
from argparse import ArgumentParser
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from playwright.sync_api import expect, sync_playwright


class QuietPages(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def verify(base):
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome")
        for theme in ("light", "dark"):
            page = browser.new_page(viewport={"width":360,"height":700}, color_scheme=theme, reduced_motion="reduce")
            for path, kind in [("java/arrays.html","java"), ("it/lecture-01.html","it"),
                               ("lectures/course.html#04","sql"), ("#java-arrays","java"), ("#04","sql")]:
                page.goto(base+path)
                embedded = path.startswith("#")
                if embedded:
                    expect(page.frame_locator("#frame").locator("body")).to_have_attribute("data-material",kind)
                material = page.frames[-1] if embedded else page.main_frame
                expect(material.locator("body")).to_have_attribute("data-material",kind)
                for width in (320,360,390,430):
                    page.set_viewport_size({"width":width,"height":700})
                    assert page.evaluate("document.documentElement.scrollWidth") == width, (path,width)
                    assert material.evaluate("document.documentElement.scrollWidth") <= width, (path,width,theme)
                    if embedded:
                        rect = page.locator("#frame").bounding_box()
                        assert rect["height"] >= 585 and rect["y"] <= 55, (path,width,rect)
                        controls=[page.locator(sel).bounding_box() for sel in ("#previous-material","#next-material","#reader-practice")]
                        controls=[box for box in controls if box]
                        assert all(box["height"]>=44 and box["x"]>=0 and box["x"]+box["width"]<=width+1 for box in controls),(path,width,controls)
                    if kind in ("java","it"):
                        heading=material.locator("h1:visible").first
                        toggle=material.locator("#outline-toggle" if kind=="java" else ".outline > summary")
                        rect=heading.bounding_box(); menu=toggle.bounding_box()
                        assert rect["y"] < 160 and menu["y"] < 325, (path,width,rect,menu)
                        assert menu["height"] >= 44, (path,width,menu)
                    else:
                        rect=material.locator(".lecture-panel.active").bounding_box()
                        assert rect["y"]+rect["height"]<=701, (path,width,rect)
                if kind in ("java","it"):
                    toggle.click()
                    outline=material.locator("#outline" if kind=="java" else "details.outline")
                    link=outline.locator('a[href^="#"]').first
                    link.click()
                    expect(outline.locator("a").first).to_be_hidden()
                    target=material.locator(":focus")
                    assert target.evaluate("el=>el.id.length>0"), path
                else:
                    menu=material.locator(".lecture-nav.active .sql-contents")
                    menu.locator("summary").click()
                    menu.locator(".nav-btn").nth(1).click()
                    expect(menu.locator(".nav-btn").nth(1)).to_be_hidden()
                    expect(material.locator(".lecture-panel.active .section.active")).to_have_id("l04_where")
                    section=material.locator("#l04_where").bounding_box()
                    assert section["y"]<180, (path,section)
            page.close()
        browser.close()


if __name__=="__main__":
    parser=ArgumentParser()
    parser.add_argument("--site",type=Path,default=Path(__file__).resolve().parents[2]/"build")
    site=parser.parse_args().site.resolve()
    with ThreadingHTTPServer(("127.0.0.1",0),partial(QuietPages,directory=str(site))) as server:
        Thread(target=server.serve_forever,daemon=True).start()
        try:
            verify(f"http://127.0.0.1:{server.server_port}/")
        finally:
            server.shutdown()
    print("PASS mobile reading: direct and embedded lessons, both themes, 320/360/390/430 px, outlines and navigation.")
