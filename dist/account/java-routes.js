import {learningPanel, attemptLabel} from "./learning-teacher.js";
import {renderRouteAnalytics} from "./route-analytics-view.js";

const date = new Intl.DateTimeFormat("ru-RU", {dateStyle:"short", timeZone:"Europe/Moscow"});
const time = new Intl.DateTimeFormat("ru-RU", {dateStyle:"short", timeStyle:"short", timeZone:"Europe/Moscow"});
const decisions = {
  practice:"Решить похожую задачу",
  retry_original:"Вернуться к исходной задаче",
  continue:"Перейти к следующей задаче"
};
function node(tag, value) {
  const el = document.createElement(tag);
  if (value !== undefined) el.textContent = value;
  return el;
}
export function attach(section, selectWork, openReplay) {
  const targets = section.querySelector("#journal-navigation");
  targets.innerHTML = `
    <div id="journal-directory">
      <p id="journal-roster-status" class="muted" role="status">Загружаем группы…</p>
      <table class="journal-roster" id="journal-roster" aria-label="Учебные группы" hidden>
        <thead><tr><th scope="col">Группа</th><th scope="col">Учеников</th></tr></thead><tbody></tbody>
      </table>
      <section id="journal-group-learning" class="journal-learning" aria-label="Аналитика группы по ЛР2" hidden></section>
    </div>
    <div id="journal-profile" hidden>
      <button type="button" class="journal-back" id="journal-back">← К группе</button>
      <h3 id="journal-name" tabindex="-1"></h3>
      <div class="journal-labs" role="group" aria-label="Лабораторные работы">
        <button type="button" data-lab="1">ЛР1 · Типы и операции</button>
        <button type="button" data-lab="2">ЛР2 · Условия и циклы</button>
      </div>
      <section id="journal-student-learning" class="journal-learning" aria-label="Учебные результаты ученика" hidden></section>
      <section id="journal-routes" aria-labelledby="journal-routes-title" hidden>
        <h4 id="journal-routes-title">Маршрут по границам диапазона</h4>
        <p role="status" id="journal-route-status" class="muted"></p>
        <div id="journal-route-charts"></div>
        <div id="journal-route-cards"></div>
      </section>
      <h4 class="journal-works-title">Сданные задания</h4>
    </div>`;
  const by = id => targets.querySelector("#journal-" + id);
  const rosterTable = by("roster"), directory = by("directory"), profile = by("profile");
  const panel = by("routes"), cards = by("route-cards"), message = by("route-status");
  const work = section.querySelector("#journal-work"), refreshButton = section.querySelector("#journal-refresh");
  let groups = [], group, student, lab, opened = "", request = 0, pending = false, client;
  let hints, connection, chartSignature = "";
  const groupLearning = learningPanel(by("group-learning"), false, id=>{
    if (!groups.some(g => g.id === opened && g.members.some(p => p.id === id))) return;
    selectWork(opened,id,"2");
    by("name").focus();
  });
  const studentLearning = learningPanel(by("student-learning"), true);
  function selectLearning() {
    groupLearning?.select(connection, student ? "" : opened);
    studentLearning?.select(connection, student && lab === "2" ? group.id : "", student?.id);
  }

  function renderRoster() {
    const body = node("tbody");
    for (const entry of groups) {
      const row = body.insertRow(), groupCell = row.insertCell(), button = node("button");
      button.type = "button";
      button.className = "journal-group-button";
      button.dataset.group = entry.id;
      const expanded = opened === entry.id;
      const childId = "journal-members-" + entry.id;
      button.setAttribute("aria-expanded", String(expanded));
      button.setAttribute("aria-controls", childId);
      const icon = node("span", expanded ? "▾" : "▸");
      icon.setAttribute("aria-hidden", "true");
      button.append(icon, document.createTextNode(entry.name));
      groupCell.append(button);
      row.insertCell().textContent = entry.members.length;
      const childRow = body.insertRow();
      childRow.hidden = !expanded; childRow.id = childId;
      const cell = childRow.insertCell(); cell.colSpan = 2; cell.className = "journal-member-cell";
      if (!entry.members.length) { cell.textContent = "В группе пока нет учеников."; continue; }
      const table = node("table");
      table.className = "journal-members";
      table.setAttribute("aria-label", "Ученики группы " + entry.name);
      const headers = table.createTHead().insertRow();
      for (const label of ["Ученик", "В группе с"]) {
        const th = node("th", label); th.scope = "col"; headers.append(th);
      }
      const members = table.createTBody();
      for (const person of entry.members) {
        const member = members.insertRow(), link = node("button", person.name);
        link.type = "button"; link.dataset.student = person.id; link.dataset.parent = entry.id;
        const arrow = node("span", " →"); arrow.setAttribute("aria-hidden", "true"); link.append(arrow);
        member.insertCell().append(link);
        member.insertCell().textContent = person.joined ? date.format(new Date(person.joined)) : "—";
      }
      cell.append(table);
    }
    rosterTable.tBodies[0].replaceWith(body);
    rosterTable.hidden = !groups.length;
  }
  function invalidate() {
    request++; pending = false; client = null;
    cards.replaceChildren(); message.textContent = "";
    by("route-charts").replaceChildren(); chartSignature = "";
    by("routes-title").textContent = "Маршрут по границам диапазона";
  }
  function setRoster(next, currentConnection) {
    connection = currentConnection;
    if (JSON.stringify(groups) !== JSON.stringify(next)) {
      groupLearning.select(null, "");
      groups = next;
      if (!groups.some(g => g.id === opened)) opened = "";
      renderRoster();
    }
    by("roster-status").textContent = groups.length ? "Раскройте группу и выберите ученика." : "В кабинете пока нет групп.";
  }
  function view(g, s, l) {
    const nextGroup = groups.find(item => item.id === g);
    const nextStudent = nextGroup?.members.find(item => item.id === s);
    if (group?.id !== nextGroup?.id || student?.id !== nextStudent?.id || lab !== l) invalidate();
    group = nextGroup; student = nextStudent; lab = l;
    selectLearning();
    directory.hidden = Boolean(student);
    work.hidden = profile.hidden = refreshButton.hidden = !student;
    panel.hidden = !student || lab !== "2";
    if (!student) {
      by("name").textContent = "";
      by("back").textContent = "← К группе";
      return;
    }
    by("name").textContent = student.name;
    by("back").textContent = "← К группе «" + group.name + "»";
    for (const b of profile.querySelectorAll("button[data-lab]")) b.setAttribute("aria-pressed", String(b.dataset.lab === l));
  }
  function focusRoster(key, value) {
    const button = [...rosterTable.querySelectorAll("button")].find(b => b.dataset[key] === value && (key !== "student" || b.dataset.parent === opened));
    button?.focus();
  }
  rosterTable.onclick = e => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.group) {
      opened = opened === b.dataset.group ? "" : b.dataset.group;
      renderRoster(); selectLearning(); focusRoster("group", b.dataset.group);
    } else if (b.dataset.student) {
      selectWork(b.dataset.parent, b.dataset.student, "2");
      by("name").focus();
    }
  };
  by("back").onclick = () => {
    if (!student) return;
    const former = student.id;
    selectWork("", "", "2"); focusRoster("student", former);
  };
  profile.querySelector(".journal-labs").onclick = e => {
    const b = e.target.closest("button[data-lab]");
    if (b && student && group && b.dataset.lab !== lab) selectWork(group.id, student.id, b.dataset.lab);
  };

  function newCard(route) {
    const card = node("article"); card.className = "journal-route-card"; card.dataset.route = route.id;
    card.innerHTML = `
      <div class="journal-route-head"><h5>Попытка ученика</h5><small class="journal-date"></small></div>
      <dl><dt>Что вывела программа</dt><dd class="journal-cause"></dd>
        <dt>По условию число 10 входит в диапазон [10; 20]?</dt><dd class="journal-answer"></dd>
        <dt>Подсказка ученику</dt><dd><strong class="journal-hint-title"></strong><p class="journal-hint"></p></dd>
        <dt>Похожая задача о часах работы</dt><dd class="journal-outcome"></dd>
        <dt class="journal-difficulty-label" hidden>Последняя трудность в похожей задаче</dt><dd class="journal-difficulty" hidden></dd></dl>
      <p class="journal-verdict"></p>
      <button type="button" class="journal-replay" hidden>Смотреть запись</button>
      <p class="journal-unsent muted" hidden>Исходная работа ещё не сдана.</p>
      <details><summary>Решение преподавателя</summary>
        <form><label>Следующий шаг<select name="decision"></select></label>
          <label>Пояснение для ученика<textarea name="reason" maxlength="500" required rows="2"></textarea></label>
          <button type="submit">Сохранить решение</button><p class="journal-save-status" role="status"></p></form>
      </details>`;
    const form = card.querySelector("form");
    card.querySelector(".journal-replay").onclick = () => openReplay(route.id, card.querySelector("h5").textContent);
    for (const [value,name] of Object.entries(decisions)) form.elements.decision.add(new Option(name,value));
    form.onsubmit = async e => {
      e.preventDefault();
      const reason = form.elements.reason.value.trim();
      const note = form.querySelector(".journal-save-status");
      if (!reason) { note.textContent = "Добавьте пояснение для ученика."; form.elements.reason.focus(); return; }
      if (!client || !student || !group || !card.isConnected) return;
      const save = form.querySelector("button");
      save.disabled = true; note.textContent = "Сохраняем…";
      const version = request;
      try {
        const {data,error} = await client.rpc("textbook_java_route_decision", {
          p_group:group.id, p_student:student.id, p_route:route.id, p_decision:form.elements.decision.value, p_reason:reason
        });
        if (version !== request || !card.isConnected) return;
        if (error || data?.id !== route.id) throw Error();
        updateCard(card,data); note.textContent = "Решение сохранено.";
      } catch {
        if (version === request) note.textContent = "Не удалось сохранить решение. Попробуйте ещё раз.";
      } finally { save.disabled = false; }
    };
    return card;
  }
  function routeMetrics(route) {
    const lower = route.boundaries.includes(10);
    const answered = typeof route.prediction === "boolean";
    const passed = route.status === "passed";
    const hint = route.hint_branch === "code" ? "Сравнение в коде" : route.hint_branch === "interval" ? "Числовая прямая" : "";
    return {
      id:route.id, label:attemptLabel(route.id),
      submitted:route.submitted, checks:route.checks, passed,
      steps:[
        {tone:"issue",text:route.boundaries.join(" и ")+" → "+route.actual},
        {tone:!lower ? "skip" : !answered ? "wait" : route.prediction ? "done" : "issue",
          text:!lower ? "Только верхняя граница" : !answered ? "Пока без ответа" : route.prediction ? "Входит" : "Не входит"},
        {tone:lower && !answered ? "wait" : "done", text:hint || (lower ? "После ответа" : "Верхняя граница")},
        {tone:passed ? "done" : route.checks ? "issue" : "wait",text:passed ? "Решена" : route.checks ? "Нужно исправить" : "Пока без проверки"},
        {tone:route.submitted ? "done" : "wait",text:route.submitted ? "Сдана" : "Пока не сдана"}
      ]
    };
  }
  function updateCard(card, record) {
    if (card.dataset.updated && record.updated_at && Date.parse(card.dataset.updated) > Date.parse(record.updated_at)) return;
    card.dataset.updated = record.updated_at || "";
    if (typeof record.submitted === "boolean") {
      card.querySelector(".journal-replay").hidden = !record.submitted;
      card.querySelector(".journal-unsent").hidden = record.submitted;
    }
    card.querySelector(".journal-date").textContent = record.updated_at ? "Обновлено " + time.format(new Date(record.updated_at)) + " МСК" : "";
    const inputs = record.boundaries.join(" и ");
    card.querySelector(".journal-cause").textContent = "При x = " + inputs + " получено " + record.actual + ". Ожидалось " + record.expected + ".";
    const asked = record.boundaries.includes(10);
    const answered = typeof record.prediction === "boolean";
    card.querySelector(".journal-answer").textContent = !asked ? "В этой попытке проверялась верхняя граница." :
      !answered ? "Ответ пока не записан." : record.prediction ? "Да, входит." : "Нет, не входит.";
    const hint = answered && asked ? hints?.[record.hint_branch] : null;
    card.querySelector(".journal-hint-title").textContent = hint?.title || "";
    card.querySelector(".journal-hint").textContent = hint?.text || (!asked ? "Проверь, учитывает ли сравнение равенство на верхней границе." :
      answered ? "Текст подсказки пока недоступен." : "Подсказка появится после ответа.");
    const outcome = {
      offered:"Похожая задача предложена. Результата пока нет.",
      retry:"Последняя проверка похожей задачи пока не пройдена.",
      passed:"Похожая задача решена."
    };
    const result = asked && !answered && record.status === "offered" ? "Ожидает ответа на вопрос." : outcome[record.status];
    card.querySelector(".journal-outcome").textContent = result + (record.checks ? " Всего проверок — " + record.checks + "." : "");
    const last = record.last_difficulty;
    const detail = card.querySelector(".journal-difficulty");
    let text = "";
    if (last?.outcome === "compile_error") text = "Java не удалось скомпилировать условие.";
    if (last?.outcome === "wrong_output") {
      const knownHour = Number.isInteger(last.hour) && last.hour >= 0 && last.hour <= 23;
      const hour = knownHour ? "В " + String(last.hour).padStart(2, "0") + ":00 " : "";
      const expected = ["OPEN","CLOSED"].includes(last.expected);
      const actual = ["OPEN","CLOSED"].includes(last.actual);
      text = expected && actual ? hour + "ожидалось " + last.expected + ", получено " + last.actual + "."
        : expected ? hour + "ожидалось " + last.expected + ". Вывод программы отличался."
        : "Вывод программы отличался от ожидаемого.";
    }
    detail.textContent = text;
    detail.hidden = card.querySelector(".journal-difficulty-label").hidden = !text;
    card.querySelector(".journal-verdict").textContent = record.reason ? "Преподаватель выбрал «" + decisions[record.decision] + "». " + record.reason : "";
    const form = card.querySelector("form");
    if (!card.querySelector("details").open) {
      form.elements.decision.value = record.decision || "practice";
      form.elements.reason.value = record.reason || "";
    }
  }
  async function refresh(connection) {
    if (panel.hidden || pending || !student || !group) return;
    studentLearning?.load();
    const version = request;
    pending = true; client = connection;
    if (!cards.childElementCount) message.textContent = "Загружаем рекомендации…";
    try {
      const {data,error} = await client.rpc("textbook_java_routes", {p_group:group.id, p_student:student.id});
      if (version !== request) return;
      if (error) throw error;
      if (!Array.isArray(data)) throw Error();
      if (!hints && data.some(row => row.hint_branch)) {
        try { ({RANGE_HINTS:hints} = await import("../java-lab/work/range-hints.mjs")); }
        catch { /* The other observations remain available during a local asset failure. */ }
        if (version !== request) return;
      }
      by("routes-title").textContent = data.length > 1 ? "Сравнение попыток по границам диапазона" : "Маршрут по границам диапазона";
      const ordered = data;
      const chartRows = ordered.map(routeMetrics);
      const signature=JSON.stringify(chartRows);
      if (signature!==chartSignature) {
        renderRouteAnalytics(by("route-charts"),chartRows,openReplay);
        chartSignature=signature;
      }
      const old = new Map([...cards.children].map(c => [c.dataset.route,c]));
      for (const [index,route] of ordered.entries()) {
        let card = old.get(route.id);
        if (!card) card = newCard(route);
        if (cards.children[index] !== card) cards.insertBefore(card,cards.children[index] || null);
        card.querySelector("h5").textContent = chartRows[index].label;
        old.delete(route.id); updateCard(card, route);
      }
      for (const removed of old.values()) removed.remove();
      message.textContent = data.length ? "" : "Пока нет рекомендаций по границам диапазона.";
    } catch (error) {
      if (version !== request) return;
      if (error.code === "42501" || /denied|недоступна/i.test(error.message || "")) { deny(); return; }
      message.textContent = "Не удалось обновить маршрут. Нажмите «Обновить работы».";
    } finally { if (version === request) pending = false; }
  }
  function reset() {
    invalidate(); groups = []; opened = ""; group = student = lab = connection = null;
    renderRoster(); view("", "", "2");
    by("roster-status").textContent = "Загружаем группы…";
  }
  function rosterError() { reset(); by("roster-status").textContent = "Не удалось загрузить группы. Нажмите «Обновить кабинет»."; }
  function deny() {
    invalidate(); groupLearning?.select(null, ""); studentLearning?.select(null, "");
    message.textContent = "Доступ к маршруту закрыт.";
  }
  return {setRoster, view, refresh, reset, rosterError, deny};
}
