"""Whole workflow against a fresh loopback PostgreSQL and the real browser SDK.
All HTTPS is intercepted in Playwright. No live keys or user accounts are used.
Requires playwright, Chrome, psycopg2 and PostgreSQL binaries.
"""
import argparse
from contextlib import contextmanager
import hashlib
import json
import mimetypes
from pathlib import Path
import re
import socket
import subprocess
import tempfile
import time
from urllib.parse import parse_qs, unquote, urlsplit
from uuid import uuid4

import psycopg2
from psycopg2.extras import Json
from playwright.sync_api import expect, sync_playwright

ROOT=Path(__file__).resolve().parents[2]
SITE=ROOT/"build"
BOOK="https://book.example.test/interactive-textbook/"
REMOTE="https://fixture.supabase.co"
ADMIN,STUDENT=str(uuid4()),str(uuid4())
USERS={ADMIN:"Тестовый преподаватель", STUDENT:"Мария Примерова"}
def one(db, sql, args=()):
    with db.cursor() as c:
        c.execute(sql,args)
        return c.fetchone()[0] if c.description else None

@contextmanager
def temporary_cluster(pg):
    with tempfile.TemporaryDirectory(prefix="platform-test-") as base:
        folder=Path(base)
        data=folder/"data"
        def run(exe,*args):
            subprocess.run([str(pg/exe),*args],check=True,timeout=45,stdout=subprocess.DEVNULL)
        run("initdb","-D",str(data),"-U","postgres","-A","trust","--no-locale","-E","UTF8")
        with socket.socket() as reserve:
            reserve.bind(("127.0.0.1",0))
            port=reserve.getsockname()[1]
        run("pg_ctl","-D",str(data),"-l",str(folder/"postgres.log"),"-o",f"-h 127.0.0.1 -p {port}","-w","start")
        try:
            db=psycopg2.connect(host="127.0.0.1",port=port,user="postgres",dbname="postgres",connect_timeout=6)
            db.autocommit=True
            try:
                yield db
            finally:
                db.close()
        finally:
            run("pg_ctl","-D",str(data),"-w","-m","fast","stop")

def install(db):
    one(db,"""create role anon nologin; create role authenticated nologin; create role service_role nologin;
      create schema auth;
      create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,created_at timestamptz default now(),
       raw_user_meta_data jsonb default '{}',is_anonymous boolean default false);
      create function auth.uid() returns uuid language sql stable as
        'select nullif(current_setting(''request.jwt.claim.sub'',true),'''')::uuid';
      grant usage on schema auth to anon,authenticated;""")
    migrations=sorted((ROOT/"supabase").glob("[0-9][0-9][0-9]_*.sql"))
    assert len(migrations)==7
    for sql in migrations:
        script=sql.read_text("utf8")
        if sql.name.startswith("004"):
            # Only change the owner e-mail digest inside this throwaway instance.
            script,count=re.subn(r"md5\(lower\(u.email\)\) = '[a-f0-9]{32}'",
                "md5(lower(u.email)) = '"+hashlib.md5(b"owner@example.test").hexdigest()+"'",script)
            assert count==1
        with db.cursor() as c:c.execute(script)
    with db.cursor() as c:c.execute((ROOT/"supabase/java_exam_poll.test.sql").read_text("utf8"))
    for uid,name in USERS.items():
        one(db,"insert into auth.users(id,email,email_confirmed_at) values (%s,%s,now())",
            (uid,("owner" if uid==ADMIN else "student")+"@example.test"))
        one(db,"insert into textbook_profiles(user_id,full_name) values(%s,%s)",(uid,name))
    one(db,"insert into textbook_administrators(user_id) values (%s)",(ADMIN,))
    group=one(db,"insert into textbook_groups(name,owner_id) values('Тестовая группа',%s) returning id",(ADMIN,))
    one(db,"insert into textbook_memberships(group_id,user_id) values(%s,%s)",(group,STUDENT))
    record=one(db,"select public.java_exam_read(%s,%s,true)",(STUDENT,ADMIN))
    assert record["rows"][0]["state"]["group"]=="Тестовая группа" and not record["rows"][0]["state"]["approved"]
    assert USERS[STUDENT] not in json.dumps(record,ensure_ascii=False)
    desk=one(db,"select public.java_exam_poll(%s,%s,'/desk')",(ADMIN,ADMIN))
    assert desk["rows"][0]["state"]["profileName"]==USERS[STUDENT]
    assert one(db,"select public.java_exam_poll(%s,%s,'/desk')",(STUDENT,ADMIN)) is None
    print("Migrations 001–007, exam projection and Auth group mapping: OK",flush=True)

def rpc(db,uid,fn,params):
    assert re.fullmatch("textbook_[a-z_]+",fn)
    assert all(re.fullmatch("p_[a-z_]+",k) for k in params)
    assignments=", ".join(k+" => %s" for k in params)
    args=[Json(v) if isinstance(v,dict) else v for v in params.values()]
    one(db,"set role authenticated")
    try:
        one(db,"select set_config('request.jwt.claim.sub',%s,false)",(uid,))
        return one(db,f"select public.{fn}({assignments})",args)
    finally:
        one(db,"reset role")

