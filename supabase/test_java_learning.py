"""Exercise migrations 005/006 in a disposable, loopback-only PostgreSQL cluster.

Run: python test_java_learning.py --pg-bin "C:/Program Files/PostgreSQL/16/bin"
Requires psycopg2. Uses a new random local password, synthetic users and no existing database.
"""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing, contextmanager
from datetime import datetime, timedelta
from hashlib import md5, sha256
from pathlib import Path
from uuid import uuid4
import argparse
import re
import secrets
import socket
import subprocess
import tempfile

import psycopg2
from psycopg2.extras import Json

HERE = Path(__file__).resolve().parent


@contextmanager
def isolated_cluster(binary_dir):
    with tempfile.TemporaryDirectory(prefix="lr2-isolated-") as tmp:
        base = Path(tmp).resolve()
        data = base / "data"
        password = secrets.token_urlsafe(36)
        password_file = base / "bootstrap"
        password_file.write_text(password + "\n", encoding="ascii")

        def command(name, *args):
            exe = binary_dir / name
            if exe.with_suffix(".exe").exists():
                exe = exe.with_suffix(".exe")
            # Do not let the background postgres process inherit output pipes on Windows.
            with (base / "command.log").open("wb") as stream:
                ret = subprocess.run([str(exe), "-D", str(data), *args], stdin=subprocess.DEVNULL,
                                     stdout=stream, stderr=subprocess.STDOUT, timeout=60)
            if ret.returncode:
                raise RuntimeError((base / "command.log").read_text("utf8",errors="replace"))

        command("initdb", "-U", "postgres", "-A", "scram-sha-256", "--no-locale", "-E", "UTF8",
                "--pwfile", str(password_file))
        with socket.socket() as reserve:
            reserve.bind(("127.0.0.1", 0))
            port = reserve.getsockname()[1]
        command("pg_ctl", "-l", str(base / "startup.log"), "-o", f"-h 127.0.0.1 -p {port}", "-w", "start")
        try:
            def connect():
                db = psycopg2.connect(host="127.0.0.1", port=port, user="postgres", dbname="postgres",
                                       password=password, connect_timeout=5)
                db.autocommit = True
                with db.cursor() as cur:
                    cur.execute("show data_directory")
                    assert Path(cur.fetchone()[0]).resolve() == data.resolve()
                return db
            yield connect
        finally:
            command("pg_ctl", "-m", "fast", "-w", "stop")


