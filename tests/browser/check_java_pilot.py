"""Gate every pilot entry with fictional users and intercepted HTTP. No cloud requests."""
import json
import mimetypes
from pathlib import Path
import sys
import time
from urllib.parse import parse_qs, unquote, urlsplit
from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[2]
SITE = ROOT / "build"
sys.path.insert(0, str(ROOT / "scripts"))
from release import configure

BOOK = "https://book.example.test/interactive-textbook/"
REMOTE = "https://fixture.supabase.co"
ACCOUNT = BOOK + "account/"
WORK = BOOK + "java-lab/work/?task=lr2-range"
EXAM = BOOK + "java-exam/"
CONFIG = configure('window.textbookConfig={url:"'+REMOTE+'",publishableKey:"fake",javaPilot:false,'
                   'javaPractice: {enabled:false}, javaExam: {api:"", origin:""}};', False, False, True)
state = {"admin":False, "role":None, "roster":True}
calls, errors = [], []
user = {"id":"fixture", "email":"student@example.test", "email_confirmed_at":"2026-01-01T00:00:00Z",
        "app_metadata":{}, "user_metadata":{}, "aud":"authenticated", "role":"authenticated"}
session = {"access_token":"fake-token", "refresh_token":"fake", "token_type":"bearer",
           "expires_at":int(time.time())+3600, "user":user}

def route(handler):
    req = handler.request
    url = urlsplit(req.url)
    try:
        if req.url.startswith(BOOK):
            path = unquote(url.path[len(urlsplit(BOOK).path):])
            if path == "account/config.js":
                return handler.fulfill(content_type="text/javascript", body=CONFIG)
            file = (SITE/path).resolve()
            if file.is_dir():
                file /= "index.html"
            assert file.is_relative_to(SITE)
            if not file.is_file():
                return handler.fulfill(status=404, body="")
            mime = {".js":"text/javascript",".mjs":"text/javascript",".wasm":"application/wasm"}.get(
                file.suffix, mimetypes.guess_type(str(file))[0] or "application/octet-stream")
            return handler.fulfill(content_type=mime, body=file.read_bytes())
        assert req.url.startswith(REMOTE+"/")
        headers = {"Access-Control-Allow-Origin":"https://book.example.test",
                   "Access-Control-Allow-Methods":"POST,GET,OPTIONS",
                   "Access-Control-Allow-Headers":req.headers.get("access-control-request-headers","*")}
        if req.method == "OPTIONS":
            return handler.fulfill(status=204, headers=headers)
        assert req.headers.get("authorization") == "Bearer fake-token"
        query = parse_qs(url.query)
        name = url.path.split("/")[-1]
        calls.append(name)
        if name == "user":
            data = user
        elif name == "textbook_profiles":
            if "full_name" == query["select"][0]:
                data = [{"full_name":"Участник"}]
            else:
                data = [{"user_id":"demo","full_name":"Пробная запись"},
                        {"user_id":"outside","full_name":"Вне репетиции"}]
        elif name == "textbook_administrators":
            data = [{"user_id":"fixture"}] if state["admin"] else []
        elif name == "textbook_groups":
            data = [{"id":"test","name":"Репетиция"},{"id":"other","name":"Обычная группа"}]
        elif name == "textbook_memberships":
            data = [{"group_id":"test","user_id":uid,"joined_at":"2026-01-01"} for uid in ("demo","outside")]
        elif name == "textbook_group_code":
            data = "example"
        elif name == "textbook_feedback":
            data = []
        elif name == "textbook_admin_statistics":
            data = {"daily":[],"generated_at":"2026-01-01"}
        elif name == "textbook_java_pilot_role":
            data = state["role"]
        elif name == "textbook_java_pilot_roster":
            data = [{"group_id":"test","user_id":"demo"}] if state["roster"] else "error"
        elif name == "textbook_java_learning_student":
            data = {"task":None}
        elif name == "eligibility":
            data = {"admitted":False,"admin":False,"closed":False,"login":"test"}
        else:
            raise AssertionError(name)
        if data == "error":
            return handler.fulfill(status=403, json={"message":"Denied"}, headers=headers)
        return handler.fulfill(body=json.dumps(data), content_type="application/json", headers=headers)
    except Exception as exc:
        errors.append((url.path, str(exc)))
        handler.abort()

