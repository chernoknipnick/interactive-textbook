"""Run with python tests/browser/ai_mechanics.py [--root dist|build] using Playwright + Chrome.

Serve the local subpath entirely through route interception. Each run uses disposable
profiles, no textbook account and no requests to external sites or the real database.
"""
from argparse import ArgumentParser
import math
import mimetypes
from pathlib import Path
import re
from urllib.parse import unquote, urlsplit

from playwright.sync_api import expect, sync_playwright


BOOK = "https://local.example.test/interactive-textbook/"
LAB = BOOK + "neural-network/lab/"
REPO = Path(__file__).resolve().parents[2]


def serve(route, source):
    url = route.request.url
    if not url.startswith(BOOK):
        return route.abort()
    path = unquote(urlsplit(url[len(BOOK):]).path)
    file = (source / path).resolve()
    if file.is_dir():
        file = file / "index.html"
    if source not in file.parents or not file.is_file():
        return route.fulfill(status=404, body="missing")
    mime = {
        ".js": "application/javascript", ".css": "text/css", ".html": "text/html",
    }.get(file.suffix, mimetypes.guess_type(str(file))[0] or "application/octet-stream")
    route.fulfill(path=file, content_type=mime)


def math_checks(page):
    # Compare one update with the numerical gradient of -log(p[3]) for both layers.
    rows = page.evaluate("""() => {
      const {Network, sample, dataset, evaluate, score, shift} = DigitLab;
      const x = sample(3), n = new Network(42,16);
      const arrays = [[n.w1[0],x.indexOf(1)], [n.b1,1], [n.w2[3],2], [n.b2,0]];
      const before = arrays.map(([a,i]) => a[i]);
      const loss = () => -Math.log(n.forward(x).p[3]);
      const eps = 1e-5;
      const derivatives = arrays.map(([a,i]) => {
        const original = a[i];
        a[i] = original + eps; const high = loss();
        a[i] = original - eps; const low = loss();
        a[i] = original;
        return (high-low) / (2*eps);
      });
      const step = n.train(x,3);
      const observed = arrays.map(([a,i],k) => (before[k]-a[i])/step.rate);
      const all = dataset(true);
      const test = evaluate(n);
      const key = item => JSON.stringify(item.x || item.pixels);
      const training = new Set(all.map(key));
      return {
        shapes:[dataset().length, all.length, training.size, test.length, new Set(test.map(key)).size],
        allDigits:test.every(t => test.filter(a => a.digit === t.digit).length === 6),
        separate: test.every(t => !training.has(key(t))),
        consistent: key({x:shift(x,1,0)})===key({x:sample(3,1)}),
        derivatives, observed, improved: step.afterLoss < step.loss,
        norm:n.forward(x).p.reduce((a,b) => a+b)
      };
    }""")
    assert rows["shapes"] == [10, 40, 40, 60, 60]
    assert rows["separate"] and rows["consistent"] and rows["allDigits"] and rows["improved"]
    assert math.isclose(rows["norm"], 1, abs_tol=1e-12)
    assert all(abs(d-o)<1e-8 for d, o in zip(rows["derivatives"], rows["observed"])), rows
    print("PASS 10/40 training, 60 separate controls, probabilities and 4 numerical gradients")


def build_lab(page, width, baseline):
    page.select_option("#hidden-size", str(width))
    page.click("#create-network")
    expect(page.locator("#assembly")).to_be_visible()
    expect(page.locator("#experience")).to_be_hidden()
    for i in [0, 1, 2, 3]:
        stage = page.locator(f"[data-assembly='{i}']")
        stage.click()
        expect(stage).to_have_attribute("aria-pressed", "true")
        expect(page.locator("#assembly-svg rect")).to_have_count(64)
        expect(page.locator("#assembly-svg circle")).to_have_count(0 if i == 0 else width + (10 if i >= 2 else 0))
    page.select_option("#assembly-neuron", str(width - 1))
    expect(page.locator("#assembly-weight")).to_contain_text(str(width * 74))
    page.click("#assembly-replay")
    expect(page.locator("#assembly-neuron")).to_have_value("0")
    page.click("#assembly-next")
    expect(page.locator("#experience")).to_be_visible()
    expect(page.locator("#assembly")).to_be_hidden()
    expect(page.locator("#journey-baseline")).to_have_text(f"{baseline} / 60")
    expect(page.locator("#neurons .neuron")).to_have_count(width)
    expect(page.locator("#hidden-count")).to_contain_text(str(width))
    expect(page.locator("#network-count")).to_contain_text(str(width * 74))
    expect(page.locator("#training-trace .train-trace")).to_have_count(0)
    assert page.evaluate("labDebug.net.steps") == 0