def make_page(browser,db,uid,log,errors,enabled=True):
    context=browser.new_context(service_workers="block",reduced_motion="reduce")
    user={"id":uid,"email":"user@example.test","email_confirmed_at":"2026-01-01T00:00:00Z",
          "user_metadata":{"full_name":USERS[uid]},"app_metadata":{},"aud":"authenticated","role":"authenticated"}
    session={"access_token":"test-"+uid,"refresh_token":"fake","token_type":"bearer","expires_at":int(time.time())+3600,"user":user}
    context.add_init_script("if(location.origin==='https://book.example.test')localStorage.setItem('textbook-account-session',JSON.stringify("+json.dumps(session)+"));")
    def route(handler):
        req=handler.request
        url=urlsplit(req.url)
        try:
            if req.url.startswith(BOOK):
                path=unquote(url.path[len(urlsplit(BOOK).path):])
                if path=="account/config.js":
                    config={"publishableKey":"fake","url":REMOTE,"javaPractice":{"enabled":enabled},"javaExam":{}}
                    return handler.fulfill(content_type="text/javascript",body="window.textbookConfig="+json.dumps(config))
                actual=(SITE/path).resolve()
                if actual.is_dir(): actual=actual/"index.html"
                assert actual.is_relative_to(SITE) and actual.is_file(),path
                content={".mjs":"text/javascript",".js":"text/javascript",".wasm":"application/wasm"}.get(actual.suffix,mimetypes.guess_type(actual)[0] or "application/octet-stream")
                return handler.fulfill(content_type=content,body=actual.read_bytes())
            assert req.url.startswith(REMOTE+"/"),url.netloc
            headers={"Access-Control-Allow-Origin":"https://book.example.test","Access-Control-Allow-Methods":"POST,GET,OPTIONS",
                     "Access-Control-Allow-Headers":req.headers.get("access-control-request-headers","*")}
            if req.method=="OPTIONS":return handler.fulfill(status=204,headers=headers)
            assert req.headers.get("authorization")=="Bearer "+session["access_token"],url.path
            path=url.path
            if path=="/auth/v1/user":
                result=user
            elif path.startswith("/rest/v1/rpc/"):
                fn=path.split("/")[-1]
                params=req.post_data_json or {}
                result=rpc(db,uid,fn,params)
                log.append((fn,(params.get("p_request") or {}).get("action")))
            else:
                table=path.split("/")[-1]
                assert path.startswith("/rest/v1/") and table in {"textbook_profiles","textbook_administrators",
                        "textbook_groups","textbook_memberships","textbook_feedback"},path
                one(db,"set role authenticated")
                try:
                    one(db,"select set_config('request.jwt.claim.sub',%s,false)",(uid,))
                    result=one(db,"select coalesce(json_agg(t),'[]') from public."+table+" t")
                finally:one(db,"reset role")
                query=parse_qs(url.query)
                for k,items in query.items():
                    val=items[0]
                    if val.startswith("eq."):result=[r for r in result if str(r[k])==val[3:]]
                    if val.startswith("in.("):result=[r for r in result if str(r[k]) in val[4:-1].split(",")]
                if "vnd.pgrst.object" in req.headers.get("accept",""):result=result[0] if result else None
            return handler.fulfill(json=result,headers=headers)
        except Exception as e:
            errors.append((url.path,str(e)[:260]))
            print("Route failure",errors[-1],flush=True)
            handler.abort()
    context.route("**/*",route)
    page=context.new_page()
    page.on("pageerror",lambda e: errors.append(str(e)))
    page.set_default_timeout(12000)
    return page

