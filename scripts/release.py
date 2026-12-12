"""Build, verify and optionally package one textbook revision. No network or deploy."""
import argparse
from hashlib import sha256
from html.parser import HTMLParser
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import zipfile

ROOT = Path(__file__).resolve().parents[1]
SITE = ROOT / "build"
EDGE = ROOT / "supabase/functions/java-exam"
LAB = ROOT / "labs/java-practice"
SENSITIVE = {"materials.json","criteria.json","tickets.json","teacher-key.txt","index.ts","service_role","secrets.json"}
REQUIRED = (
    "index.html","account/index.html","account/account.js","account/config.js",
    "account/exam.js","account/pilot-access.js","account/java-task-titles.json","account/supabase.js",
    "neural-network/index.html","neural-network/lab/record.js","neural-network/worksheet.docx",
    "java-lab/index.html","java-lab/access.js","java-lab/student.js","java-lab/config.js","java-lab/editor.js",
    "java-lab/checks.js","java-lab/runner.js","java-lab/runtime/runner.core.wasm",
    "java-lab/work/index.html","java-exam/index.html","java-exam/session.js",
    "java-exam/teacher/index.html","java-exam/teacher/app.js",
)
def check(test, why):
    if not test:
        raise ValueError(why)

def flag(name):
    raw = os.environ.get("TEXTBOOK_JAVA_"+name,"").strip().lower()
    check(raw in ("","true","false"), "Expected true or false for "+name)
    return raw=="true"

def configure(raw, practice, exam, pilot=False):
    check(not (pilot and (practice or exam)), "Pilot mode cannot be combined with public Java features")
    check(raw.count("javaPilot:false")==1, "Expected pilot mode to be off in source")
    # Only the URL already used by the textbook can be selected. Never inject an arbitrary host.
    site = re.search(r'\burl:\s*"(https://[a-z0-9-]+\.supabase\.co)"', raw)
    check(site and "publishableKey:" in raw, "Missing Supabase browser configuration")
    opt='javaPractice: {enabled:false}'
    target='javaExam: {api:"", origin:""}'
    check(raw.count(opt)==1 and raw.count(target)==1,"Expected the safe default configuration")
    if pilot:
        # Cached clients from before the pilot only see disabled public flags.
        raw = raw.replace("javaPilot:false", 'javaPilot:true, javaPilotApi:"'+site[1]+'/functions/v1/java-exam"')
    if practice:
        raw = raw.replace(opt, 'javaPractice: {enabled:true}')
    if exam:
        raw = raw.replace(target, 'javaExam: {api:"'+site[1]+'/functions/v1/java-exam", origin:""}')
    return raw

def private_material(path):
    check(not path.resolve().is_relative_to(ROOT),"Private exam material must live outside the repository")
    raw=path.read_bytes()
    obj=json.loads(raw)
    ids={str(i) for i in range(1,41)}
    check(set(obj)=={"tickets","keys","starters"} and all(set(obj[k])==ids for k in obj), "Expected all 40 variants")
    for n in ids:
        check(obj["tickets"][n]["id"]==int(n) and obj["starters"][n] and
              all(obj["keys"][n][s] for s in ("theory","checks","expected","why")), "Invalid ticket "+n)
    return obj,raw

def audit(path, data):
    lower=path.name.lower()
    check(lower not in SENSITIVE and not lower.startswith(".env") and path.suffix.lower() not in
          {".sql",".db",".sqlite3",".sqlite",".py",".pem",".key",".log",".ts",".map"} and
          not set(path.parts).intersection({".git","supabase","local-state","node_modules",".private"}),
          "Private file in Pages: "+str(path))
    if path.suffix.lower() in {".js",".mjs",".json",".html",".txt",".css"}:
        check(not re.search(rb'sb_secret_[a-zA-Z0-9_]+|SUPABASE_SERVICE_ROLE_KEY|-----BEGIN [^\n]*PRIVATE KEY|offline-demo|window\.demoRoster\s*=', data),
              "Server credential or fixture in "+str(path))

class Dependencies(HTMLParser):
    def __init__(self):
        super().__init__()
        self.files=[]
        self.base=""
    def handle_starttag(self,tag,attrs):
        attrs=dict(attrs)
        if tag=="base":
            self.base=attrs.get("href","")
        if tag=="script" or (tag=="link" and attrs.get("rel")=="stylesheet"):
            self.files.append(attrs.get("src" if tag=="script" else "href",""))

