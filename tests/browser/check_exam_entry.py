"""Run against the built site with fictional account and exam routes, no live requests."""
import argparse
import json
import mimetypes
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[2]
BOOK = "https://book.example.test/interactive-textbook/"
PROJECT = "https://project.supabase.co"
API = PROJECT + "/functions/v1/java-exam"
SERVER = "https://exam.example.test"
parser = argparse.ArgumentParser()
parser.add_argument("--screenshots", type=Path)
shots = parser.parse_args().screenshots
if shots:
    shots.mkdir(parents=True, exist_ok=True)

# The test account is entirely in memory. Do not copy fixture credentials into build/.
fixture = Path(__file__).with_name("account_fixture.js").read_text(encoding="utf-8")
fixture = fixture.replace("id:'admin-demo',email:'admin@example.test',user_metadata:{full_name:'Администратор'}",
                          "id:'student-demo',email:'demo@example.test',user_metadata:{full_name:'Студент Демо'}")
fixture = fixture.replace("getUser(token){", """async getSession(){return response({session:
    {user:state.user,access_token:'fixture-token'}})},getUser(token){""")
fixture = fixture.replace("if (table==='textbook_profiles')",
                          "if(table==='textbook_groups') return [{name:'Учебная группа',id:'test'}]; if (table==='textbook_profiles')")
requests, errors = [], []
setting = {}
info = {}
headers = {"Access-Control-Allow-Origin":"https://book.example.test",
           "Access-Control-Allow-Headers":"authorization, apikey, content-type",
           "Access-Control-Allow-Methods":"POST, GET, OPTIONS"}
def route(handler):
    req = handler.request
    url = req.url.split("?")[0]
    if "fixture-token" in req.url or "temporary-session" in req.url:
        errors.append("Unexpected token in URL")
    if url in (API+"/eligibility", SERVER+"/eligibility", SERVER+"/sso"):
        if req.method == "OPTIONS":
            return handler.fulfill(status=204, headers=headers)
        requests.append((url, req.method, req.headers.get("authorization"), req.headers.get("apikey")))
        result = {"token":"temporary-session"} if url.endswith("/sso") else info
        return handler.fulfill(json=result, headers=headers)
    if url == SERVER + "/":
        return handler.fulfill(content_type="text/html", body="""<html><body>Waiting…
            <script>
            window.addEventListener("message", e => {
              if(e.source===opener && e.origin==="https://book.example.test" &&
                 e.data?.type==="exam:session" && e.data.token==="temporary-session")
                document.body.textContent="OK";
            });
            opener.postMessage({type:"exam:ready"},"https://book.example.test")
            </script></body></html>""")
    if not url.startswith(BOOK):
        errors.append("Unexpected origin " + urlsplit(url).netloc)
        return handler.abort()
    path = url[len(BOOK):]
    if path == "account/supabase.js":
        return handler.fulfill(content_type="text/javascript; charset=utf-8", body=fixture)
    if path == "account/config.js":
        data = {"url":PROJECT, "publishableKey":"fake-publishable-key", "javaExam":setting}
        return handler.fulfill(content_type="text/javascript", body="window.textbookConfig="+json.dumps(data))
    if path in ("java-exam/", "java-exam/teacher/"):
        return handler.fulfill(content_type="text/html", body="<p>Fake exam fixture</p>")
    file = (ROOT / "build" / path).resolve()
    if not file.is_relative_to(ROOT / "build"):
        return handler.abort()
    if file.is_dir():
        file = file/"index.html"
    if not file.is_file():
        return handler.fulfill(status=404,body="")
    mime = mimetypes.guess_type(str(file))[0] or "application/octet-stream"
    if file.suffix == ".js":
        mime = "text/javascript"
    if mime.startswith("text/"):
        mime += "; charset=utf-8"
    return handler.fulfill(content_type=mime, body=file.read_bytes())

def screenshot(page, name):
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    if shots:
        page.screenshot(path=str(shots/("book-"+name+".png")), full_page=True, animations="disabled")

with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome")
    context = browser.new_context(viewport={"width":1360,"height":920}, reduced_motion="reduce",
                                  color_scheme="light", service_workers="block")
    context.route("**/*",route)
    page = context.new_page()
    page.on("pageerror", lambda error: errors.append(str(error)))
    account, exam = BOOK+"account/", BOOK+"account/#java-exam"
    page.goto(account)
    expect(page.locator("#account-email")).to_have_text("demo@example.test")
    expect(page.locator("#groups")).to_contain_text("Учебная группа")
    screenshot(page,"account")
    page.click("#exam-link")
    expect(page.locator("#exam-state")).to_have_text("Экзамен пока не назначен")
    expect(page.locator("#exam-enter")).to_be_hidden()
    expect(page.locator("#exam-admin")).to_be_hidden()
    screenshot(page,"exam")
    page.go_back()
    expect(page.locator("#exam-link")).to_be_visible()
    page.set_viewport_size({"width":375,"height":800})
    page.click("#exam-link")
    expect(page.locator("#exam-page")).to_be_visible()
    screenshot(page,"exam-mobile")
    page.evaluate("textbookTheme.apply('dark',true)")
    screenshot(page,"exam-mobile-dark")
    page.evaluate("textbookTheme.apply('light',true)")
    page.set_viewport_size({"width":1360,"height":920})
    page.evaluate("__accountTest.emit('SIGNED_OUT',null)")
    expect(page.locator("#auth")).to_be_visible()
    expect(page.locator("#exam-page")).to_be_hidden()
    expect(page.locator("#exam-name")).to_have_text("")
    setting = {"origin":"http://not-trusted.example.test"}
    page.reload()
    expect(page.locator("#exam-state")).to_have_text("Экзамен пока не назначен")
    assert not requests
    setting = {"api":API}
    info = {"group":"Учебная группа","login":"java_demo","admin":False,"admitted":False,
            "opened":False,"closed":False,"startsAt":None,"endsAt":None}
    page.reload()
    expect(page.locator("#exam-login")).to_have_text("java_demo")
    expect(page.locator("#exam-enter")).to_be_hidden()
    screenshot(page,"exam-pending")
    assert requests[-1] == (API+"/eligibility", "GET", "Bearer fixture-token", "fake-publishable-key")
    info.update(admitted=True, opened=True)
    page.click("#exam-check")
    expect(page.locator("#exam-enter")).to_be_visible()
    screenshot(page,"exam-ready")
    page.click("#exam-enter")
    expect(page).to_have_url(BOOK+"java-exam/")
    info = {"admin":True, "admitted":False}
    page.goto(exam)
    expect(page.locator("#exam-admin")).to_be_visible()
    page.click("#exam-admin")
    expect(page).to_have_url(BOOK+"java-exam/teacher/")
    info.update(admin=False, admitted=True, closed=True)
    page.goto(exam)
    expect(page.locator("#exam-state")).to_have_text("Экзамен завершён")
    expect(page.locator("#exam-enter")).to_be_hidden()
    info.update(closed=False, inProgress=True)
    setting = {"origin":SERVER}
    page.reload()
    expect(page.locator("#exam-enter")).to_contain_text("Продолжить работу")
    with page.expect_popup() as popup:
        page.click("#exam-enter")
    expect(popup.value.locator("body")).to_have_text("OK")
    assert requests[-1] == (SERVER+"/sso", "POST", "Bearer fixture-token", None)
    assert not errors, errors
    browser.close()
    print("PASS signed-in exam, signed out, blocked origin, student admission, admin, closed, SSO and mobile layouts.")
