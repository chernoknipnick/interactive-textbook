"""Offline navigation and visual smoke checks for the textbook, including the neural lab.

Run python tests/browser/check_textbook_routes.py from a checkout with Playwright and
Chrome. The default build is a temporary copy. Use --report for the measured ratios
and --screenshots for local QA only. No account is created, no remote access is needed.
"""

from argparse import ArgumentParser
from collections import Counter
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
from urllib.parse import unquote, urlsplit

from playwright.sync_api import sync_playwright, expect, Error as PlaywrightError

ROOT = Path(__file__).resolve().parents[2]
BASE = "https://book.example.test/interactive-textbook/"
PREFIX = urlsplit(BASE).path

# Sample painted text against its nearest solid background. Ignore gradients,
# disabled controls and translucent ancestors rather than guessing their colors.
MEASURE = r"""root => {
  const page = root.ownerDocument, seen=new Set(), contrast=[], clipped=[];
  const cv=page.createElement('canvas').getContext('2d',{willReadFrequently:true});
  const cache=new Map();
  function color(s) {
    if(!cache.has(s)){
      cv.clearRect(0,0,1,1); cv.fillStyle=s; cv.fillRect(0,0,1,1);
      cache.set(s,[...cv.getImageData(0,0,1,1).data].map(x=>x/255));
    }
    return cache.get(s);
  }
  const lum = c => c.slice(0,3).reduce((s,v,i)=>s+[.2126,.7152,.0722][i]*
      (v<=.04045?v/12.92:Math.pow((v+.055)/1.055,2.4)),0);
  const blend=(fg,bg)=>fg.slice(0,3).map((v,i)=>v*fg[3]+bg[i]*(1-fg[3]));
  const tag=el=>el.id?'#'+el.id:el.localName+[...el.classList].map(x=>'.'+x).join('');
  let checked=0;
  for (const el of [root, ...root.querySelectorAll('a,button,summary,h1,h2,h3,p,label,dt,dd,figcaption,small,strong,span,b,li')]) {
    const s=getComputedStyle(el), rect=el.getBoundingClientRect();
    if(rect.width<=1 || rect.height<=1 || (rect.bottom<0 && el.matches('.skip,.skip-link,.nn-skip')) ||
       !el.checkVisibility({opacityProperty:true,visibilityProperty:true}) ||
       el.closest('[disabled],[aria-hidden=true]')) continue;
    const text=[...el.childNodes].filter(n=>n.nodeType===3).map(n=>n.textContent).join('').trim();
    if (!text || !/[\p{Letter}\p{Number}]/u.test(text)) continue;
    const desc={el:tag(el),text:text.slice(0,58)};
    if (el.clientWidth>0 && el.scrollWidth>el.clientWidth+3 && ['clip','hidden'].includes(s.overflowX)
        && s.textOverflow!=='ellipsis') clipped.push({...desc,px:el.scrollWidth-el.clientWidth});
    let bg=[1,1,1],layers=[],painted=false,ok=true;
    for(let n=el;n;n=n.parentElement) {
      const t=getComputedStyle(n);
      if(Number(t.opacity)!==1 || t.filter!=='none'){ok=false;break}
      if(!painted){
        if(t.backgroundImage!=='none'){ok=false;break}
        const c=color(t.backgroundColor);
        if(c[3]) layers.push(c);
        if(c[3]===1) painted=true;
      }
    }
    if(!ok||!painted)continue;
    for(const c of layers.reverse()) bg=blend(c,bg);
    const fg=blend(color(s.color),bg),ls=[lum(fg),lum(bg)].sort((a,b)=>a-b);
    const ratio=(ls[1]+.05)/(ls[0]+.05);
    const z=parseFloat(s.fontSize), required=z>=24 || (z>=18.67 && parseFloat(s.fontWeight)>=700)?3:4.5;
    const k=tag(el)+':'+s.color+':'+bg+':'+required;
    checked++;
    if (ratio<required && !seen.has(k)) {
      seen.add(k);
      contrast.push({...desc,ratio:+ratio.toFixed(2),required,fg:s.color,bg:bg.map(x=>Math.round(x*255))});
    }
  }
  const html=page.documentElement;
  return {checked,contrast,clipped,overflow:html.scrollWidth-html.clientWidth,
    mode:html.dataset.theme,body:getComputedStyle(page.body).backgroundColor};
}"""