with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome")
    context = browser.new_context(service_workers="block",reduced_motion="reduce")
    context.add_init_script("if(location.origin==='https://book.example.test')localStorage.setItem("
                            "'textbook-account-session',JSON.stringify("+json.dumps(session)+"));")
    context.route("**/*",route)
    page = context.new_page()
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    page.set_default_timeout(6500)
    def account():
        page.goto(ACCOUNT)
        expect(page.locator("#groups .group-card")).to_have_count(2)
        expect(page.locator("#dashboard")).not_to_have_attribute("aria-busy","true")
    def no_pilot():
        for key in ["java-journal","java-practice","weekly-notice","staff-exam"]:
            expect(page.locator("#"+key)).to_be_hidden()
    for role in (None,"error","admin"):
        state["role"] = role
        calls.clear()
        account()
        no_pilot()
        expect(page.locator("#staff-nav")).to_be_hidden()
        page.click("#exam-link")
        expect(page.locator("#exam-state")).to_have_text("Экзамен пока не назначен")
        page.goto(WORK)
        expect(page.locator("#gateStatus")).to_contain_text("репетиции")
        expect(page.locator("#student")).to_be_hidden()
        assert not page.evaluate("indexedDB.databases().then(d=>d.length)")
        page.goto(EXAM)
        expect(page.locator("#entry")).to_contain_text("репетиции")
        assert "eligibility" not in calls
        assert not set(calls).intersection({"textbook_java_learning_student","textbook_java_pilot_roster",
                                            "textbook_submit_java","textbook_memberships"})
    print("Ordinary users, RPC failures and role mismatch remain outside the pilot.", flush=True)
    state["role"] = "student"
    account()
    expect(page.locator("#staff-nav")).to_be_hidden()
    expect(page.locator("#groups section.group-card")).to_have_count(2)
    expect(page.locator("#java-practice")).to_be_visible()
    page.click("#exam-link")
    expect(page.locator("#exam-login")).to_have_text("test")
    page.goto(EXAM+"teacher/")
    expect(page.locator("#entry")).to_contain_text("репетиции")
    page.goto(EXAM)
    expect(page.locator("#entry")).to_contain_text("Сверьте допуск")
    assert calls.count("eligibility")==2
    page.goto(WORK)
    expect(page.locator("#consent")).to_be_visible()
    expect(page.locator("#start")).to_be_disabled()
    assert not page.evaluate("indexedDB.databases().then(d=>d.length)")
    print("Student reaches consent and exam admission, never the teacher console.", flush=True)
    state.update(admin=True,role="admin")
    account()
    expect(page.locator("#staff-exam")).to_be_visible()
    expect(page.locator("#java-journal")).to_be_hidden()
    page.click('#staff-nav a[href="#groups-view"]')
    expect(page.locator("#groups details.group-card")).to_have_count(2)
    card = page.locator("#staff-group-test")
    expect(card).not_to_have_attribute("open","")
    expect(card.locator("table")).to_be_hidden()
    card.locator("summary").click()
    expect(card.locator("table")).to_be_visible()
    expect(card.locator("table")).to_contain_text("Вне репетиции")
    expect(page.locator("#staff-group-other")).not_to_have_attribute("open","")
    page.click('#staff-nav a[href="#labs-view"]')
    expect(page.locator("#groups")).to_be_hidden()
    expect(page.locator("#java-journal")).to_be_visible()
    expect(page.locator("#journal-roster button[data-group]")).to_have_count(1)
    expect(page.locator("#journal-roster button[data-student]")).to_have_count(1)
    expect(page.locator("#journal-roster button[data-student]")).to_have_attribute("data-student","demo")
    expect(page.locator("#journal-roster")).not_to_contain_text("Вне репетиции")
    state["roster"] = False
    page.click("#account-refresh")
    expect(page.locator("#java-journal")).to_be_hidden()
    expect(page.locator("#groups .group-card")).to_have_count(2)
    state["roster"] = True
    page.click("#account-refresh")
    expect(page.locator("#java-journal")).to_be_visible()
    state["role"] = None
    page.click("#account-refresh")
    expect(page.locator("#java-journal")).to_be_hidden()
    page.click('#staff-nav a[href="#overview"]')
    expect(page.locator("#staff-closed")).to_be_visible()
    no_pilot()
    assert not errors, errors
    print("Journal limited to exact group/user pairs. Revocation and roster errors hide journal.")
    browser.close()