def run(connect):
    owner, other, student, peer, guest, unconfirmed = [str(uuid4()) for _ in range(6)]
    group, second, foreign, aid, eid = [str(uuid4()) for _ in range(5)]
    synthetic_mail = "owner@example.test"
    with closing(connect()) as db, db.cursor() as c:
        c.execute("""
            create role anon nologin;
            create role authenticated nologin;
            create schema auth;
            create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,
                created_at timestamptz default now(),raw_user_meta_data jsonb default '{}',
                is_anonymous boolean not null default false);
            create function auth.uid() returns uuid language sql stable as
                'select nullif(current_setting(''request.jwt.claim.sub'',true),'''')::uuid';
            grant usage on schema auth to anon,authenticated;
        """)
        migrations = sorted(HERE.glob("00[1-6]_*.sql"))
        assert len(migrations) == 6
        for path in migrations:
            sql = path.read_text(encoding="utf-8-sig")
            if path.name.startswith("004"):
                # Simulate the single allowed owner without a real email address.
                sql, count = re.subn(r"(?<=')\w{32}(?=')", md5(synthetic_mail.encode()).hexdigest(), sql)
                assert count == 1
            c.execute(sql)
        print("Installed 001–006 in disposable PostgreSQL", db.server_version)
        for i, uid in enumerate([owner, other, student, peer, guest, unconfirmed]):
            email = synthetic_mail if uid == owner else f"member-{i}@example.test"
            c.execute("insert into auth.users(id,email,email_confirmed_at) values (%s,%s,case when %s then now() end)",
                      (uid, email, uid != unconfirmed))
            c.execute("insert into textbook_profiles(user_id,full_name) values(%s,%s)", (uid, f"Person {i}"))
        c.execute("insert into textbook_administrators values (%s),(%s)", (owner, other))
        c.execute("insert into textbook_teachers values (%s),(%s)", (owner, other))
        c.executemany("insert into textbook_groups(id,owner_id,name) values(%s,%s,%s)",
                      [(group, owner, "First"), (second, owner, "Second"), (foreign, other, "Other")])
        c.executemany("insert into textbook_memberships(group_id,user_id) values(%s,%s)",
                      [(group, student), (group, peer), (group, unconfirmed), (foreign, peer)])

        def call(user, query, *params):
            with closing(connect()) as client, client.cursor() as cur:
                cur.execute("set role authenticated" if user else "set role anon")
                if user:
                    cur.execute("select set_config('request.jwt.claim.sub',%s,false)", (user,))
                cur.execute("select " + query, params)
                return cur.fetchone()[0]

        def denied(expected, function, *args, **kwargs):
            try:
                function(*args, **kwargs)
            except psycopg2.Error as exc:
                assert expected in (exc.pgcode, exc.diag.message_primary), (expected, exc.pgcode, exc.diag.message_primary)
                return
            raise AssertionError(f"Expected rejection {expected}")

        def route(action, who=student, attempt=aid, **fields):
            return call(who, "textbook_java_adaptive(%s)", Json(dict(action=action,attempt=attempt,**fields)))

        def learn(action, who=student, attempt=aid, **fields):
            return call(who, "textbook_java_learning_student(%s)", Json(dict(action=action,attempt=attempt,**fields)))

        def decide(decision, reason, who=owner, member=student, team=group):
            return call(who, "textbook_java_route_decision(%s,%s,%s,%s,%s)", team, member, aid, decision, reason)

        def submit(exercise="lr2-range", attempt=aid, code="a🥳c", who=student):
            payload=dict(id=attempt,exercise=exercise,starter="a🥳b",code=code,started=10,submitted=300,
                         events=[dict(ms=2,kind="edit",at=2,drop=1,text="c"),
                                 dict(ms=100,kind="result",ok=True,checked=True,output="IN")])
            return call(who,"textbook_submit_java(%s)",Json(payload))

        teacher_routes = "textbook_java_routes(%s,%s)"
        summary = "textbook_java_learning(%s,%s)"
        detail = "textbook_java_submission(%s,%s,%s)"
        assert route("mine") is None and learn("mine") is None
        assert learn("weekly_notice") == {"task":None,"next_check_in_ms":None}
        assert learn("weekly_list") == []
        denied("42501", route, "mine", None)
        denied("42501", learn, "weekly_list", None)
        denied("AUTH_REQUIRED", learn, "mine", unconfirmed)
        denied("AUTH_REQUIRED", submit, who=unconfirmed)
        denied("GROUP_REQUIRED", route, "mine", guest)
        denied("GROUP_REQUIRED", submit, who=guest)
        for table in ("java_learning_attempts", "java_route_checks", "java_submissions"):
            c.execute("select relrowsecurity from pg_class where oid=%s::regclass", ("textbook_private."+table,))
            assert c.fetchone()[0]
            denied("42501", call, student, "count(*) from textbook_private."+table)
            denied("42501", call, owner, "count(*) from textbook_private."+table)
        denied("42501", call, student, "textbook_private.java_attempt_row(%s,'{}',true)", aid)
        denied("JOURNAL_ACCESS_DENIED", call, peer, summary, group, student)
        denied("JOURNAL_ACCESS_DENIED", call, other, summary, foreign, None)
        denied("JOURNAL_ACCESS_DENIED", call, owner, summary, foreign, None)
        denied("JOURNAL_ACCESS_DENIED", call, owner, teacher_routes, second, student)
        denied("INVALID_BOUNDARY", route, "start", boundaries=[10,10])
        denied("INVALID_BOUNDARY", route, "start", boundaries=[10.0])
        rec = route("start", boundaries=[20,10])
        assert rec["boundaries"] == [10,20] and rec["status"]=="offered"
        assert route("start", boundaries=[20]) == rec
        assert route("mine",peer) is None
        denied("PREDICTION_REQUIRED", route, "practice", event=eid, passed=True)
        assert route("predict", includes_ten=True)["hint_branch"]=="code"
        denied("PREDICTION_CONFLICT", route, "predict", includes_ten=False)
        failed = dict(event=eid,passed=False,outcome="wrong_output",hour=8,actual="CLOSED")
        with ThreadPoolExecutor(6) as pool:
            rows = list(pool.map(lambda i:route("practice",**failed),range(12)))
        assert all(r==rows[0] and r["checks"]==1 for r in rows)
        assert rows[0]["last_difficulty"]==dict(hour=8,outcome="wrong_output",expected="OPEN",actual="CLOSED")
        denied("RESULT_CONFLICT", route, "practice", event=eid, passed=True)
        denied("INVALID_HOUR", route, "practice", **{**failed,"hour":24})
        denied("INVALID_DECISION", decide, "continue", " \t ")
        denied("JOURNAL_ACCESS_DENIED", decide,"continue","denied",peer)
        denied("ROUTE_NOT_FOUND", decide,"continue","denied",member=peer)
        teacher_row = decide("retry_original","  retry  ")
        assert not teacher_row["submitted"] and teacher_row["reason"]=="retry"
        assert decide("retry_original","retry") == teacher_row
        denied("ROUTE_CHANGED",route,"practice",event=str(uuid4()),passed=True)
        decide("practice","try again")
        passed = route("practice",event=str(uuid4()),passed=True,outcome="passed")
        assert passed["checks"] == 2 and passed["status"]=="passed" and passed["last_difficulty"]==rows[0]["last_difficulty"]
        assert route("practice",event=str(uuid4()),passed=False)==passed
        denied("INVALID_LEARNING_EXERCISE", submit, "lr1-int")
        denied("JAVA_REPLAY_MISMATCH", submit, code="invalid")
        with ThreadPoolExecutor(4) as pool:
            assert list(pool.map(lambda i:submit(),range(4))) == [aid]*4
        denied("ATTEMPT_CONFLICT", submit, code="changed")
        assert call(owner,detail,group,student,aid)["code"]=="a🥳c"
        denied("JOURNAL_ACCESS_DENIED", call, student,detail,group,student,aid)
        assert call(owner,teacher_routes,group,student)[0]["submitted"]
        different = str(uuid4())
        submit("lr1-int",different)
        denied("INVALID_LEARNING_EXERCISE", learn, "mine", attempt=different)
        print("Passed access controls, replay consistency, atomic route checks and teacher decisions.")
        denied("TRANSFER_REQUIRED", learn, "recheck", recheck="inside")
        denied("INVALID_FEEDBACK", learn, "feedback", clarity="wrong",ease="hard")
        feedback=learn("feedback",clarity="unsure",ease="hard",barrier="editor",pace="challenge")
        assert feedback["delayed_status"]=="unavailable" and feedback["pace"]=="challenge"
        assert learn("feedback",clarity="clear",ease="easy")["barrier"] is None
        card=learn("assess",transfer="unsure")
        assert card["transfer_correct"] is False and card["delayed_prompt"] is None
        assert card["delayed_status"]=="waiting" and learn("assess",transfer="unsure")==card
        assert datetime.fromisoformat(card["delayed_due_at"])-datetime.fromisoformat(card["transfer_at"])==timedelta(days=7)
        assert learn("mine",peer) is None
        denied("ANSWER_ALREADY_SAVED",learn,"assess",transfer="outside")
        denied("WEEKLY_NOT_DUE",learn,"delayed",delayed_answer=999)
        assert learn("weekly_notice")["next_check_in_ms"] > 600000000
        assert learn("recheck",recheck="inside")["recheck_correct"]
        assert learn("stretch",stretch="minus1-and-5")["stretch_correct"]
        for path in migrations[-2:]:
            c.execute(path.read_text(encoding="utf-8-sig"))
        assert learn("mine")["transfer_at"]==card["transfer_at"]
        assert route("mine")==passed
        # Advance only a synthetic row inside the throwaway cluster.
        c.execute("""update textbook_private.java_learning_attempts
                     set transfer_at=transfer_at-interval '8 days',
                     card=card||jsonb_build_object('transfer_at',textbook_private.java_iso(transfer_at-interval '8 days'))
                     where attempt_id=%s""",(aid,))
        assert learn("weekly_notice")=={"task":{"id":aid,"weekly_example":False},"next_check_in_ms":None}
        weekly=learn("weekly_list")[0]
        d=sha256(("lr2-weekly-v1:"+aid).encode()).digest()
        lo=1+d[1]%4
        hi=lo+2+d[2]%5
        discount=50+5*(d[3]%11)
        price=discount+5*(3+d[4]%15)
        activity=("Прокат велосипеда","Аренда шкафчика","Прокат коньков")[d[0]%3]
        assert weekly["delayed_prompt"]==(
            f"{activity}. Если длительность заказа в часах удовлетворяет условию "
            f"{lo} ≤ h < {hi}, заказ стоит {discount} ₽, иначе — {price} ₽. "
            f"Сколько рублей стоит заказ ровно на {hi} ч?")
        denied("INVALID_ANSWER",learn,"delayed",delayed_answer=True)
        result=learn("delayed",delayed_answer=price)
        assert result["delayed_correct"] and result["delayed_status"]=="completed"
        assert learn("delayed",delayed_answer=price)==result
        denied("ANSWER_ALREADY_SAVED",learn,"delayed",delayed_answer=price-1)
        assert learn("weekly_notice")["task"] is None
        assert call(owner,summary,group,student)==[dict(student_id=student,name="Person 2",observations=[result])]
        assert len(call(owner,summary,group,None))==3
        assert learn("weekly_list",peer)==[]
        # Same client UUID in different accounts cannot cross-read or overwrite answers.
        assert learn("assess",peer,transfer="outside")["transfer_correct"]
        assert learn("mine")==result
        assert route("start",peer,boundaries=[20])["prediction"] is None
        denied("PREDICTION_NOT_APPLICABLE",route,"predict",peer,includes_ten=False)
        assert route("practice",peer,event=eid,passed=True)["checks"]==1
        assert route("mine")==passed
        fresh = str(uuid4())
        route("start",attempt=fresh,boundaries=[10])
        assert route("predict",attempt=fresh,includes_ten=False)["hint_branch"]=="interval"
        def first_answer(option):
            try:
                return learn("assess",attempt=fresh,transfer=option)["transfer"]
            except psycopg2.Error as exc:
                assert exc.pgcode=="PT409" and exc.diag.message_primary=="ANSWER_ALREADY_SAVED"
                return None

        with ThreadPoolExecutor(4) as pool:
            results=list(pool.map(first_answer,["inside","outside"]*3))
        saved = learn("mine",attempt=fresh)
        assert results.count(saved["transfer"])==3 and results.count(None)==3
        assert saved["delayed_status"]=="waiting"
        assert learn("weekly_notice")["task"] is None
        c.execute("insert into textbook_memberships(group_id,user_id) values (%s,%s)",(second,student))
        assert not call(owner,summary,second,student)[0]["observations"]
        assert call(owner,teacher_routes,second,student)==[]
        denied("JAVA_SUBMISSION_NOT_FOUND",call,owner,detail,second,student,aid)
        c.execute("delete from textbook_memberships where user_id=%s and group_id=%s",(student,group))
        denied("JOURNAL_ACCESS_DENIED",call,owner,summary,group,student)
        denied("JOURNAL_ACCESS_DENIED",call,owner,detail,group,student,aid)
        assert learn("weekly_list")==[]
        print("Passed migration replay, weekly due time, first answers, group visibility and removal.")


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--pg-bin",required=True,type=Path)
    with isolated_cluster(parser.parse_args().pg_bin) as connect:
        run(connect)
