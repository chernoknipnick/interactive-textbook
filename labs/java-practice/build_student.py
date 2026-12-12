"""Install the public student-only Java lab into a freshly built Pages site."""
import argparse
from hashlib import sha256
import json
import os
from pathlib import Path
import shutil
import subprocess

from exercises import STEPS


LAB = Path(__file__).resolve().parent
MARKER = "<!-- student-java-practice -->"


def build(website):
    root = website / "java-lab"
    if root.exists():
        raise ValueError("Rebuild the base site with python scripts/build.py before adding Java labs")
    root.mkdir()
    for name in ("index.html", "student.css", "access.js", "student.js", "runner.js"):
        shutil.copyfile(LAB / "student" / name, root / name)
    for name in ("editor.js", "checks.js"):
        shutil.copyfile(LAB / "static" / name, root / name)
    config = json.dumps({"exercises": STEPS}, ensure_ascii=False)
    (root / "config.js").write_text("window.studentConfig=" + config + ";\n", encoding="utf-8")

    runtime = root / "runtime"
    runtime.mkdir()
    manifest = json.loads((LAB / "pilot/runtime.json").read_text(encoding="utf-8"))
    for name, metadata in manifest.items():
        data = (LAB / "browser-runtime" / name).read_bytes()
        if sha256(data).hexdigest() != metadata["sha256"]:
            raise ValueError(f"Unexpected digest for {name}")
        (runtime / name).write_bytes(data)

    modules = LAB / "node_modules"
    monaco = modules / "monaco-editor"
    shutil.copytree(monaco / "min/vs", root / "vendor/vs")
    shutil.copyfile(monaco / "LICENSE", root / "vendor/LICENSE")
    binary = modules / ".bin" / ("esbuild.cmd" if os.name == "nt" else "esbuild")
    subprocess.run([str(binary), "./pilot/format.mjs", "--bundle", "--platform=browser", "--format=esm",
                    "--minify", "--legal-comments=linked", "--outfile=" + str(root / "format.mjs")],
                   cwd=LAB, check=True)

    # Training requires sign-in. Only the separate submission screen records edits.
    # The authenticated submission screen shares its checked runtime, editor and exercise bank.
    work = root / "work"
    work.mkdir()
    for item in sorted((LAB / "work").iterdir()):
        if item.suffix in {".js", ".css", ".html", ".mjs"} and item.is_file() and not item.is_symlink():
            shutil.copyfile(item, work / item.name)
    if not (work / "index.html").is_file():
        raise ValueError("Missing authenticated practice entry")
    (website / "account/java-task-titles.json").write_text(
        json.dumps({step["id"]: step["title"] for step in STEPS}, ensure_ascii=False) + "\n",
        encoding="utf-8", newline="\n")
    placements = [
        ("index.html", 2, '<a class="solid-button lab-start" data-lab-entry href="java-lab/?task=lr1-int">Начать ЛР1</a>'),
        ("java/work-lab01.html", 1, '<a class="lab-start" target="_top" href="../java-lab/?task=lr1-int">Начать ЛР1</a>'),
        ("java/work-lab02.html", 1, '<a class="lab-start" target="_top" href="../java-lab/?task=lr2-range">Начать ЛР2</a>'),
    ]
    for name, count, link in placements:
        page = website / name
        html = page.read_text(encoding="utf-8")
        if html.count(MARKER) != count:
            raise ValueError(f"Expected {count} Java lab links in {name}")
        if name.startswith("java/"):
            # Keep the action before the theory links on standalone and embedded pages.
            html = html.replace(MARKER, "")
            if '<div class="related">' not in html:
                raise ValueError(f"No place for the start action in {name}")
            html = html.replace('<div class="related">', '<div class="lab-launch">' + link +
                '<span>Вариант 1 · Тренировка без сдачи. Войди или зарегистрируйся.</span></div><div class="related">', 1)
        page.write_text(html.replace(MARKER, link), encoding="utf-8", newline="\n")
    print(f"Installed {len(STEPS)} student exercises in {root}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("website", type=Path)
    build(parser.parse_args().website.resolve())