def single_step(page):
    q = page.locator
    page.click("#train-one")
    expect(q("#truth")).to_be_focused()
    assert page.evaluate("labDebug.net.steps") == 0
    page.click("#clear")
    page.select_option("#truth", "3")
    page.click("#train-one")
    expect(q("#learning-change")).to_contain_text("Пустое поле")
    assert page.evaluate("labDebug.net.steps") == 0
    page.click("#recognize")
    expect(q("#stale")).to_contain_text("Поле пустое")
    expect(q("#bars .winner")).to_contain_text("10,0%")
    page.click("[data-step='0']")
    page.keyboard.press("ArrowRight")
    page.keyboard.press("ArrowDown")
    page.keyboard.press("Space")
    expect(q("#drawing .pixel").nth(9)).to_have_attribute("aria-pressed", "true")
    page.keyboard.press("Tab")
    expect(q("#example")).to_be_focused()
    page.click("#clear")
    q("#drawing .pixel").first.scroll_into_view_if_needed()
    a = q("#drawing .pixel").first.bounding_box()
    b = q("#drawing .pixel").nth(7).bounding_box()
    page.mouse.move(a["x"] + a["width"]/2, a["y"] + a["height"]/2)
    page.mouse.down()
    page.mouse.move(b["x"] + b["width"]/2, b["y"] + b["height"]/2, steps=20)
    page.mouse.up()
    assert page.evaluate("labDebug.input.slice(0,8)") == [1]*8
    q("#drawing .pixel").first.click()
    assert page.evaluate("labDebug.input[0]") == 0
    page.select_option("#example", "3")
    page.click("#noise")
    expect(q("#example")).to_have_value("")
    assert page.evaluate("labDebug.input.some((x,i) => x!==DigitLab.sample(3)[i])")
    page.select_option("#example", "3")
    page.click("[data-step='1']")
    expect(q("#weights-details")).to_have_attribute("open", "")
    expect(q("#weights button")).to_have_count(64)
    page.keyboard.press("ArrowDown")
    page.keyboard.press("Enter")
    expect(q("#neuron-title")).to_contain_text("Нейрон 5")
    q("#weights button").nth(63).click()
    expect(q("#weight-calculation")).to_contain_text("Клетка 64")
    page.click("[data-step='2']")
    expect(q("#truth")).to_be_focused()
    page.select_option("#truth", "0")
    page.click("#train-one")
    assert page.evaluate("labDebug.net.steps") == 1
    expect(q("#builder-status")).to_contain_text("шагов обучения")
    q("#training-trace summary").click()
    expect(q("#training-trace code").nth(1)).to_contain_text("label = 0")
    expect(q("#training-trace .trace-selected")).to_have_count(1)
    assert page.evaluate("""() => [...document.querySelectorAll('.trace-pixels span')]
        .indexOf(document.querySelector('.trace-selected')) ===
        [...document.querySelectorAll('#drawing .pixel')].indexOf(document.querySelector('#drawing .chosen'))""")
    page.click("#shift")
    expect(q("#answer")).to_have_text("—")
    expect(q("#truth")).to_have_value("")
    expect(q("#training-trace details")).to_have_count(0)
    page.select_option("#example", "3")
    page.click("#reset")
    print("PASS keyboard, drag, restore, noise, missing labels, empty field, zero label, stale trace")


def training(page, width, initial, rich):
    q = page.locator
    page.click("#recognize")
    expect(q("#bars .bar-row")).to_have_count(10)
    assert page.evaluate("labDebug.net.steps") == 0
    page.click("#train-base")
    expect(q("#train-rich")).to_be_enabled()
    expect(q("#score-before")).to_have_text(f"{initial} / 60")
    expect(q("#score-after")).to_have_text("15 / 60")
    expect(q("#answer")).to_have_text(re.compile("^3 "))
    expect(q("#training-trace")).to_contain_text("Набор из 10")
    page.click("#shift")
    page.click("#recognize")
    expect(q("#answer")).to_have_text(re.compile("^5 "))
    page.click("#train-rich")
    expect(q("#reset")).to_be_enabled()
    assert page.evaluate("labDebug.net.steps") == 4000
    expect(q("#training-trace")).to_contain_text("Набор из 40")
    expect(q("#score-before")).to_have_text("15 / 60")
    expect(q("#score-after")).to_have_text(f"{rich} / 60")
    expect(q("#journey-baseline")).to_have_text(f"{initial} / 60")
    expect(q("#journey-now")).to_have_text(f"{rich} / 60")
    expect(q("#answer")).to_have_text(re.compile("^3 "))
    page.click("#reset")
    expect(q("#journey-now")).to_have_text(f"{initial} / 60")
    page.select_option("#example", "3")
    print(f"PASS {width} hidden units, {initial} / 15 / {rich} out of 60; shifted digit 5 then 3")


