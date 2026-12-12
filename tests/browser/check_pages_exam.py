"""Offline Pages integration using fictional users and the local Edge decision code.

All browser requests, including assets, are intercepted. No real account, database,
external site, deployed function or privileged server credential is involved.
"""
import json
import mimetypes
from datetime import datetime, timedelta, timezone
from pathlib import Path
import subprocess
import sys
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


REPO = Path(__file__).resolve().parents[2]
ROOT = REPO / "supabase/functions/java-exam"
BUILD = (REPO / "build").resolve()
BOOK = "https://book.example.test/interactive-textbook/"
ACCOUNT = BOOK + "account/"
STUDENT = BOOK + "java-exam/"
TEACHER = STUDENT + "teacher/"
PROJECT = "https://demo.supabase.co"
API = PROJECT + "/functions/v1/java-exam"
ORIGIN = "https://book.example.test"
HEADERS = {"Access-Control-Allow-Origin": ORIGIN, "Access-Control-Allow-Methods":"GET,POST,OPTIONS",
           "Access-Control-Allow-Headers":"authorization,apikey,content-type"}
FIXTURE = (REPO/"tests/browser/account_fixture.js").read_text("utf8")
NODE = """
import {processRequest} from './gateway.mjs';
import {createInterface} from 'node:readline';
const room={schedules:[]}, rows=["java_demo","java_other","java_absent"].map(login=>({
  state:{login,group:"КСП 242",approved:false,attempt:null}
}));
const materials={tickets:{1:{title:"Билет 01",theory:"Учебный вопрос",java:"class Example {}",task:"Напишите функцию."}},
  keys:{1:{theory:"Тестовый ключ",expected:"0",why:"Пример"}}, starters:{1:"public class Main {}"}};
for await (const line of createInterface({input:process.stdin})) {
  const {admin,method,path,body}=JSON.parse(line);
  try {
    const data=processRequest({admin,room,rows},method,path,body,Date.now(),materials);
    if(admin && path==="/finish"){
      // Another submitted paper outside the active name search in the same group.
      const a=rows[0].state.attempt;
      a.auto={points:[2,2,4],mark:4};
      rows[1].state.attempt={...structuredClone(a),id:a.id+1,answers:["Вторая работа","0",""]};
    }
    console.log(JSON.stringify({status:200,data}));
  } catch(e) {
    console.log(JSON.stringify({status:e.status||500,data:{error:e.message}}));
  }
}
"""