def verify(site,materials=None):
    site=site.resolve()
    for name in REQUIRED:
        check((site/name).is_file() and (site/name).stat().st_size, "Missing "+name)
    for name in ("account/index.html","java-lab/index.html","java-lab/work/index.html","java-exam/index.html",
                 "java-exam/teacher/index.html","neural-network/lab/index.html"):
        doc=Dependencies()
        doc.feed((site/name).read_text(encoding="utf-8"))
        for uri in doc.files:
            uri=uri.split("?")[0].split("#")[0]
            if not uri:continue
            local=((site/name).parent / doc.base / uri).resolve()
            check(local.is_relative_to(site) and local.is_file(),f"{name}: unresolved local dependency {uri}")
    titles=json.loads((site/"account/java-task-titles.json").read_bytes())
    check(len(titles)==11 and all(titles.get(k) for k in ("lr1-int","lr2-range")), "Task list mismatch")
    plain=(site/"java-lab/index.html").read_bytes()
    check(b"account/supabase.js" in plain and b"./access.js" in plain and b"pilot.js" not in plain
          and b'<template id="practiceTemplate">' in plain and b'./student.js' not in plain,
          "Training requires the sign-in gate and must not start a journal")
    answers=[k[s].encode("utf-8") for k in materials["keys"].values() for s in ("theory","checks")] if materials else []
    digests={}
    for file in sorted(site.rglob("*")):
        check(not file.is_symlink() and file.resolve().is_relative_to(site),"Invalid public link")
        if not file.is_file():continue
        rel=file.relative_to(site)
        payload=file.read_bytes()
        audit(rel,payload)
        if answers and file.suffix in (".html",".js",".json",".txt",".mjs"):
            check(not any(a in payload for a in answers),f"Exam key in {rel}")
        digests[rel.as_posix()]=sha256(payload).hexdigest()
    return digests

def bundle(dest, entries):
    with zipfile.ZipFile(dest,"w",compression=zipfile.ZIP_DEFLATED) as z:
        for name,data in sorted(entries):
            zi=zipfile.ZipInfo(name)
            zi.compress_type=zipfile.ZIP_DEFLATED
            zi.create_system=3
            zi.external_attr=0o100644<<16
            z.writestr(zi,data)
    with zipfile.ZipFile(dest) as z:
        check(z.testzip() is None, "Damaged package")
    return sha256(dest.read_bytes()).hexdigest()

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--build",action="store_true",help="Rebuild after npm ci in labs/java-practice")
    parser.add_argument("--out",type=Path,help="Local directory outside the checkout")
    parser.add_argument("--materials",type=Path,help="Private materials.json, never put this in Git")
    args=parser.parse_args()
    practice,exam,pilot=flag("PRACTICE"),flag("EXAM"),flag("PILOT")
    if args.materials:
        check(args.out is not None,"Use --out with --materials")
    if args.out:
        check(not args.out.resolve().is_relative_to(ROOT),"Store deploy archives outside the repository")
    if args.build:
        for script in (["scripts/build.py"],["labs/java-practice/build_student.py","build"]):
            subprocess.run([sys.executable,*script],cwd=ROOT,check=True)
    check(SITE.resolve()==ROOT/"build" and (SITE/"account/config.js").resolve().is_relative_to(SITE),"Invalid build path")
    config=(ROOT/"dist/account/config.js").read_text(encoding="utf-8")
    (SITE/"account/config.js").write_text(configure(config,practice,exam,pilot),encoding="utf-8",newline="\n")
    material,raw=private_material(args.materials) if args.materials else (None,None)
    digests=verify(SITE,material)
    print(f"Verified {len(digests)} files. Public practice: {practice}. Public exam: {exam}. Restricted pilot: {pilot}.")
    if not args.out:return
    output=args.out.resolve()
    output.mkdir(exist_ok=True,parents=True)
    files={}
    files["Pages.zip"]=bundle(output/"Pages.zip",[(name,(SITE/name).read_bytes()) for name in digests])
    if raw:
        scripts=sorted((ROOT/"supabase").glob("[0-9][0-9][0-9]_*.sql"))
        check([int(p.name[:3]) for p in scripts]==list(range(1,8)), "Expected seven migrations")
        folder="supabase/functions/java-exam/"
        entries=[("supabase/"+p.name,p.read_bytes()) for p in scripts]
        entries += [(folder+name,(EDGE/name).read_bytes()) for name in ("index.ts","api.mjs","gateway.mjs")]
        entries.append((folder+"materials.json",raw))
        entries.append(("DEPLOY.md",(ROOT/"docs/DEPLOY.md").read_bytes()))
        files["Supabase-PRIVATE.zip"]=bundle(output/"Supabase-PRIVATE.zip",entries)
    manifest={"practice":practice,"exam":exam,"pilot":pilot,"sha256":files,"site_files":digests}
    (output/"manifest.json").write_text(json.dumps(manifest,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    print("Local only:",", ".join(files))

if __name__=="__main__":
    main()