def failed_training(page):
    # A calculation failure should keep the existing model, unlock the UI and allow retry.
    page.evaluate("""() => {
        window.previous = labDebug.net;
        const train = DigitLab.Network.prototype.train;
        DigitLab.Network.prototype.train = function(x, y, rate) {
            if (this.steps===250) {
                DigitLab.Network.prototype.train=train;
                throw Error("Simulated interruption for learner test");
            }
            return train.call(this,x,y,rate);
        };
    }""")
    page.click("#train-base")
    expect(page.locator("#model-state")).to_contain_text("Не удалось")
    expect(page.locator("#create-network")).to_be_enabled()
    expect(page.locator("#contest-launch")).to_be_enabled()
    assert page.evaluate("window.previous === labDebug.net")
    page.click("#train-base")
    expect(page.locator("#journey-now")).to_have_text("15 / 60")
    print("PASS failed training preserves prior model, unlocks controls and retries")


def present(page):
    q = page.locator
    page.click("#contest-launch")
    expect(page).to_have_url(LAB + "#presentation")
    expect(q("main")).to_be_hidden()
    for step in range(1,9):
        expect(q("#contest-progress")).to_have_text(f"Шаг {step} из 8")
        if step == 4:
            q("#contest-content .train-trace summary").click()
            expect(q("#contest-content .trace-selected")).to_have_count(1)
            expect(q("#contest-content figure")).to_have_count(10)
        if step == 6:
            q("#contest-content .dataset-all summary").click()
            expect(q("#contest-content .dataset-all figure")).to_have_count(40)
            expect(q(".contest-answer strong")).to_have_text("5")
        if step == 7:
            expect(q(".contest-answer strong")).to_have_text("3")
            expect(q(".dataset-check-bar .dataset-error")).to_have_count(17)
            expect(q(".dataset-check-bar .dataset-hit")).to_have_count(43)
            for key, n in {"start":7,"base":15,"rich":43}.items():
                expect(q("#contest-score-" + key)).to_have_text(f"{n} / 60")
            q("#contest-content .dataset-all summary").click()
            expect(q("#contest-content .dataset-miss")).to_have_count(17)
        if step == 8:
            page.click("[data-answer='example']")
            expect(q(".contest-quiz p")).to_contain_text("одном примере")
            page.click("[data-answer='control']")
            expect(q(".contest-quiz p")).to_contain_text("Верно")
        page.click("#contest-next")
    expect(q("#contest-progress")).to_have_text("Шаг 1 из 8")
    page.click("#contest-exit")
    expect(page).to_have_url(LAB)
    expect(q("#contest-launch")).to_be_focused()
    expect(q("#experience")).to_be_visible()
    page.click("#contest-launch")
    page.go_back()
    expect(q("#contest-launch")).to_be_focused()
    expect(q("#experience")).to_be_visible()
    print("PASS presentation steps 1-8, both quizzes, restart, exit and browser Back")


def run():
    parser = ArgumentParser()
    parser.add_argument("--root", choices=["dist", "build"], default="dist")
    source = REPO / parser.parse_args().root
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome")
        errors = []
        def context(**kwargs):
            ctx = browser.new_context(**kwargs)
            ctx.on("response", lambda r: errors.append(str(r.url)) if r.status >= 400 else None)
            ctx.route("**/*", lambda route: serve(route, source))
            p = ctx.new_page()
            p.on("pageerror", lambda exc: errors.append(str(exc)))
            p.set_default_timeout(5000)
            return p
        p = context(viewport={"width":1440,"height":920}, reduced_motion="reduce")
        p.goto(LAB)
        math_checks(p)
        for width, initial, rich in [(16,7,43),(8,3,45),(24,4,43)]:
            build_lab(p,width,initial)
            if width == 16:
                single_step(p)
            training(p,width,initial,rich)
        failed_training(p)
        present(p)
        p = context(viewport={"width":375,"height":812},has_touch=True,is_mobile=True)
        p.goto(LAB + "#presentation")
        expect(p.locator("#contest-title")).to_be_visible()
        p.tap("#contest-exit")
        expect(p).to_have_url(LAB)
        p.tap("#create-network")
        expect(p.locator("#assembly-inspect")).to_be_visible(timeout=9000)
        p.tap("#assembly-next")
        p.tap("#clear")
        for i in [0,1,2,1]:
            p.locator("#drawing .pixel").nth(i).tap()
        assert p.evaluate("labDebug.input.slice(0,3)") == [1,0,1]
        p.select_option("#example", "3")
        p.tap("#recognize")
        expect(p.locator("#answer")).to_be_in_viewport()
        print("PASS direct presentation URL, normal assembly animation, mobile touch and recognition")
        browser.close()
        assert not errors, errors


if __name__ == "__main__":
    run()
