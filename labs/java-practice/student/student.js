(() => {
  "use strict";
  const access = window.practiceAccess;
  if (!access?.owner || !access.active()) return;
  const el = id => document.getElementById(id);
  const tasks = window.studentConfig?.exercises || [];
  if (!tasks.length) {
    el("taskTitle").textContent = "Не удалось загрузить задания";
    el("instruction").textContent = "Обнови страницу или открой работы в учебнике.";
    return;
  }
  const drafts = new Map();
  const storageKey = id => "java-lr-student-v2/" + access.owner + "/" + id;
  const picker = el("exercisePicker");
  let task;
  let editor;
  let busy = false;
  let changingTask = false;
  let hintCount = 0;
  let themeObserver;

  function draftFor(item) {
    if (!drafts.has(item.id)) {
      let saved;
      try { saved = JSON.parse(sessionStorage.getItem(storageKey(item.id))); } catch {}
      drafts.set(item.id, {
        code: typeof saved?.code === "string" ? saved.code : item.starter,
        input: typeof saved?.input === "string" ? saved.input : item.examples[0][0],
        passed: saved?.passed === true && typeof saved.code === "string"
      });
    }
    return drafts.get(item.id);
  }
  function save() {
    try { sessionStorage.setItem(storageKey(task.id), JSON.stringify(draftFor(task))); } catch {}
  }
  function source() { return editor ? editor.getValue() : el("plainCode").value; }
  function updateProgress() {
    const lab = tasks.filter(item => item.lab === task.lab);
    el("step").textContent = "ЛР" + task.lab + " · Шаг " + (lab.indexOf(task) + 1) + " из " + lab.length +
      " · Пройдено " + lab.filter(item => draftFor(item).passed).length;
    for (const option of picker.options) {
      const item = tasks.find(candidate => candidate.id === option.value);
      option.textContent = item.title + (draftFor(item).passed ? " ✓" : "");
    }
  }
  function next() {
    const remaining = tasks.filter(item => item.lab === task.lab && !draftFor(item).passed);
    return remaining.find(item => tasks.indexOf(item) > tasks.indexOf(task)) || remaining[0] ||
      tasks.find(item => item.lab > task.lab && !draftFor(item).passed) ||
      tasks.find(item => !draftFor(item).passed);
  }
  function showNext() {
    const passed = draftFor(task).passed;
    el("continuePanel").hidden = !passed;
    el("outcome").classList.toggle("passed", passed);
    if (!passed) {
      el("nextTask").hidden = el("finishLabs").hidden = true;
      return;
    }
    const after = next();
    el("nextTask").hidden = !after;
    el("finishLabs").hidden = Boolean(after);
    if (!after) {
      el("nextTitle").textContent = "Ты прошёл все задания ЛР1 и ЛР2 в этой вкладке.";
      return;
    }
    const lab = tasks.filter(item => item.lab === after.lab);
    const step = lab.indexOf(after) + 1;
    el("nextTitle").textContent = "ЛР" + after.lab + " · Шаг " + step + " из " + lab.length + " — " + after.title;
    el("nextTask").textContent = after.lab !== task.lab ? "Перейти к ЛР" + after.lab + " →"
      : (tasks.indexOf(after) < tasks.indexOf(task) ? "К пропущенному заданию →" : "Следующее задание →");
  }
  function showCheck(message, kind = "") {
    el("checkPanel").hidden = !message;
    el("checkResult").dataset.result = kind;
    el("checkResult").textContent = message;
  }
  function updateDraft() {
    if (changingTask) return;
    const draft = draftFor(task);
    const code = source();
    if (draft.code === code) return;
    draft.code = code;
    const wasPassed = draft.passed;
    draft.passed = false;
    save();
    if (wasPassed) updateProgress();
    showNext();
    el("boundary").hidden = true;
    if (!busy) showCheck("");
  }
  function openTask(item) {
    if (busy) return;
    changingTask = true;
    task = item;
    const draft = draftFor(task);
    for (const button of document.querySelectorAll("[data-lab]")) {
      button.setAttribute("aria-pressed", Number(button.dataset.lab) === task.lab);
    }
    picker.replaceChildren();
    for (const candidate of tasks.filter(candidate => candidate.lab === task.lab)) {
      picker.add(new Option(candidate.title, candidate.id));
    }
    picker.value = task.id;
    el("taskTitle").textContent = task.title;
    el("instruction").textContent = task.id === "lr1-int"
      ? "Нажми «Запустить код». В консоли появится 7. В Main.java замени 7 в строке int value = 7; на другое целое число, например 12. Нажми «Проверить решение». Если всё верно, под результатом появится кнопка «Следующее задание»."
      : task.instruction;
    const link = el("labSource");
    link.href = "../#java-work-lab" + String(task.lab).padStart(2, "0");
    link.textContent = "Открыть текст ЛР" + task.lab;
    el("hintText").hidden = true;
    el("hintText").textContent = "";
    hintCount = 0;
    el("hint").textContent = "Показать подсказку";
    el("hint").disabled = !task.hints.length;
    el("examples").open = false;
    el("exampleRows").replaceChildren();
    for (const [input, output] of task.examples) {
      const row = el("exampleRows").insertRow();
      row.insertCell().textContent = input || "Без ввода";
      row.insertCell().textContent = output;
    }
    el("inputPanel").hidden = !task.readsInput;
    el("stdin").value = draft.input;
    el("plainCode").value = draft.code;
    if (editor) editor.setValue(draft.code);
    el("stdout").textContent = "Здесь появится результат запуска.";
    el("stdout").dataset.result = "";
    showCheck(draft.passed ? "Эта версия решения прошла проверку." : "", draft.passed ? "passed" : "");
    el("boundary").hidden = true;
    showNext();
    updateProgress();
    changingTask = false;
    const url = new URL(location.href);
    url.searchParams.set("task", task.id);
    url.hash = "";
    history.replaceState(null, "", url);
  }
  function setBusy(value) {
    busy = value;
    for (const control of document.querySelectorAll("#run, #check, #exercisePicker, [data-lab], #nextTask, #format, #stdin")) {
      control.disabled = value;
    }
    el("plainCode").readOnly = value;
    editor?.updateOptions({readOnly: value});
  }
  async function run(check) {
    if (busy || !access.active()) return;
    const code = source();
    setBusy(true);
    let advance = false;
    try {
      if (!await access.ensureAccount() || !access.active()) return;
      if (!window.studentJava?.run) throw Error("Не удалось загрузить среду Java. Обнови страницу и попробуй снова.");
      if (check) {
        const draft = draftFor(task);
        draft.passed = false;
        save();
        showNext();
        updateProgress();
        el("boundary").hidden = true;
        await javaChecks.check(task.id, code, (program, input) => {
          if (!access.active()) throw Error("Сеанс завершён.");
          return window.studentJava.run(program, input);
        }, message => { if (access.active()) showCheck(message); });
        if (!access.active()) return;
        draft.passed = true;
        save();
        updateProgress();
        showCheck("✓ Верно! Задание пройдено.", "passed");
        showNext();
        advance = true;
      } else {
        el("stdout").dataset.result = "";
        el("stdout").textContent = "Подготовка Java и запуск…";
        const result = await window.studentJava.run(code, el("stdin").value);
        if (!access.active()) return;
        el("stdout").dataset.result = result.ok ? "" : "error";
        el("stdout").textContent = result.output || (result.ok ? "Программа завершилась без вывода." : "Не удалось выполнить программу.");
      }
    } catch (error) {
      if (!access.active()) return;
      const message = error.message || String(error);
      if (check) {
        showCheck(message, "error");
        if (task.id === "lr2-range" && message.startsWith("Ввод: 10\nОжидалось: IN\nПолучилось: OUT")) {
          el("boundaryHint").textContent = "";
          el("boundary").hidden = false;
        }
      } else {
        el("stdout").dataset.result = "error";
        el("stdout").textContent = message;
      }
    } finally {
      if (access.active()) setBusy(false);
    }
    if (advance && !document.hidden) {
      const target = el(next() ? "nextTask" : "finishLabs");
      target.focus({preventScroll:true});
      el("outcome").scrollIntoView({block:"nearest"});
    }
  }
  function expand(value) {
    el("editorPane").classList.toggle("expanded", value);
    el("expand").setAttribute("aria-pressed", value);
    el("expand").textContent = value ? "Свернуть" : "На весь экран";
    editor?.layout();
  }
  el("expand").onclick = () => expand(!el("editorPane").classList.contains("expanded"));
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && el("editorPane").classList.contains("expanded")) {
      expand(false);
      el("expand").focus();
    }
  });
  picker.onchange = () => openTask(tasks.find(item => item.id === picker.value));
  for (const button of document.querySelectorAll("[data-lab]")) {
    button.onclick = () => {
      const lab = Number(button.dataset.lab);
      if (task.lab === lab) return;
      const items = tasks.filter(item => item.lab === lab);
      openTask(items.find(item => !draftFor(item).passed) || items[0]);
    };
  }
  el("hint").onclick = () => {
    el("hintText").textContent = task.hints[hintCount++];
    el("hintText").hidden = false;
    el("hint").textContent = hintCount < task.hints.length ? "Следующая подсказка" : "Подсказки просмотрены";
    el("hint").disabled = hintCount >= task.hints.length;
  };
  el("boundary").addEventListener("click", event => {
    if (!event.target.matches("button")) return;
    el("boundaryHint").textContent = event.target.value === "yes"
      ? "Верно. Подставь 10 в своё условие. Какой результат дают 10 > 10 и 10 >= 10?"
      : "Квадратные скобки в [10; 20] включают оба конца. Значит, для 10 и для 20 программа должна вывести IN.";
  });
  el("run").onclick = () => run(false);
  el("check").onclick = () => run(true);
  el("nextTask").onclick = () => {
    const after = next();
    if (!busy && draftFor(task).passed && after) {
      openTask(after);
      el("taskTitle").focus({preventScroll:true});
      document.querySelector(".task").scrollIntoView({block:"start"});
    }
  };
  el("plainCode").oninput = updateDraft;
  el("plainCode").onkeydown = event => {
    if (event.key === "F5") { event.preventDefault(); run(false); }
  };
  el("stdin").oninput = () => { draftFor(task).input = el("stdin").value; save(); };
  const requested = new URLSearchParams(location.search).get("task");
  openTask(tasks.find(item => item.id === requested) || tasks[0]);
  setBusy(false);

  async function setupEditor() {
    if (typeof createJavaEditor !== "function") return;
    const instance = await createJavaEditor(el("code"));
    const active = document.activeElement === el("plainCode");
    instance.setValue(el("plainCode").value);
    editor = instance;
    editor.updateOptions({readOnly:busy, wordWrap:"on"});
    el("code").hidden = false;
    el("plainCode").hidden = true;
    editor.layout();
    if (active) editor.focus();
    const applyTheme = () => monaco.editor.setTheme(document.documentElement.dataset.theme === "dark" ? "vs-dark" : "vs");
    applyTheme();
    themeObserver = new MutationObserver(applyTheme);
    themeObserver.observe(document.documentElement, {attributes:true, attributeFilter:["data-theme"]});
    editor.onDidChangeModelContent(updateDraft);
    editor.addCommand(monaco.KeyCode.F5, () => run(false));
    monaco.languages.registerDocumentFormattingEditProvider("java", {
      async provideDocumentFormattingEdits(model, options, token) {
        const version = model.getVersionId();
        try {
          const {formatJava} = await import("./format.mjs");
          const text = await formatJava(model.getValue());
          if (!busy && !token.isCancellationRequested && model.getVersionId() === version) {
            return [{range:model.getFullModelRange(), text}];
          }
        } catch { showCheck("Не удалось отформатировать код. Проверь синтаксис и повтори.", "error"); }
        return [];
      }
    });
    el("format").hidden = false;
    el("format").onclick = () => editor.getAction("editor.action.formatDocument").run();
  }
  // The plain editor stays available when advanced editing assets cannot load.
  setupEditor().catch(() => {});
})();
