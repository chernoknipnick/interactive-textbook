"""Exercise the sign-in gate or run the browser JVM with a supplied test session."""
import argparse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import re
from threading import Thread
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


ROOT = Path(__file__).resolve().parents[2]
RUN_TIMEOUT = 180_000
MARKER = "qaLocalVariable519"


class QuietPages(SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass


def set_code(page, source):
    # Use the same editable document that the Run button reads.
    if page.locator("#plainCode").is_visible():
        page.locator("#plainCode").fill(source)
    else:
        page.wait_for_function("() => window.monaco?.editor.getModels().length === 1")
        page.evaluate("code => monaco.editor.getModels()[0].setValue(code)", source)


def verify(base, storage=None):
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome")
        context = browser.new_context(viewport={"width": 1280, "height": 900}, color_scheme="light",
                                      reduced_motion="reduce", storage_state=storage)
        requests = []
        context.on("request", lambda request: requests.append((request.method, request.url)))
        page = context.new_page()
        lab = base.rstrip("/") + "/java-lab/"
        page.goto(lab + "?task=lr1-int")
        if storage is None:
            expect(page.locator("#auth")).to_be_visible(timeout=30000)
            expect(page.locator("#run, #plainCode, #check")).to_have_count(0)
            assert not any(urlsplit(url).path.endswith(("/runner.js","/editor.js","/jdk.zip","/student.js")) for _,url in requests)
            return
        picker = page.locator("#exercisePicker")
        expect(picker).to_be_visible(timeout=30000)
        expect(picker.locator("option")).to_have_count(6)
        expect(picker).to_have_value("lr1-int")
        run = page.locator("#run")
        check = page.locator("#check")
        output = page.locator("#stdout")
        result = page.locator("#checkResult")
        run.click()
        expect(output).to_contain_text(re.compile(r"\b7\b"), timeout=RUN_TIMEOUT)
        set_code(page, f"public class Main {{ public static void main(String[] args) {{ "
                       f"int {MARKER} = 12; System.out.println({MARKER}); }} }}")
        check.click()
        expect(result).to_have_attribute("data-result", "passed", timeout=RUN_TIMEOUT)
        expect(page.locator("#nextTask")).to_be_visible()
        expect(page.locator("#nextTitle")).to_contain_text("Шаг 2 из 6")
        expect(page.locator("#nextTask")).to_be_in_viewport()
        page.locator("#nextTask").click()
        expect(picker).to_have_value("lr1-types")
        expect(page.locator("#taskTitle")).to_be_in_viewport()

        page.set_viewport_size({"width": 360, "height": 780})
        page.locator("[data-lab='2']").click()
        expect(picker.locator("option")).to_have_count(5)
        expect(picker).to_have_value("lr2-range")
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        wrong = ('import java.util.Scanner; public class Main { public static void main(String[] args) { '
                 'int x = new Scanner(System.in).nextInt(); '
                 'System.out.println(x > 10 && x <= 20 ? "IN" : "OUT"); } }')
        set_code(page, wrong)
        page.locator("#stdin").fill("10")
        run.click()
        expect(output).to_contain_text("OUT", timeout=RUN_TIMEOUT)
        check.click()
        expect(result).to_contain_text("Ожидалось: IN", timeout=RUN_TIMEOUT)
        expect(result).to_contain_text("Получилось: OUT")
        for answer, explanation in (("yes", "Подставь 10"), ("no", "включают оба конца")):
            page.locator(f'#boundary button[value="{answer}"]').click()
            expect(page.locator("#boundaryHint")).to_contain_text(explanation)
        set_code(page, wrong.replace("x > 10", "x >= 10"))
        check.click()
        expect(result).to_have_attribute("data-result", "passed", timeout=RUN_TIMEOUT)
        expect(page.locator("#nextTask")).to_be_visible()
        expect(output).to_contain_text("OUT")  # Manual console output survives task checks.
        page.goto(lab + "?role=teacher")
        expect(picker).to_be_visible()
        expect(page.get_by_role("button", name=re.compile("Экспорт|Смотреть запись|Скачать попытку"))).to_have_count(0)
        paths = {urlsplit(url).path for _, url in requests}
        assert any(p.endswith("/runtime/runner.core.wasm") for p in paths), paths
        assert any(p.endswith("/runtime/jdk.zip") for p in paths), paths
        authority = urlsplit(base).netloc
        project = urlsplit(page.evaluate("textbookConfig.url")).netloc
        unexpected = [(method, urlsplit(url).path) for method, url in requests if urlsplit(url).scheme in ("http", "https")
                      and (MARKER in url or "/api/" in urlsplit(url).path or "/demo/" in urlsplit(url).path or not (
                        (method == "GET" and urlsplit(url).netloc == authority) or
                        (urlsplit(url).netloc == project and (method,urlsplit(url).path) in
                         {("GET","/auth/v1/user"),("POST","/auth/v1/token")})))]
        assert not unexpected, unexpected
        assert not context.cookies(), "The lab unexpectedly set a cookie"
        context.close()
        browser.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--base-url", help="Verify an existing deployment under this root URL")
    parser.add_argument("--site", type=Path, default=ROOT / "build")
    args = parser.parse_args()
    if args.base_url:
        verify(args.base_url)
    else:
        with ThreadingHTTPServer(("127.0.0.1", 0), partial(QuietPages, directory=args.site)) as server:
            Thread(target=server.serve_forever, daemon=True).start()
            try:
                verify(f"http://127.0.0.1:{server.server_port}")
            finally:
                server.shutdown()
    print("PASS: a guest cannot open the Java editor or start the runtime.")
