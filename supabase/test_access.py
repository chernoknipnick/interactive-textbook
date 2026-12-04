"""Exercise account RLS in an isolated local PostgreSQL cluster.

Requires psycopg2 and PostgreSQL tools. Never connects to an existing database.
"""

from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import argparse
import socket
import subprocess
import tempfile

import psycopg2


parser = argparse.ArgumentParser()
parser.add_argument("--pg-bin", type=Path, required=True)
args = parser.parse_args()
scratch = Path(tempfile.gettempdir()).resolve()

with tempfile.TemporaryDirectory(prefix="textbook-db-check-", dir=scratch) as work:
    work = Path(work).resolve()
    assert work.parent == scratch
    data = work / "data"
    init = subprocess.run(
        [str(args.pg_bin / "initdb.exe"), "-D", str(data), "-U", "postgres",
         "-A", "trust", "--no-locale", "-E", "UTF8"],
        capture_output=True, text=True,
    )
    if init.returncode:
        raise RuntimeError(init.stdout + init.stderr)
    with socket.socket() as reserve:
        reserve.bind(("127.0.0.1", 0))
        port = reserve.getsockname()[1]
    subprocess.run(
        [str(args.pg_bin / "pg_ctl.exe"), "-D", str(data), "-l",
         str(work / "postgres.log"), "-o", f"-h 127.0.0.1 -p {port}", "-w", "start"],
        check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=20,
    )
    try:
        def connection():
            database = psycopg2.connect(
                host="127.0.0.1", port=port, user="postgres", dbname="postgres", connect_timeout=5,
            )
            database.autocommit = True
            return database

        owner = connection()
        users = [f"00000000-0000-0000-0000-{number:012d}" for number in range(1, 5)]
        with owner.cursor() as cursor:
            cursor.execute("""
                CREATE ROLE anon NOLOGIN;
                CREATE ROLE authenticated NOLOGIN;
                CREATE SCHEMA auth;
                CREATE TABLE auth.users(id uuid primary key, email text,
                  created_at timestamptz not null default now(), email_confirmed_at timestamptz,
                  raw_user_meta_data jsonb not null default '{}', is_anonymous boolean not null default false);
                CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
                  'SELECT nullif(current_setting(''request.jwt.claim.sub'',true),'''')::uuid';
                GRANT USAGE ON SCHEMA auth TO anon,authenticated;
            """)
            cursor.executemany("INSERT INTO auth.users(id) VALUES (%s)", [(uid,) for uid in users])
        migration = Path(__file__).with_name("001_accounts_and_groups.sql").read_text(encoding="utf-8")
        with owner.cursor() as cursor:
            cursor.execute(migration)
            cursor.execute("INSERT INTO textbook_teachers VALUES (%s),(%s)", users[:2])

        def call(user, query, params=()):
            database = connection()
            try:
                with database.cursor() as cursor:
                    cursor.execute("SET ROLE authenticated" if user else "SET ROLE anon")
                    if user:
                        cursor.execute("SELECT set_config('request.jwt.claim.sub',%s,false)", (user,))
                    cursor.execute(query, params)
                    return cursor.fetchall() if cursor.description else []
            finally:
                database.close()

        def denied(user, query, params=()):
            try:
                call(user, query, params)
            except psycopg2.Error:
                return
            raise AssertionError("Unexpected permission for " + query)

        teacher1, teacher2, student1, student2 = users
        for uid, name in zip(users, ["Teacher One", "Teacher Two", "Student One", "Student Two"]):
            call(uid, "SELECT textbook_save_profile(%s)", (name,))
        group = call(teacher1, "SELECT textbook_create_group('Group One')")[0][0]
        code = call(teacher1, "SELECT textbook_group_code(%s,false)", (group,))[0][0]
        assert len(code) == 32
        denied(None, "SELECT * FROM textbook_profiles")
        denied(None, "SELECT textbook_join_group(%s)", (code,))
        denied(student1, "INSERT INTO textbook_teachers VALUES (%s)", (student1,))
        denied(student1, "SELECT textbook_create_group('Student Owned')")
        denied(teacher2, "SELECT textbook_group_code(%s,false)", (group,))
        denied(student1, "SELECT textbook_group_code(%s,false)", (group,))
        assert call(student1, "SELECT id FROM textbook_groups") == []
        assert call(teacher2, "SELECT id FROM textbook_groups") == []
        with ThreadPoolExecutor(max_workers=2) as pool:
            list(pool.map(lambda _: call(student1, "SELECT textbook_join_group(%s)", (code,)), range(2)))
        call(student2, "SELECT textbook_join_group(%s)", (code,))
        assert len(call(teacher1, "SELECT user_id FROM textbook_memberships WHERE group_id=%s", (group,))) == 2
        assert len(call(student1, "SELECT user_id FROM textbook_memberships WHERE group_id=%s", (group,))) == 1
        assert call(student1, "SELECT user_id FROM textbook_profiles WHERE user_id=%s", (student2,)) == []
        assert len(call(teacher1, "SELECT user_id FROM textbook_profiles WHERE user_id=%s", (student2,))) == 1
        assert call(teacher2, "SELECT user_id FROM textbook_profiles WHERE user_id=%s", (student2,)) == []
        assert call(student1, "UPDATE textbook_groups SET name='Changed' WHERE id=%s RETURNING id", (group,)) == []
        denied(teacher1, "UPDATE textbook_groups SET owner_id=%s WHERE id=%s", (student1, group))
        denied(student1, "INSERT INTO textbook_memberships VALUES (%s,%s,now())", (group, student2))
        replacement = call(teacher1, "SELECT textbook_group_code(%s,true)", (group,))[0][0]
        assert replacement != code
        denied(student2, "SELECT textbook_join_group(%s)", (code,))
        call(teacher1, "DELETE FROM textbook_memberships WHERE group_id=%s AND user_id=%s", (group, student2))
        assert call(student2, "SELECT id FROM textbook_groups") == []
        with owner.cursor() as cursor:
            cursor.execute(migration)
        assert call(teacher1, "SELECT textbook_group_code(%s,false)", (group,))[0][0] == replacement
        assert len(call(teacher1, "SELECT user_id FROM textbook_memberships WHERE group_id=%s", (group,))) == 1
        feedback_migration = Path(__file__).with_name("002_feedback.sql").read_text(encoding="utf-8")
        with owner.cursor() as cursor:
            cursor.execute(feedback_migration)
        feedback_id = "10000000-0000-0000-0000-000000000001"
        send = "SELECT textbook_send_feedback(%s,%s,%s,%s,%s,%s)"
        values = (feedback_id, "unclear", "Please explain this example", "https://chernoknipnick.github.io/interactive-textbook/it/lecture-01.html", "Student demo", "")
        assert call(None, send, values)[0][0] == feedback_id
        call(None, send, values)
        denied(None, "SELECT * FROM textbook_feedback")
        assert call(student1, "SELECT id FROM textbook_feedback") == []
        assert call(teacher1, "SELECT id::text FROM textbook_feedback") == [(feedback_id,)]
        assert call(student1, "UPDATE textbook_feedback SET status='done' RETURNING id") == []
        denied(teacher1, "UPDATE textbook_feedback SET message='Changed message'")
        call(teacher1, "UPDATE textbook_feedback SET status='planned' WHERE id=%s", (feedback_id,))
        denied(None, send, (feedback_id, "idea", "A valid suggestion text", "https://example.com/", "", ""))
        denied(None, send, (feedback_id, "idea", "A valid suggestion text", "https://chernoknipnick.github.io/interactive-textbook/account/#access_token=bad", "", ""))
        denied(None, send, (feedback_id, "idea", "A valid suggestion text", "", "", "bot"))
        with owner.cursor() as cursor:
            cursor.execute(feedback_migration)
        assert call(teacher1, "SELECT status FROM textbook_feedback WHERE id=%s", (feedback_id,)) == [("planned",)]
        admin_migration = Path(__file__).with_name("003_admin_statistics.sql").read_text(encoding="utf-8")
        with owner.cursor() as cursor:
            cursor.execute(admin_migration)
            cursor.execute(admin_migration)
            cursor.execute("INSERT INTO textbook_administrators VALUES (%s)", (teacher1,))
            for uid, offset, confirmed in [(teacher1,0,True),(teacher2,7,False),(student1,6,True),(student2,20,False)]:
                cursor.execute("""UPDATE auth.users SET email=%s,
                  created_at=(((now() at time zone 'Europe/Moscow')::date-%s)::timestamp at time zone 'Europe/Moscow'),
                  email_confirmed_at=case when %s then now() else null end WHERE id=%s""", (uid+'@example.test',offset,confirmed,uid))
            cursor.execute("INSERT INTO auth.users(id,is_anonymous) VALUES ('00000000-0000-0000-0001-000000000001',true)")
        for uid in [None,teacher2,student1,student2]:
            denied(uid,"SELECT textbook_admin_statistics()")
            denied(uid,"SELECT textbook_admin_users('',1)")
            denied(uid,"SELECT textbook_private.admin_statistics()")
        denied(student1,"INSERT INTO textbook_administrators VALUES (%s)",(student1,))
        denied(teacher1,"INSERT INTO textbook_administrators VALUES (%s)",(teacher2,))
        denied(teacher1,"SELECT email FROM auth.users")
        assert call(student1,"SELECT * FROM textbook_administrators")==[]
        assert len(call(teacher1,"SELECT * FROM textbook_administrators"))==1
        another = call(teacher1,"SELECT textbook_create_group('Second Group')")[0][0]
        another_code = call(teacher1,"SELECT textbook_group_code(%s,false)",(another,))[0][0]
        call(student1,"SELECT textbook_join_group(%s)",(another_code,))
        stats = call(teacher1,"SELECT textbook_admin_statistics()")[0][0]
        assert stats['accounts']==4 and stats['confirmed']==2 and stats['unconfirmed']==2,stats
        assert stats['new_today']==1 and stats['new_7_days']==2,stats
        assert stats['groups']==2 and stats['group_members']==1,stats
        assert len(stats['daily'])==14 and sum(d['count'] for d in stats['daily'])==3,stats
        directory = call(teacher1,"SELECT textbook_admin_users('',1)")[0][0]
        assert directory['total']==4 and len(directory['users'])==4,directory
        assert directory['users'][0]['role']=='administrator'
        assert call(teacher1,"SELECT textbook_admin_users('student one',1)")[0][0]['total']==1
        assert call(teacher1,"SELECT textbook_admin_users(%s,1)",('%',))[0][0]['total']==0
        denied(teacher1,"SELECT textbook_admin_users('',0)")
        denied(teacher1,"SELECT textbook_admin_users(repeat('x',101),1)")
        with owner.cursor() as cursor:
            for i in range(30):
                cursor.execute("INSERT INTO auth.users(id,email) VALUES (%s,%s)",
                  (f'10000000-0000-0000-0000-{i:012d}',f'page-{i}@example.test'))
            cursor.execute(admin_migration)
        first = call(teacher1,"SELECT textbook_admin_users('page-',1)")[0][0]
        second = call(teacher1,"SELECT textbook_admin_users('page-',2)")[0][0]
        assert first['total']==30 and len(first['users'])==25 and len(second['users'])==5
        assert not {u['id'] for u in first['users']} & {u['id'] for u in second['users']}
        owner_migration = Path(__file__).with_name("004_owner_tools.sql").read_text(encoding="utf-8")
        with owner.cursor() as cursor:
            cursor.execute("UPDATE auth.users SET email=%s,email_confirmed_at=now() WHERE id=%s",("chiernyshov.vova@list.ru",teacher1))
            cursor.execute("INSERT INTO textbook_administrators VALUES (%s)",(teacher2,))
            cursor.execute(owner_migration)
        assert call(teacher1,"SELECT textbook_admin_statistics()")[0][0]["accounts"] > 0
        assert call(teacher1,"SELECT textbook_group_code(%s,false)",(group,))[0][0] == replacement
        for ordinary in (student1,teacher2):
            denied(ordinary,"SELECT textbook_create_group('No access')")
            denied(ordinary,"SELECT textbook_admin_users('',1)")
            denied(ordinary,"SELECT textbook_admin_statistics()")
            denied(ordinary,"SELECT textbook_group_code(%s,false)",(group,))
            assert call(ordinary,"SELECT * FROM textbook_feedback")==[]
            assert call(ordinary,"SELECT * FROM textbook_administrators")==[]
            assert call(ordinary,"SELECT * FROM textbook_teachers")==[]
        assert call(student1,"SELECT group_id FROM textbook_memberships WHERE group_id=%s",(another,))
        print("Passed: only designated owner retains teaching and admin access.")
        owner.close()
        print("Passed: account/group isolation, repeatable migrations, feedback submission/deduplication, private inbox and limited status updates.")
        print("Passed: admin-only aggregates/directory, no self-promotion or auth table access, Moscow day boundaries, distinct members, literal search and stable pagination.")
    finally:
        subprocess.run(
            [str(args.pg_bin / "pg_ctl.exe"), "-D", str(data), "-m", "immediate", "-w", "stop"],
            check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=20,
        )
