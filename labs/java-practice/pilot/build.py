"""Add the optional 24-hour browser pilot to the already verified Pages artifact."""
import argparse
import concurrent.futures
import hashlib
import json
import os
from datetime import datetime, timezone
from pathlib import Path
import shutil
import subprocess
import sys
import urllib.request

LAB = Path(__file__).resolve().parents[1]
PILOT = LAB / "pilot"
sys.path.insert(0, str(LAB))
from server import STARTER, STEPS


def materialize_runtime(target):
    cache = LAB / ".runtime-cache"
    cache.mkdir(exist_ok=True)
    target.mkdir()
    manifest = json.loads((PILOT / "runtime.json").read_text())
    def install(entry):
        name, asset = entry
        path = cache / name
        if not path.exists() or hashlib.sha256(path.read_bytes()).hexdigest() != asset["sha256"]:
            payload = urllib.request.urlopen(asset["url"], timeout=90).read()
            if hashlib.sha256(payload).hexdigest() != asset["sha256"]:
                raise ValueError(f"Unexpected digest for {name}")
            path.write_bytes(payload)
        shutil.copyfile(path, target / name)
    with concurrent.futures.ThreadPoolExecutor(4) as pool:
        list(pool.map(install, manifest.items()))


def build(website, until):
    deadline = datetime.fromisoformat(until)
    if deadline.tzinfo is None:
        raise ValueError("An explicit timezone is required")
    if datetime.now(timezone.utc) >= deadline:
        print("Trial closed. Using the regular textbook.")
        return
    root = website / "java-lab"
    shutil.copytree(LAB / "static", root, dirs_exist_ok=True)
    html = (root / "index.html").read_text(encoding="utf-8-sig")
    html = html.replace('href="/teacher"', 'href="./?role=teacher"').replace('href="/"','href="./"')
    html = html.replace('href="/lab.css"', 'href="./lab.css"').replace('src="/','src="./')
    html = html.replace('<script defer src="./editor.js">','<script defer src="../account/config.js"></script><script defer src="../account/supabase.js"></script><script defer src="./config.js"></script><script defer src="./pilot.js"></script><script defer src="./editor.js">')
    html = html.replace('<main class="wrap">','<main class="wrap"><p class="note"><a href="../#java">← К курсу Java</a> · Суточная проба. Код и история хранятся в этом браузере.</p>')
    html = html.replace('id="teacherLink"', 'id="teacherLink" hidden')
    account = website / "account/index.html"
    dashboard = account.read_text(encoding="utf-8")
    heading = '<p class="muted">Все аккаунты учебника'
    if heading not in dashboard: raise ValueError("Missing administrator panel")
    link = '<a data-java-pilot href="../java-lab/?role=teacher">История Java-практикума</a>'
    account.write_text(dashboard.replace(heading,link+heading,1).replace("</body>",'<script src="../java-lab/expiry.js" defer></script></body>'),encoding="utf-8")
    html = html.replace('<div id="attempts">','<button id="importAttempt" class="quiet">Открыть файл попытки</button><input id="importFile" type="file" accept=".json,application/json" hidden><div id="attempts">')
    html = html.replace('</main>', '<p class="note"><a href="./runtime/THIRD_PARTY_LICENSES.txt">Java-среда Ristretto и лицензии</a> · <a href="./vendor/LICENSE">Monaco Editor</a></p></main>')
    (root / "index.html").write_text(html, encoding="utf-8")
    config = json.dumps({"until":until,"starter":STARTER,"exercises":STEPS},ensure_ascii=False)
    (root / "config.js").write_text("window.pilotConfig="+config+";\n",encoding="utf-8")
    shutil.copyfile(PILOT / "pilot.js", root / "pilot.js")
    package = LAB / "node_modules/monaco-editor"
    shutil.copytree(package / "min/vs", root / "vendor/vs")
    shutil.copyfile(package / "LICENSE", root / "vendor/LICENSE")
    binary = LAB / "node_modules/.bin" / ("esbuild.cmd" if os.name == "nt" else "esbuild")
    subprocess.run([str(binary),"./pilot/format.mjs","--bundle","--platform=browser","--format=esm",
                    "--minify","--legal-comments=linked","--outfile="+str(root.resolve()/"format.mjs")],cwd=LAB,check=True)
    materialize_runtime(root / "runtime")
    index = website / "index.html"
    text = index.read_text(encoding="utf-8")
    link = '<a data-java-pilot class="outline-button" href="java-lab/">Попробовать Java-практикум →</a>'
    for marker in ('<a class="outline-button" href="#all-practice">','<a href="#java-practice">К практическим'):
        if marker not in text: raise ValueError("Missing pilot link placement")
        text=text.replace(marker,link+marker,1)
    text=text.replace("</body>",'<script src="java-lab/expiry.js" defer></script></body>',1)
    index.write_text(text, encoding="utf-8")
    (root / "expiry.js").write_text(
        "const remaining=Date.parse("+json.dumps(until)+")-Date.now();\n"
        "const hide=()=>document.querySelectorAll('[data-java-pilot]').forEach(a=>a.remove());\n"
        "if(remaining<=0)hide();else setTimeout(hide,remaining);\n",encoding="utf-8")
    print("Java pilot built until",until)


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("website",type=Path)
    parser.add_argument("--until")
    options=parser.parse_args()
    until=options.until or json.loads((LAB/"pilot-window.json").read_text())["until"]
    build(options.website.resolve(),until)