def isolated_build(temp):
    for folder in ("dist", "scripts"):
        shutil.copytree(ROOT / folder, temp / folder, ignore=shutil.ignore_patterns("__pycache__"))
    subprocess.run([sys.executable, "-B", "scripts/build.py"], cwd=temp, check=True)
    return temp / "build"


def verify(browser, site, width, theme, screenshots, materials=False):
    context = browser.new_context(
        viewport={"width": width, "height": 844},
        color_scheme=theme,
        reduced_motion="reduce",
        service_workers="block",
        locale="ru-RU",
    )
    page = context.new_page()
    page.set_default_timeout(3900)
    checks, errors, remote = [], [], []

    def serve(route):
        url = urlsplit(route.request.url)
        if url.netloc != urlsplit(BASE).netloc or not url.path.startswith(PREFIX):
            remote.append(url.hostname or url.scheme)
            route.abort()
            return
        path = (site / unquote(url.path[len(PREFIX) :])).resolve()
        if path.is_dir():
            path /= "index.html"
        if site not in path.parents or not path.is_file():
            errors.append("Missing " + url.path)
            route.fulfill(status=404, body="Missing")
            return
        route.fulfill(
            path=path,
            content_type={
                ".js": "text/javascript",
                ".wasm": "application/wasm",
                ".mjs": "text/javascript",
                ".html": "text/html;charset=utf-8",
                ".css": "text/css;charset=utf-8",
                ".json": "application/json",
                ".svg": "image/svg+xml",
            }.get(path.suffix),
        )

    context.route("**/*", serve)
    page.on("pageerror", lambda e: errors.append("Script: " + (e.stack or str(e))[:220]))
    uid = f"{width}-{theme}"

    def inspect(name, root=None, frame=None):
        target = frame or page
        target.evaluate("document.fonts.ready")
        body = target.locator(root or "body").first
        expect(body).to_be_visible(timeout=3900)
        data = body.evaluate(MEASURE)
        checks.append(dict(name=name, **data))
        if screenshots:
            target.evaluate(
                "document.activeElement?.matches('.skip,.skip-link,.nn-skip') && document.activeElement.blur()"
            )
            page.screenshot(path=screenshots / f"{uid}-{name}.png", animations="disabled")
        if data.get("mode") != theme:
            errors.append(f"{name} theme: {data.get('mode')}")
        if data["overflow"] > 1:
            errors.append(f"{name} horizontal overflow: {data['overflow']}px")

    def need(condition, why):
        if not condition:
            errors.append(why)

    def visit(path):
        page.goto(BASE + path)
        expect(page.locator("html")).to_have_attribute("data-theme", theme, timeout=3900)

    def skip_link():
        skip = page.locator("a.skip,a.skip-link,a.nn-skip").first
        if not skip.count():
            return
        skip.focus()
        expect(skip).to_be_focused()
        need(
            skip.bounding_box()["y"] >= 0,
            "Focused content shortcut remains hidden at " + urlsplit(page.url).path,
        )

    def nav(path):
        menu = page.locator(".tb-mobile-toggle")
        if menu.is_visible() and menu.get_attribute("aria-expanded") != "true":
            menu.click()
        dest = page.locator(f'.tb-global-nav a[href$="{path}"]').first
        expect(dest).to_be_visible(timeout=3900)
        if width > 650:
            dest.hover()
            inspect("hover-" + (path.strip("/#") or "all"), f'.tb-global-nav a[href$="{path}"]')
        dest.click()

    def library():
        visit("")
        skip_link()
        inspect("library")
        for q, url in [("массивы", "#java-arrays"), ("нейросети", "neural-network/")]:
            page.locator("#material-search").fill(q)
            page.wait_for_function("""() => !document.querySelector('#search-panel').hidden &&
              !document.querySelector('#search-summary').textContent.startsWith('Ищем')""")
            target = page.locator(f'#search-results a[href*="{url}"]')
            need(target.count() > 0, f"Search {q} does not find {url}")
            inspect("search-" + ("ai" if q == "нейросети" else "java"))
            if target.count():
                target.first.click()
                if url.startswith("#"):
                    expect(page.frame_locator("#frame").locator("body")).to_have_attribute(
                        "data-material", "java"
                    )
                else:
                    expect(page).to_have_url(re.compile("/neural-network/"))
                visit("")
            else:
                page.locator("#clear-search").click()

    def java():
        visit("")
        page.locator('.discipline-card[href="#java"]').click()
        inspect("java")
        page.locator('#java-home a[href="#java-first-program"]').first.click()
        expect(page.frame_locator("#frame").locator("body")).to_have_attribute("data-material", "java")
        inspect("java-reader")
        inspect("java-first", frame=page.frames[-1])

    def sql():
        visit("")
        page.locator('.discipline-card[href="#home"]').click()
        inspect("sql")
        need(
            page.locator('#home .work-row[href*="neural-network"]').count() == 0,
            "Neural lab card leaked into SQL course",
        )
        page.locator('#home a[href="#01"]').first.click()
        expect(page.frame_locator("#frame").locator("#panel-01")).to_be_visible()
        inspect("sql-reader")
        inspect("sql-first", "#panel-01", page.frames[-1])
        visit("practice.html")
        page.locator("#sql-input").fill("SELECT 42 AS value;")
        page.locator("#run-btn").click()
        expect(page.locator("#result-wrap tbody td").last).to_have_text("42")
        inspect("sql-sandbox")

    def it():
        visit("")
        page.locator('.discipline-card[href="it/"]').click()
        topic = page.locator('.topic a[href="lecture-01.html"]').first
        expect(topic).to_be_visible()
        skip_link()
        inspect("it")
        if width > 650:
            topic.hover()
            inspect("it-hover", '.topic a[href="lecture-01.html"]')
        topic.click()
        expect(page).to_have_url(BASE + "it/lecture-01.html")
        inspect("it-first")

    def practice():
        visit("")
        nav("#all-practice")
        inspect("practice")
        need(
            page.locator('#all-practice .work-row[href$="neural-network/lab/"]:visible').count() == 1,
            "Practice hub needs one neural lab card",
        )
        for n in range(2, 8):
            card = page.locator(f'#all-practice a.work-row[href="it/practice-{n:02}.html"]:visible')
            need(card.count() == 1, f"IT practical assignment {n} is missing or duplicated")
            if card.count() == 1:
                expect(card.locator(".card-bottom")).to_have_text("Открыть задание")
        for href, section in [("#java-work-lab01", "java"), ("it/practice-02.html", "it")]:
            page.locator(f'#all-practice a.work-row[href="{href}"]:visible').click()
            expect(page).to_have_url(BASE + href)
            inspect(section + "-work")
            page.get_by_role("link", name="К практическим работам", exact=True).click()
            expect(page).to_have_url(BASE + ("#java-practice" if section == "java" else "it/#practice"))
            visit("#all-practice")

    def it_tabs():
        visit("it/")
        tabs = page.locator('.course-tabs [aria-current="page"]')
        expect(tabs).to_have_text("Лекции")
        page.locator('.course-tabs a[href$="#practice"]').click()
        expect(tabs).to_have_text("Практика")
        for group in ("39", "office"):
            page.locator(f'.practice-choices a[href="#practice-{group}"]').click()
            expect(page).to_have_url(BASE + "it/#practice-" + group)
            expect(tabs).to_have_text("Практика")
        page.locator('.course-tabs a[href$="#topic-01"]').click()
        expect(tabs).to_have_text("Лекции")

    def account():
        visit("")
        nav("account/")
        expect(page.locator("#login-tab")).to_be_visible()
        inspect("account")
        page.locator("#register-tab").click()
        expect(page.locator("#register-tab")).to_have_attribute("aria-pressed", "true")
        inspect("registration")
        page.locator("#login-tab").click()

    def guide():
        visit("")
        nav("neural-network/")
        expect(page).to_have_url(BASE + "neural-network/")
        skip_link()
        inspect("ai")
        # Verify the shared shell and manual theme choice survive the page transition.
        page.locator(".tb-theme-toggle").click()
        other = "light" if theme == "dark" else "dark"
        page.locator(f'.tb-theme-options button[value="{other}"]').click()
        expect(page.locator("html")).to_have_attribute("data-theme", other)
        page.locator('main a[href$="reference.html#terms"]').first.click()
        expect(page.locator("html")).to_have_attribute("data-theme", other)
        page.locator(".tb-theme-toggle").click()
        page.locator('.tb-theme-options button[value="system"]').click()
        expect(page.locator("#terms")).to_be_visible()
        skip_link()
        inspect("terms")
        if page.locator('main a[href="#questions"]').count():
            page.locator('main a[href="#questions"]').first.click()
        else:
            visit("neural-network/reference.html#questions")
        FAQ = page.locator("#questions details")
        expect(FAQ.first).to_be_visible()
        for item in FAQ.all():
            item.locator("summary").click()
            expect(item).to_have_attribute("open", "")
        inspect("questions")

    def report():
        visit("neural-network/")
        page.locator('main a[href$="lab/#report"]').first.click()
        expect(page).to_have_url(BASE + "neural-network/lab/#report")
        expect(page.locator("#report")).to_be_in_viewport()
        page.locator("#record-start").fill("61")
        expect(page.locator("#record-delta")).to_contain_text("60")
        for key, value in [("start", "10"), ("base", "22"), ("rich", "46")]:
            page.locator("#record-" + key).fill(value)
        expect(page.locator("#record-delta")).to_contain_text("+24")
        page.locator("#record-text").fill("Контрольный вывод для пробной печати.")
        inspect("report")
        page.evaluate("window.print = () => window.dispatchEvent(new Event('beforeprint'))")
        page.locator("#print-record").click()
        try:
            page.emulate_media(media="print")
            expect(page.locator(".nn-print-copy")).to_be_visible()
            expect(page.locator(".nn-print-copy")).to_contain_text("Контрольный вывод")
            expect(page.locator("#contest-launch")).to_be_hidden()
        finally:
            page.evaluate("window.dispatchEvent(new Event('afterprint'))")
            page.emulate_media(media="screen")

    def presentation_link():
        visit("neural-network/")
        page.locator('main a[href$="lab/#presentation"]').first.click()
        expect(page).to_have_url(BASE + "neural-network/lab/#presentation")
        expect(page.locator("#presentation")).to_be_visible()
        page.locator("#contest-exit").click()
        expect(page.locator("#create-network")).to_be_visible()
        expect(page).to_have_url(BASE + "neural-network/lab/")
        nav("#library")
        resume = page.locator("#resume-material")
        expect(resume).to_be_visible()
        expect(resume).to_have_attribute("href", "neural-network/lab/")
        resume.click()
        expect(page).to_have_url(BASE + "neural-network/lab/")

    def ai_hub():
        visit("#all-practice")
        page.locator('#all-practice a[href$="neural-network/lab/"]').first.click()
        expect(page).to_have_url(BASE + "neural-network/lab/")
        expect(page.locator('.tb-global-nav a[aria-current="page"]')).to_have_attribute(
            "href", re.compile("/neural-network/$")
        )
        page.locator(".lab-back").click()
        expect(page).to_have_url(BASE + "neural-network/")
        page.locator('main a[href$="reference.html#questions"]').first.click()
        expect(page.locator("#questions")).to_be_in_viewport()

    def lab():
        visit("")
        page.locator('.discipline-card[href="neural-network/"]').click()
        page.locator('main a[href$="lab/"]').first.click()
        expect(page).to_have_url(BASE + "neural-network/lab/")
        skip_link()
        inspect("lab")
        page.locator("#create-network").click()
        inspect("assembly")
        page.locator("#assembly-next").click()
        page.locator("#recognize").click()
        inspect("experiment")
        page.locator("#weights-details summary").first.click()
        inspect("weights")
        page.locator("#contest-launch").click()
        for stage in range(8):
            expect(page.locator("#contest-next")).to_be_enabled()
            expect(page.locator("#contest-progress")).to_contain_text(f"{stage + 1} из 8")
            inspect(f"demo-{stage + 1}")
            if stage != 7:
                page.locator("#contest-next").click()
        page.locator("#contest-exit").click()
        page.locator('main a[href="../"]').first.click()
        expect(page).to_have_url(BASE + "neural-network/")
        need(len(context.pages) == 1, "AI navigation opened a separate tab")

    for flow in [
        library,
        java,
        sql,
        it,
        practice,
        it_tabs,
        account,
        guide,
        lab,
        report,
        presentation_link,
        ai_hub,
    ]:
        try:
            flow()
        except (PlaywrightError, AssertionError) as e:
            errors.append(flow.__name__ + ": " + str(e)[:400])
    if materials:
        pages = sorted(
            p.relative_to(site).as_posix()
            for prefix in ("java", "it", "lectures")
            for p in (site / prefix).glob("*.html")
            if p.name != "course.html"
        )
        pages += ["lectures/course.html#" + str(i).zfill(2) for i in range(1, 6)]
        for path in pages:
            try:
                visit(path)
                root = "#panel-" + path[-2:] if path.startswith("lectures/course.html#") else None
                if path.startswith("java/work-") or path.startswith("it/practice-"):
                    expect(page.locator('.tb-global-nav a[aria-current="page"]')).to_have_attribute(
                        "href", re.compile("#all-practice$")
                    )
                inspect("material-" + path.replace("/", "-"), root)
            except (PlaywrightError, AssertionError) as e:
                errors.append(path + ": " + str(e)[:250])
    context.close()
    return dict(view=uid, checks=checks, errors=errors, blocked=sorted(set(remote)))


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--site", type=Path, help="Serve an existing build read-only")
    parser.add_argument("--widths", type=int, nargs="+", default=[1366, 360])
    parser.add_argument("--materials", action="store_true", help="Also open every Java, IT and SQL material")
    parser.add_argument("--screenshots", type=Path)
    parser.add_argument("--report", type=Path)
    args = parser.parse_args()
    if args.screenshots:
        args.screenshots.mkdir(exist_ok=True, parents=True)
    with tempfile.TemporaryDirectory() as temp, sync_playwright() as pw:
        site = args.site.resolve() if args.site else isolated_build(Path(temp))
        browser = pw.chromium.launch(channel="chrome")
        results = [
            verify(browser, site, w, theme, args.screenshots, args.materials)
            for w in args.widths
            for theme in ["light", "dark"]
        ]
        browser.close()
    if args.report:
        args.report.parent.mkdir(exist_ok=True, parents=True)
        args.report.write_text(json.dumps(results, ensure_ascii=False, indent=2), "utf8")
    failures = 0
    for result in results:
        print(
            result["view"],
            len(result["checks"]),
            "states",
            sum(c["checked"] for c in result["checks"]),
            "samples",
        )
        for error in result["errors"]:
            print("ERROR", error)
            failures += 1
        for kind in ["contrast", "clipped"]:
            examples = Counter(
                (x["el"], x.get("ratio"), x.get("px")) for c in result["checks"] for x in c[kind]
            )
            if examples:
                print(kind, examples.most_common(16))
            failures += len(examples)
        if result["blocked"]:
            print("Blocked remote hosts", result["blocked"])
    if failures:
        raise SystemExit(f"{failures} issues; inspect --report output for details.")


if __name__ == "__main__":
    main()