def main():
    assert (BUILD/"java-exam/teacher/session.js").is_file(), "Build the Pages exam before running this test."
    errors, requests, assets = [], [], set()
    connection = {"offline":False, "expired":False}
    with subprocess.Popen(["node","--input-type=module","-e",NODE], cwd=ROOT, stdin=subprocess.PIPE,
                          stdout=subprocess.PIPE, text=True, encoding="utf8") as edge, sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome")

        def make_page(role, enabled=True):
            context = browser.new_context(service_workers="block", timezone_id="Asia/Tokyo",
                                          viewport={"width":1300,"height":920}, reduced_motion="reduce")
            admin = role=="teacher"
            token = "fixture-" + role
            config = {"url":PROJECT, "publishableKey":"fake-key", "javaExam":{"api":API if enabled else ""}}
            fixture = FIXTURE
            if not admin:
                fixture = fixture.replace("id:'admin-demo'", "id:'student-demo'")
            if role == "guest":
                fixture += "\nwindow.__accountTest.user=null;"
            fixture = fixture.replace("getUser(token){",
                "async getSession(){return response({session:state.user?{user:state.user,access_token:'" +
                token + "'}:null})},getUser(token){")
            fixture += """
              const oldClient = window.supabase.createClient;
              window.supabase.createClient = (url,key,opts) => {
                if (opts.auth.storageKey!=='textbook-account-session') throw Error('Wrong session key');
                return oldClient();
              };
            """

            def serve(route):
                request = route.request
                url = request.url.split("?")[0]
                if token in request.url:
                    errors.append("Session token in URL")
                if url.startswith(API+"/"):
                    if request.method == "OPTIONS":
                        return route.fulfill(status=204, headers=HEADERS)
                    if not enabled or role=="guest" or request.headers.get("authorization") != "Bearer "+token or \
                            request.headers.get("apikey") != "fake-key" or request.headers.get("origin") != ORIGIN:
                        errors.append("Unexpected exam credentials")
                        return route.fulfill(status=401, headers=HEADERS, json={})
                    path = url[len(API):]
                    requests.append((role,path))
                    if not admin and connection["offline"]:
                        return route.abort("internetdisconnected")
                    if not admin and connection["expired"] and path=="/save":
                        return route.fulfill(status=401, headers=HEADERS, json={})
                    edge.stdin.write(json.dumps({"admin":admin, "path":path, "method":request.method,
                                                 "body":json.loads(request.post_data or "{}")})+"\n")
                    edge.stdin.flush()
                    result = json.loads(edge.stdout.readline())
                    # The first heartbeat after a teacher finish signals 409 and
                    # the application then fetches the accepted copy via /state.
                    after_finish = (path=="/observe" and result["status"]==409 and
                                    ("teacher","/finish") in requests)
                    if result["status"] >= 400 and not after_finish:
                        errors.append((path, result))
                    if not admin and "Тестовый ключ" in str(result):
                        errors.append("Key returned to student")
                    return route.fulfill(status=result["status"], headers=HEADERS, json=result["data"])
                if not url.startswith(BOOK):
                    errors.append("Unexpected origin "+urlsplit(url).netloc)
                    return route.abort()
                path = url[len(BOOK):]
                assets.add((role,path))
                if path == "account/config.js":
                    return route.fulfill(content_type="text/javascript", body="window.textbookConfig="+json.dumps(config))
                if path == "account/supabase.js":
                    return route.fulfill(content_type="text/javascript; charset=utf-8", body=fixture)
                file = (BUILD/path).resolve()
                if file.is_dir():
                    file = file/"index.html"
                if not file.is_relative_to(BUILD) or not file.is_file():
                    errors.append("Missing static asset "+path)
                    return route.fulfill(status=404,body="")
                mime = "text/javascript" if file.suffix==".js" else mimetypes.guess_type(str(file))[0]
                mime = mime or "application/octet-stream"
                if mime.startswith("text/"):
                    mime += "; charset=utf-8"
                return route.fulfill(content_type=mime, body=file.read_bytes())

            context.route("**/*", serve)
            page = context.new_page()
            page.set_default_timeout(10000)
            page.on("pageerror", lambda e: errors.append(str(e.stack)))
            return page

        try:
            disabled = make_page("student", False)
            disabled.goto(ACCOUNT+"#java-exam")
            expect(disabled.locator("#exam-state")).to_have_text("Экзамен пока не назначен")
            expect(disabled.locator("#exam-enter")).to_be_hidden()
            for url in (STUDENT, TEACHER):
                disabled.goto(url)
                expect(disabled.locator("#entry")).to_contain_text("пока не подключён")
                expect(disabled.locator("#entry a")).to_have_attribute("href",ACCOUNT)
                expect(disabled.locator("#lock, #auth, #pin")).to_have_count(0)
                expect(disabled.locator("body")).not_to_contain_text("Загружаем экзамен")
            guest = make_page("guest")
            guest.goto(STUDENT)
            expect(guest.locator("#entry")).to_contain_text("Войдите")
            assert not requests

            learner = make_page("student")
            learner.goto(TEACHER)
            expect(learner.locator("#entry")).to_contain_text("допуск")
            expect(learner.locator("#controls")).to_be_hidden()
            learner.goto(STUDENT)
            expect(learner.locator("#entry")).to_contain_text("допуск")
            learner.click("#entry a")
            expect(learner).to_have_url(ACCOUNT)
            learner.click("#exam-link")
            expect(learner.locator("#exam-login")).to_have_text("java_demo")
            expect(learner.locator("#exam-enter")).to_be_hidden()
            expect(learner.locator("#exam-admin")).to_be_hidden()

            teacher = make_page("teacher")
            teacher.goto(ACCOUNT)
            expect(teacher.locator("#staff-exam")).to_be_visible()
            expect(teacher.locator('#staff-exam a[href$="?view=desk"]')).to_be_visible()
            expect(teacher.locator('#staff-exam a[href$="?view=journal"]')).to_be_visible()
            teacher.click('#staff-exam a[href$="?view=create"]')
            expect(teacher).to_have_url(TEACHER+"?view=create")
            expect(teacher.locator("#controls")).to_be_visible(timeout=10000)
            expect(teacher.locator("#launch")).to_be_disabled()
            expect(teacher.locator("#scheduleBox")).to_be_visible()
            expect(teacher.locator("#scheduleList")).to_be_hidden()
            expect(teacher.locator("#liveDesk")).to_be_hidden()
            now = datetime.now(timezone(timedelta(hours=3))).replace(second=0,microsecond=0)
            start = now
            end_time = (start+timedelta(minutes=90)).strftime("%H:%M")
            expect(teacher.locator("#scheduleGroup")).to_be_hidden()
            teacher.locator('#groupOptions label').filter(has_text="КСП 242").click()
            expect(teacher.locator('#groupOptions input:checked')).to_have_value("КСП 242")
            teacher.click(f'#calendarDays [data-date="{start:%Y-%m-%d}"]')
            teacher.fill("#scheduleClock","25:01")
            teacher.click("#scheduleSave")
            expect(teacher.locator("#scheduleError")).to_be_visible()
            teacher.fill("#scheduleClock",start.strftime("%H:%M"))
            expect(teacher.locator("output#scheduleEnd")).to_contain_text(end_time)
            teacher.click("#scheduleSave")
            expect(teacher.locator("#scheduleList")).to_contain_text("КСП 242")
            expect(teacher.locator("#scheduleBox")).to_be_hidden()
            expect(teacher.locator("#rosterPanel")).to_be_hidden()
            expect(teacher.locator("#groupFilter")).to_have_value("КСП 242")
            expect(teacher.locator("#admissionAll")).to_be_checked()
            expect(teacher.locator("#admissionList input:checked")).to_have_count(3)
            absent = teacher.locator("#admissionList [data-login=java_absent]")
            absent.uncheck()
            teacher.click("#toggleRoster")
            teacher.fill("#find","java_demo")
            with teacher.expect_response(lambda r:r.url.endswith("/desk")):
                pass
            expect(absent).not_to_be_checked()
            expect(teacher.locator("#saveAdmission")).to_have_text("Допустить 2 из 3")
            expect(teacher.locator("#phase")).to_contain_text("Сначала сохраните допуск")
            expect(teacher.locator("#launch")).to_be_disabled()
            with teacher.expect_response(lambda r:r.url.endswith("/admission") and r.ok):
                teacher.click("#saveAdmission")
            expect(teacher.locator("#admissionBody")).to_be_hidden()
            expect(teacher.locator("#admissionSummary")).to_contain_text("Допущено 2 из 3")
            expect(teacher.locator("#phase")).to_contain_text("Можно начать экзамен")
            teacher.click("#admissionToggle")
            expect(absent).not_to_be_checked()
            expect(teacher.locator("#saveAdmission")).to_be_disabled()
            teacher.fill("#find","")
            expect(teacher.locator("#roster [data-login=java_absent]")).to_contain_text("Ждёт допуска")
            assert requests.count(("teacher","/admission")) == 1
            learner.click("#exam-check")
            expect(learner.locator("#exam-schedule")).to_contain_text("МСК")
            learner.click("#exam-enter")
            expect(learner).to_have_url(STUDENT)
            expect(learner.locator("#mySchedule")).to_contain_text("Допуск подтверждён")
            expect(learner.locator("#mySchedule")).to_contain_text(end_time)
            learner.check("#ack")
            expect(learner.locator("#start")).to_be_disabled()
            teacher.click("#launch")
            expect(learner.locator("#start")).to_be_enabled(timeout=10000)
            with learner.expect_response(lambda r:r.url.endswith("/observe")):
                learner.click("#start")
            expect(learner.locator("#name")).to_have_text("Билет 01")
            for role in ("teacher","student"):
                assert (role,"java-lab/runner.js") in assets
            if "--real-java" in sys.argv:
                learner.fill("#answer-3", "public class Main {public static void main(String[] args) {"
                             "System.out.println(new java.util.Scanner(System.in).nextInt()+2);}}")
                learner.fill("#stdin","40")
                learner.click("#run")
                expect(learner.locator("#output")).to_contain_text("42", timeout=180000)
                for name in ("jdk.zip","runner.core.wasm","runner.worker.js"):
                    assert ("student","java-lab/runtime/"+name) in assets
                print("PASS Java exam console: built browser VM, input 40, output 42.", flush=True)
            with learner.expect_response(lambda r:r.url.endswith("/save")):
                learner.fill("#answer-1", "Демонстрационный ответ")
            expect(teacher.locator("#roster .working")).to_have_count(1,timeout=10000)
            expect(teacher.locator("#admissionList input")).to_have_count(2)
            expect(teacher.locator("#admissionList [data-login=java_demo]")).to_have_count(0)
            # Disconnect only the fictional API. Check replay after reconnect and
            # retention across a refresh before an unacknowledged draft arrives.
            connection["offline"] = True
            learner.fill("#answer-2","Черновик без связи")
            expect(learner.locator("#status")).to_contain_text("Нет подтверждения сервера")
            expect(learner.locator("#answer-2")).to_have_value("Черновик без связи")
            connection["offline"] = False
            with learner.expect_response(lambda r:r.url.endswith("/save") and r.ok):
                learner.evaluate("window.dispatchEvent(new Event('online'))")
            expect(learner.locator("#status")).to_contain_text("Черновик сохранён на сервере")
            connection["expired"] = True
            learner.fill("#answer-2","Ответ после повторного входа")
            expect(learner.locator("#syncNotice")).to_contain_text("Сессия истекла")
            expect(learner).to_have_url(STUDENT)
            expect(learner.locator("#answer-2")).to_have_value("Ответ после повторного входа")
            expect(learner.locator("#entry a")).to_have_attribute("href",ACCOUNT)
            connection["expired"] = False
            with learner.expect_response(lambda r:r.url.endswith("/save") and r.ok):
                learner.reload()
            expect(learner.locator("#answer-2")).to_have_value("Ответ после повторного входа")
            teacher.click("#finish")
            teacher.click("#finishNow")
            expect(learner.locator("#receipt")).to_contain_text("Преподаватель завершил",timeout=12000)
            teacher.click("#journalTab")
            expect(teacher.locator("#journalList")).to_be_visible()
            expect(teacher.locator("#review")).to_be_hidden()
            teacher.fill("#journalSearch","java_demo")
            expect(teacher.locator("#attempts .openWork")).to_have_count(1)
            teacher.click("#attempts .openWork")
            expect(teacher.locator("#groupProgress")).to_be_visible()
            expect(teacher.locator("#groupTotal")).to_have_text("2")
            expect(teacher.locator("#reviewsLeft")).to_have_text("2")
            expect(teacher.locator(".answer:visible")).to_have_text("Демонстрационный ответ")
            expect(teacher.locator("#saveGrade")).to_be_hidden()
            expect(teacher.locator("#answers")).to_contain_text("Тестовый ключ")
            teacher.click("#nextPart")
            expect(teacher.locator(".answer:visible")).to_have_text("Ответ после повторного входа")
            teacher.click("#nextPart")
            expect(teacher.locator("#answers section[data-part='2']")).to_be_visible()
            teacher.click("#nextPart")
            expect(teacher.locator("#gradeSummary")).to_be_visible()
            expect(teacher.locator("#nextWork")).to_be_visible()
            expect(teacher.locator(".answer:visible")).to_have_count(0)
            teacher.click("#prevPart")
            expect(teacher.locator("#answers section[data-part='2']")).to_be_visible()
            teacher.click("#nextPart")
            teacher.click("#saveGrade")
            expect(teacher.locator(".answer:visible")).to_have_text("Вторая работа")
            expect(teacher.locator("#reviewsLeft")).to_have_text("1")
            teacher.click("#reviewSteps [data-step='3']")
            expect(teacher.locator("#nextWork")).to_be_hidden()
            teacher.click("#saveGrade")
            expect(teacher.locator("#groupDone")).to_be_visible()
            expect(teacher.locator("#reviewsLeft")).to_have_text("0")
            expect(teacher.locator("#gradeSummary")).to_be_visible()
            teacher.click("#backToWorks")
            expect(teacher.locator("#journalSearch")).to_have_value("java_demo")
            learner.goto(ACCOUNT+"#java-exam")
            expect(learner.locator("#exam-state")).to_have_text("Экзамен завершён")
            expect(learner.locator("#exam-enter")).to_be_hidden()
            teacher.evaluate("__accountTest.emit('SIGNED_OUT', null)")
            expect(teacher).to_have_url(ACCOUNT)
            expect(teacher.locator("#controls")).to_have_count(0)
            assert ("teacher","/eligibility") in requests and ("student","/eligibility") in requests
            assert not errors, errors
            print("PASS offline Pages: unconfigured, guest, role boundaries, cabinet, eligibility, "
                  "schedule, approval, launch, ticket, autosave, offline recovery, session expiry, roster, finish, closed.")
        except Exception:
            print("Captured errors:", errors)
            print("Last requests:", requests[-12:])
            raise
        finally:
            browser.close()
            edge.stdin.close()


if __name__=="__main__":
    main()