def run(db, quick=False):
    import check_student_java as lab
    log,errors=[],[]
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel="chrome")
        student=make_page(browser,db,STUDENT,log,errors)
        teacher=make_page(browser,db,ADMIN,log,errors)
        try:
            student.goto(BOOK+"account/")
            expect(student.locator("#java-practice")).to_be_visible()
            expect(student.locator("#java-journal")).to_be_hidden()
            expect(student.locator("#weekly-notice")).to_be_hidden()
            student.locator('#java-practice a[data-task="lr2-range"]').click()
            expect(student.locator("#consent")).to_be_visible()
            expect(student.locator("#start")).to_be_disabled()
            assert not any(n=="textbook_submit_java" or n=="textbook_java_adaptive" for n,_ in log)
            student.check("#consent")
            student.click("#start")
            expect(student.locator("#checkSolution")).to_be_visible()
            assert student.locator("#submit").is_hidden()
            print("Account, group, student consent and Java lab: OK",flush=True)
            code='''import java.util.Scanner;
public class Main {
    public static void main(String[] args) {
        int x = new Scanner(System.in).nextInt();
        if (x > 10 && x <= 20) System.out.println("IN"); else System.out.println("OUT");
    }
}'''
            if quick:
                print("Quick mode uses a synthetic Java response",flush=True)
                student.evaluate("""() => {window.studentJava.run=async(source,input)=>{
                  if(source.includes("isOpen"))return {ok:true,output:["CLOSED","OPEN","OPEN","OPEN","CLOSED","CLOSED","OPEN","OPEN","CLOSED"].join(String.fromCharCode(10))};
                  const x=Number(input);
                  return {ok:true,output:((source.includes("x >= 10")?x>=10:x>10)&&x<=20)?"IN":"OUT"};
                }}""")
            lab.set_code(student,code)
            student.click("#checkSolution")
            expect(student.locator("#adaptiveYes")).to_be_visible(timeout=210000)
            student.click("#adaptiveYes")
            expect(student.locator("#adaptiveAdvice")).to_be_visible()
            if not student.locator("#adaptiveCondition").is_visible():
                student.click("#adaptivePractice>summary")
            student.fill("#adaptiveCondition","hour >= 8 && hour <= 17")
            student.click("#adaptiveCheck")
            student.wait_for_function('document.querySelector("#adaptiveCheck").disabled || !document.querySelector("#adaptiveResult").hidden')
            wait_for(db,student,"select count(*) from textbook_private.java_learning_attempts where route->>'status'='passed'",1)
            print("Five boundary cases, prediction, analogous Java task, SQL route: OK",flush=True)
            student.click("#learning-extra>summary")
            student.check('[name="transfer"][value="outside"]')
            student.locator('[data-action="assess"] button').click()
            expect(student.locator('[data-action="assess"]')).to_be_hidden()
            lab.set_code(student,code.replace("x > 10","x >= 10"))
            student.click("#checkSolution")
            expect(student.locator("#submit")).to_be_enabled(timeout=210000)
            expect(student.locator("#submit")).to_be_visible(timeout=210000)
            assert not one(db,"select count(*) from textbook_private.java_submissions")
            student.click("#submit")
            expect(student.locator("#studentState")).to_contain_text("сдана",timeout=60000)
            assert one(db,"select count(*) from textbook_private.java_submissions")==1
            print("Check, edit, independent submit and database replay validation: OK",flush=True)
            teacher.goto(BOOK+"account/")
            teacher.locator('#staff-nav a[href="#labs-view"]').click()
            expect(teacher.locator("#java-journal")).to_be_visible()
            member=teacher.locator('button[data-student]').first
            expect(teacher.locator('button[data-group]').first).to_be_visible()
            if not member.is_visible():
                teacher.locator('button[data-group]').first.click()
            member.click()
            teacher.locator("#journal-attempts button[data-id]").first.click()
            expect(teacher.locator("#journal-code")).to_contain_text("x >= 10")
            teacher.locator("#journal-seek").press("Home")
            expect(teacher.locator("#journal-code")).not_to_contain_text("x >= 10")
            teacher.locator("#journal-seek").press("End")
            expect(teacher.locator("#journal-code")).to_contain_text("x >= 10")
            card=teacher.locator('#journal-route-cards article[data-route]').first
            expect(card).to_be_visible()
            card.locator("details > summary").click()
            card.locator('[name="decision"]').select_option("continue")
            card.locator('[name="reason"]').fill("Границы проверены")
            card.locator('button[type="submit"]').click()
            wait_for(db,teacher,"select count(*) from textbook_private.java_learning_attempts where route->>'decision'='continue'",1)
            print("Teacher journal, timeline and route decision: OK",flush=True)
            # Advance only the synthetic row to exercise the exact weekly reminder.
            one(db,"update textbook_private.java_learning_attempts set transfer_at=clock_timestamp()-interval '169 hours'")
            price=one(db,"select weekly_price from textbook_private.java_learning_attempts limit 1")
            student.goto(BOOK+"account/")
            student.locator("#weekly-notice a").click()
            student.fill('#learning-retention input[name="delayed_answer"]',str(price))
            student.locator("#learning-retention form button").first.click()
            wait_for(db,student,"select count(*) from textbook_private.java_learning_attempts where delayed_at is not null",1)
            student.goto(BOOK+"account/")
            expect(student.locator("#java-practice")).to_be_visible()
            expect(student.locator("#weekly-notice")).to_be_hidden()
            assert not errors,errors
            print("Weekly reminder, separate answer and dismissal: OK",flush=True)
        except Exception:
            for page in [student,teacher]:
                print(page.url, page.locator("body").inner_text()[-700:])
            print("RPC",log[-12:],"errors",errors[-6:])
            raise
        finally:
            browser.close()

def wait_for(db,page,query,expected):
    deadline=time.monotonic()+70
    while time.monotonic()<deadline:
        if one(db,query)==expected:return
        page.wait_for_timeout(200)
    raise AssertionError(query)

if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--pg-bin",required=True,type=Path)
    parser.add_argument('--quick',action='store_true',help='Use fixed Java outputs when testing the auth and DB integration only')
    args=parser.parse_args()
    with temporary_cluster(args.pg_bin) as db:
        install(db)
        run(db,args.quick)
