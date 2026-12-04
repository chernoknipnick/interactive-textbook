"""Loopback-only, two-role demo. SQLite stores only this computer's test attempts."""
import argparse
import io
import json
import sqlite3
import subprocess
import tarfile
import threading
import time
import uuid
import webbrowser
from urllib.request import urlopen
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

from exercises import STEPS, BY_ID

ROOT = Path(__file__).resolve().parent
IMAGE = "eclipse-temurin:21-jdk-jammy"
SLOTS = threading.BoundedSemaphore(2)
STARTER = """import java.util.Scanner;

public class Main {
    public static void main(String[] args) {
        Scanner input = new Scanner(System.in);
        int temperature = input.nextInt();

        // Добавьте условие и выведите результат.
    }
}
"""


class Problem(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


@contextmanager
def connection():
    db = sqlite3.connect(DB, timeout=5)
    db.row_factory = sqlite3.Row
    try:
        with db:
            yield db
    finally:
        db.close()


def setup():
    DB.parent.mkdir(parents=True, exist_ok=True)
    with connection() as db:
        db.executescript("""
        PRAGMA journal_mode=WAL;
        CREATE TABLE IF NOT EXISTS attempts (
            id TEXT PRIMARY KEY, started INTEGER NOT NULL, submitted INTEGER,
            revision INTEGER NOT NULL DEFAULT 0, code TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS events (
            attempt TEXT NOT NULL, seq INTEGER NOT NULL, data TEXT NOT NULL,
            PRIMARY KEY(attempt, seq));
        """)
        columns = {row["name"] for row in db.execute("PRAGMA table_info(attempts)")}
        if "exercise" not in columns:
            db.execute("ALTER TABLE attempts ADD COLUMN exercise TEXT DEFAULT 'temperature'")
        if "starter" not in columns:
            db.execute("ALTER TABLE attempts ADD COLUMN starter TEXT")


def now():
    return time.time_ns() // 1_000_000


def attempt(db, key):
    row = db.execute("SELECT * FROM attempts WHERE id=?", (key,)).fetchone()
    if not row:
        raise Problem(404, "Попытка не найдена.")
    return dict(row)


def validate_event(e, code):
    if not isinstance(e, dict) or type(e.get("ms")) is not int or not 0 <= e["ms"] <= 2**53-1:
        raise Problem(400, "Некорректное время события.")
    kind = e.get("kind")
    if kind in ("edit", "paste"):
        at, drop, value = e.get("at"), e.get("drop"), e.get("text")
        if type(at) is not int or type(drop) is not int or not isinstance(value, str) or not (0 <= at <= at+drop <= len(code)):
            raise Problem(400, "Правка не соответствует версии кода.")
        code = code[:at] + value + code[at+drop:]
        if len(code.encode()) > 65536:
            raise Problem(400, "Предел тестового редактора — 64 КиБ кода.")
    elif kind not in ("copy", "hint", "run", "result"):
        raise Problem(400, "Неизвестный тип события.")
    return code


def save(key, payload, submit):
    base, batch = payload.get("base"), payload.get("events")
    if type(base) is not int or base < 0 or not isinstance(batch, list) or len(batch) > 256:
        raise Problem(400, "Некорректный пакет событий.")
    with connection() as db:
        db.execute("BEGIN IMMEDIATE")
        row = attempt(db, key)
        code, rev = row["code"], row["revision"]
        if base > rev:
            raise Problem(409, "Пропущены изменения. Обновите страницу для восстановления.")
        for seq, event in enumerate(batch, base+1):
            data = json.dumps(event, sort_keys=True, ensure_ascii=False)
            if seq <= rev:
                prior = db.execute("SELECT data FROM events WHERE attempt=? AND seq=?", (key, seq)).fetchone()
                if not prior or prior[0] != data:
                    raise Problem(409, "Эту попытку изменили в другом окне.")
                continue
            if row["submitted"]:
                raise Problem(409, "Эта попытка уже сдана.")
            code = validate_event(event, code)
            db.execute("INSERT INTO events VALUES(?,?,?)", (key, seq, data))
            rev = seq
        if base+len(batch) != rev:
            raise Problem(409, "В другом окне уже есть более свежая версия.")
        stamp = row["submitted"] or (now() if submit else None)
        db.execute("UPDATE attempts SET revision=?,code=?,submitted=? WHERE id=?", (rev,code,stamp,key))
        return {"revision":rev, "submitted":stamp}


def execute_java(source, stdin):
    if not isinstance(stdin,str) or len(stdin.encode())>4096:
        raise Problem(400, "Предел ввода — 4 КиБ.")
    if not SLOTS.acquire(blocking=False):
        raise Problem(429, "Оба исполнителя заняты. Повторите запуск через несколько секунд.")
    name = "java-practice-" + uuid.uuid4().hex
    try:
        archive = io.BytesIO()
        with tarfile.open(fileobj=archive,mode="w") as tar:
            for filename, value in (("Main.java",source),("input.txt",stdin+"\n")):
                content=value.encode()
                info=tarfile.TarInfo(filename)
                info.size=len(content)
                tar.addfile(info,io.BytesIO(content))
        script = ("tar -xf - && { javac -J-Xmx96m -encoding UTF-8 -proc:none Main.java && "
                  "java -Xmx96m -Dfile.encoding=UTF-8 -cp . Main <input.txt; } >output 2>&1; "
                  "status=$?; head -c 8192 output; exit $status")
        cmd=["docker","run","--rm","--pull=never","--name",name,"-i","--network=none",
             "--read-only","--cap-drop=ALL","--security-opt=no-new-privileges","--pids-limit=80",
             "--cpus=1","--memory=384m","--memory-swap=384m","--log-driver=none",
             "--ulimit","fsize=65536:65536","--user","65534:65534",
             "--tmpfs","/work:rw,nosuid,nodev,size=16m,mode=1777","--tmpfs","/tmp:rw,nosuid,nodev,size=16m,mode=1777",
             "-w","/work","--entrypoint","sh",IMAGE,"-c",script]
        try:
            proc=subprocess.run(cmd,input=archive.getvalue(),capture_output=True,timeout=18)
        except subprocess.TimeoutExpired:
            subprocess.run(["docker","rm","-f",name],capture_output=True,timeout=12)
            return {"ok":False,"output":"Время запуска истекло. Проверьте условие завершения программы."}
        if proc.returncode==125:
            raise Problem(503,"Исполнитель недоступен. Проверьте Docker Desktop и наличие образа Java.")
        return {"ok":proc.returncode==0, "output":(proc.stdout+proc.stderr)[:8192].decode("utf-8","replace")}
    except (OSError,subprocess.TimeoutExpired):
        raise Problem(503,"Не удалось связаться с локальным исполнителем Docker.")
    finally:
        SLOTS.release()


def format_java(source):
    if not isinstance(source, str) or len(source.encode()) > 65536:
        raise Problem(400, "Предел редактора — 64 КиБ кода.")
    try:
        job = subprocess.run(
            ["node", str(ROOT / "node_modules/prettier/bin/prettier.cjs"), "--plugin",
             "prettier-plugin-java", "--parser", "java", "--no-config", "--no-editorconfig",
             "--tab-width", "4", "--end-of-line", "lf"],
            cwd=ROOT, input=source.encode(), capture_output=True, timeout=10)
    except (OSError, subprocess.TimeoutExpired):
        raise Problem(503, "Форматтер недоступен. Проверьте Node.js и повторите.")
    if job.returncode:
        raise Problem(422, "Форматтер не разобрал код. Запустите программу и проверьте синтаксис.")
    return {"code":job.stdout.decode("utf-8")}


class Handler(BaseHTTPRequestHandler):
    def send_data(self,status,data,mime="application/json; charset=utf-8"):
        if not isinstance(data,bytes):
            data=json.dumps(data,ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type",mime)
        self.send_header("Content-Length",str(len(data)))
        self.send_header("Cache-Control","no-store")
        self.send_header("X-Content-Type-Options","nosniff")
        self.send_header("Content-Security-Policy","default-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data:; worker-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'")
        self.end_headers()
        self.wfile.write(data)

    def serve(self, post):
        try:
            host=self.headers.get("Host","")
            if host != f"127.0.0.1:{self.server.server_port}":
                raise Problem(403,"Только локальный доступ.")
            path=urlsplit(self.path).path
            if post:
                if self.headers.get("Origin") != "http://"+host or self.headers.get("Content-Type","").split(";")[0]!="application/json":
                    raise Problem(403,"Запрос должен исходить из редактора.")
                size=int(self.headers.get("Content-Length","0"))
                if not 0<size<=2_000_000:
                    raise Problem(413,"Некорректный размер запроса.")
                payload=json.loads(self.rfile.read(size))
                if not isinstance(payload,dict): raise ValueError()
            if path=="/api/exercise" and not post:
                result={"starter":STARTER}
            elif not post and path=="/api/exercises":
                result=STEPS
            elif post and path=="/api/format":
                result=format_java(payload.get("code"))
            elif path=="/api/attempts":
                with connection() as db:
                    if post:
                        key=uuid.uuid4().hex
                        exercise=payload.get("exercise","temperature")
                        if exercise != "temperature" and exercise not in BY_ID:
                            raise Problem(400,"Неизвестное задание.")
                        starter=BY_ID[exercise]["starter"] if exercise in BY_ID else STARTER
                        db.execute("INSERT INTO attempts(id,started,code,exercise,starter) VALUES(?,?,?,?,?)",(key,now(),starter,exercise,starter))
                        result=attempt(db,key)
                    else:
                        result=[dict(r) for r in db.execute("SELECT id,started,submitted,revision,exercise FROM attempts ORDER BY started DESC")]
            elif path.startswith("/api/attempts/"):
                parts=path.split("/")
                key=parts[3]
                if not post and len(parts)==4:
                    with connection() as db:
                        db.execute("BEGIN")
                        result=attempt(db,key)
                        result["starter"]=result["starter"] or STARTER
                        result["events"]=[json.loads(r[0]) for r in db.execute("SELECT data FROM events WHERE attempt=? ORDER BY seq",(key,))]
                elif post and len(parts)==5 and parts[4] in ("events","submit"):
                    result=save(key,payload,parts[4]=="submit")
                elif post and len(parts)==5 and parts[4] in ("run","check-run"):
                    with connection() as db: row=attempt(db,key)
                    if row["submitted"] or payload.get("revision")!=row["revision"]:
                        raise Problem(409,"Перед запуском требуется сохранить актуальную версию.")
                    source=payload.get("sample") if parts[4]=="check-run" else row["code"]
                    if not isinstance(source,str) or len(source.encode())>65536: raise Problem(400,"Некорректная программа.")
                    result=execute_java(source,payload.get("stdin",""))
                else: raise Problem(404,"Неизвестное действие.")
            elif not post and path.startswith("/vendor/vs/"):
                root = (ROOT / "node_modules/monaco-editor/min/vs").resolve()
                asset = (root / path.removeprefix("/vendor/vs/")).resolve()
                types = {".js":"text/javascript", ".css":"text/css", ".ttf":"font/ttf"}
                if not asset.is_relative_to(root) or asset.suffix not in types or not asset.is_file():
                    raise Problem(404, "Файл редактора не найден.")
                return self.send_data(200, asset.read_bytes(), types[asset.suffix])
            elif not post and path in ("/","/teacher","/checks.js","/editor.js","/app.js","/lab.css"):
                filename,mime={"/":("index.html","text/html"),"/teacher":("index.html","text/html"),
                               "/checks.js":("checks.js","text/javascript"), "/editor.js":("editor.js","text/javascript"), "/app.js":("app.js","text/javascript"),"/lab.css":("lab.css","text/css")}[path]
                return self.send_data(200,(ROOT/"static"/filename).read_bytes(),mime+"; charset=utf-8")
            else: raise Problem(404,"Страница не найдена.")
            self.send_data(200,result)
        except Problem as error: self.send_data(error.status,{"error":str(error)})
        except (ValueError,TypeError,KeyError): self.send_data(400,{"error":"Не удалось прочитать запрос."})
        except (BrokenPipeError,ConnectionResetError): pass

    def do_GET(self): self.serve(False)
    def do_POST(self): self.serve(True)


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--port",type=int,default=8791)
    parser.add_argument("--open",action="store_true",help="Open the student page in the default browser")
    parser.add_argument("--db",type=Path,default=ROOT/"data"/"attempts.sqlite3")
    args=parser.parse_args()
    address=f"http://127.0.0.1:{args.port}/"
    if args.open:
        try:
            with urlopen(address+"api/exercise",timeout=1) as existing:
                if json.load(existing).get("starter")==STARTER:
                    webbrowser.open(address)
                    raise SystemExit(0)
        except (OSError,ValueError):
            pass
    DB=args.db
    setup()
    server=ThreadingHTTPServer(("127.0.0.1",args.port),Handler)
    print(f"http://127.0.0.1:{server.server_port}/",flush=True)
    if args.open:
        webbrowser.open(address)
    server.serve_forever()
