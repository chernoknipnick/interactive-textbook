import {attach} from "./java-routes.js";
import {attemptLabel} from "./learning-teacher.js";

const by = id => document.getElementById("journal-" + id);
const section = document.getElementById("java-journal");
const list = by("attempts");
let group = "", student = "", lab = "2";
const seek = by("seek");
const receivedDate = new Intl.DateTimeFormat("ru-RU", {dateStyle:"short", timeStyle:"medium", timeZone:"Europe/Moscow"});
let client, roster = [], titles = {}, titlesRequest, poll, rows = [], pending = false;
let filterVersion = 0, detailVersion = 0, activeId, attempt, checkpoints = [], pos = 0, index = 0, frame;
let renderedIndex = -1, renderedTime = -1;
let reviewFromRoute = false;
const routes = attach(section, selectWork, choose);
const css = document.createElement("link");
css.rel = "stylesheet";
css.href = new URL("learning-teacher.css", import.meta.url);
document.head.append(css);

function clock(ms) {
  const sec = Math.floor(ms / 1000);
  return Math.floor(sec / 60) + ":" + String(sec % 60).padStart(2, "0") + "." + Math.floor(ms % 1000 / 100);
}
function stop() {
  cancelAnimationFrame(frame);
  frame = undefined;
  by("play").textContent = "Воспроизвести";
}
function clearReview() {
  detailVersion++;
  stop();
  attempt = null; activeId = ""; checkpoints = []; reviewFromRoute = false;
  by("review").hidden = true;
  for (const id of ["task","received","code","console","clock","event"]) by(id).textContent = "";
}
function clearSelection() {
  filterVersion++;
  pending = false;
  rows = [];
  list.replaceChildren();
  by("more").hidden = true;
  clearReview();
}
function reset() {
  clearInterval(poll);
  client = null; roster = [];
  section.hidden = true;
  clearSelection();
  group = student = ""; lab = "2";
  by("refresh").disabled = true;
  by("status").textContent = "";
  routes.reset();
}
function selectWork(groupId, studentId, labId) {
  if (!client) return;
  if (studentId && !roster.some(g => g.id === groupId && g.members.some(m => m.id === studentId))) return;
  clearSelection();
  group = groupId;
  student = studentId;
  lab = labId;
  routes.view(group, student, lab);
  by("refresh").disabled = !student;
  if (student) loadWork();
  else by("status").textContent = "";
}
function setRoster(next) {
  if (!client) return;
  roster = next;
  routes.setRoster(next, client);
  if (!next.some(g => g.id === group && g.members.some(m => m.id === student))) selectWork("", "", "2");
  else routes.view(group, student, lab);
}
function denied(error) {
  return /JOURNAL_ACCESS_DENIED|ADMIN_REQUIRED|permission denied|JWT expired/i.test(error?.message || "") || error?.code === "42501";
}
function title(row) { return titles[row.exercise] || row.exercise; }
function received(row) {
  return attemptLabel(row.id) + " · Сдано " + receivedDate.format(new Date(row.received_at)) + " МСК";
}
function renderRows() {
  const fragment = document.createDocumentFragment();
  for (const row of rows) {
    const entry = document.createElement("li"), button = document.createElement("button");
    button.type = "button";
    button.dataset.id = row.id;
    button.setAttribute("aria-pressed", String(row.id === activeId));
    const name = document.createElement("b"), detail = document.createElement("small");
    name.textContent = title(row);
    detail.textContent = received(row);
    button.append(name,detail); entry.append(button); fragment.append(entry);
  }
  list.replaceChildren(fragment);
}
// The initial pages are already ordered by time of receipt. Refreshing page one
// prepends newer submissions and preserves any older pages opened by the teacher.
async function loadWork({more = false, quiet = false} = {}) {
  if (!client || !student || pending) return;
  if (!more) routes.refresh(client);
  const version = filterVersion, offset = more ? rows.length : 0;
  pending = true;
  by("refresh").disabled = by("more").disabled = true;
  if (!quiet) by("status").textContent = "Загружаем сданные работы…";
  try {
    const {data, error} = await client.rpc("textbook_java_submissions", {
      p_group:group, p_student:student, p_lab:Number(lab), p_offset:offset
    });
    if (version !== filterVersion) return;
    if (error) throw error;
    if (!Array.isArray(data)) throw Error();
    const overlap = data.some(row => rows.some(old => old.id === row.id));
    const keepOlder = !more && data.length === 25 && overlap;
    const merged = more ? [...rows,...data] : keepOlder ? [...data,...rows] : data;
    const next = new Map(merged.map(row => [row.id,row]));
    const changed = next.size !== rows.length || [...next.keys()].some((id,i) => id !== rows[i].id);
    rows = [...next.values()];
    if (activeId && !reviewFromRoute && !next.has(activeId)) clearReview();
    if (changed) renderRows();
    if (more || !keepOlder || rows.length <= 25) by("more").hidden = data.length < 25;
    by("status").textContent = rows.length ? "Сданных попыток в списке: " + rows.length : "По этой лабораторной пока нет сданных работ.";
  } catch (error) {
    if (version !== filterVersion) return;
    if (denied(error)) {
      routes.deny();
      clearSelection();
      by("refresh").disabled = false;
      by("status").textContent = "Доступ к работам закрыт. Обновите кабинет.";
      return;
    }
    by("status").textContent = "Не удалось загрузить список. Нажмите «Обновить работы».";
  } finally {
    if (version === filterVersion) {
      pending = false;
      by("refresh").disabled = by("more").disabled = false;
    }
  }
}

function apply(state, event) {
  if (event.kind === "edit" || event.kind === "paste") {
    const text = state.code;
    if (/[\uD800-\uDBFF]/.test(text)) {
      const chars = Array.from(text);
      state.code = chars.slice(0,event.at).join("") + event.text + chars.slice(event.at+event.drop).join("");
    } else {
      state.code = text.slice(0,event.at) + event.text + text.slice(event.at+event.drop);
    }
  } else if (event.kind === "run") {
    state.input = event.input || "";
    state.output = "Программа запущена.";
  } else if (event.kind === "result") {
    state.output = (event.ok ? "Завершено" : "Ошибка") + "\n" + (event.output || "(пустой вывод)");
  }
}
const stride = 128;
function describe(event) {
  if (!event) return "Начало работы";
  if (event.kind === "paste") return "Вставка · " + Array.from(event.text).length + " симв.";
  if (event.kind === "edit") {
    const labels = [];
    if (event.drop) labels.push("удалено " + event.drop);
    if (event.text) labels.push("введено " + Array.from(event.text).length);
    return "Правка · " + labels.join(", ") + " симв.";
  }
  return {copy:"Копирование в редакторе",run:"Запуск программы",result:event.checked ? (event.ok ? "Проверка пройдена" : "Ошибка при проверке") : "Результат запуска",hint:"Открыта подсказка"}[event.kind] || "Событие";
}
function draw(at, count) {
  const events = attempt.events, duration = Number(seek.max);
  pos = Math.max(0, Math.min(at, duration));
  if (count === undefined) {
    let lo = 0, hi = events.length;
    while (lo < hi) {
      const mid = Math.floor((lo+hi)/2);
      if (events[mid].ms <= pos) lo = mid + 1; else hi = mid;
    }
    count = lo;
  }
  index = count; seek.value = pos;
  if (renderedTime !== Math.floor(pos/100)) {
    renderedTime = Math.floor(pos/100);
    by("clock").textContent = clock(pos) + " / " + clock(duration);
    seek.setAttribute("aria-valuetext", by("clock").textContent);
  }
  const last = pos === duration && count === events.length;
  by("prev").disabled = !count && !pos;
  by("next").disabled = last;
  const current = events[count-1];
  const label = last ? "Работа сдана" : describe(current);
  if (by("event").textContent !== label) by("event").textContent = label;
  if (renderedIndex === count) return;
  renderedIndex = count;
  const block = Math.floor(count/stride), state = {...checkpoints[block]};
  for (let i=block*stride; i<count; i++) apply(state,events[i]);
  const code = by("code");
  if (current?.text && (current.kind === "edit" || current.kind === "paste")) {
    const chars = Array.from(state.code);
    const mark = document.createElement("mark");
    mark.textContent = current.text;
    code.replaceChildren(chars.slice(0,current.at).join(""), mark, chars.slice(current.at+Array.from(current.text).length).join(""));
  } else code.textContent = state.code;
  by("console").textContent = (state.input ? "Ввод: " + state.input + "\n" : "") + state.output;
}
async function choose(id, routeLabel = "") {
  const parent = filterVersion;
  clearReview();
  activeId = id; reviewFromRoute = Boolean(routeLabel); renderRows();
  const version = detailVersion;
  by("status").textContent = "Открываем историю решения…";
  try {
    const {data, error} = await client.rpc("textbook_java_submission",{p_group:group,p_student:student,p_attempt:id});
    if (parent !== filterVersion || version !== detailVersion) return;
    if (error) throw error;
    if (!data || data.id !== id || !Array.isArray(data.events)) throw Error();
    attempt = data;
    const state = {code:data.starter,input:"",output:"Запусков пока нет."};
    checkpoints = [{...state}];
    data.events.forEach((event,i) => {
      apply(state,event);
      if ((i+1)%stride === 0) checkpoints.push({...state});
    });
    by("task").textContent = title(data);
    by("received").textContent = received(data);
    seek.max = Math.max(1,data.submitted-data.started,data.events.at(-1)?.ms || 0);
    renderedIndex = renderedTime = -1;
    draw(Number(seek.max), data.events.length);
    by("review").hidden = false;
    if (routeLabel) {
      by("task").tabIndex = -1;
      by("task").focus();
    }
    by("status").textContent = "Сданных попыток в списке: " + rows.length;
  } catch (error) {
    if (parent !== filterVersion || version !== detailVersion) return;
    if (denied(error)) {
      routes.deny();
      clearSelection(); by("refresh").disabled = false;
      by("status").textContent = "Доступ к работам закрыт. Обновите кабинет.";
      return;
    }
    clearReview(); renderRows();
    by("status").textContent = "Не удалось открыть историю. Выберите попытку ещё раз.";
  }
}
by("refresh").onclick = () => loadWork();
by("more").onclick = () => loadWork({more:true});
list.onclick = e => {const button=e.target.closest("button[data-id]"); if (button) choose(button.dataset.id);};
seek.oninput = () => {stop(); if (attempt) draw(Number(seek.value));};
by("prev").onclick = () => {
  stop();
  const events=attempt.events;
  const previous = index && pos > events[index-1].ms ? index : Math.max(0,index-1);
  draw(previous ? events[previous-1].ms : 0,previous);
};
by("next").onclick = () => {
  stop(); const events=attempt.events;
  if (index < events.length) draw(events[index].ms,index+1); else draw(Number(seek.max),index);
};
by("play").onclick = () => {
  if (frame !== undefined) {stop();return;}
  if (pos >= Number(seek.max)) draw(0,0);
  by("play").textContent = "Пауза";
  let last = performance.now();
  function tick(now) {
    draw(pos+(now-last)*Number(by("speed").value));
    last=now;
    if (pos < Number(seek.max)) frame = requestAnimationFrame(tick); else stop();
  }
  frame = requestAnimationFrame(tick);
};
function onscreen() {
  if (document.hidden || !client || !student || !section.getClientRects().length) return false;
  const rect = section.getBoundingClientRect();
  return rect.bottom >= 0 && rect.top < innerHeight;
}
document.addEventListener("visibilitychange", () => {if (document.hidden) stop();});
window.addEventListener("hashchange", () => {if (location.hash === "#java-exam") stop();});
function open(connection) {
  if (client === connection) return;
  client=connection; section.hidden=false;
  by("status").textContent = "Загружаем группы…";
  if (!titlesRequest) {
    titlesRequest=fetch(new URL("java-task-titles.json",import.meta.url)).then(res=>{
      if (!res.ok) throw Error();
      return res.json();
    }).then(data=>{
      titles=data;
      if (rows.length) renderRows();
      if (attempt) by("task").textContent=title(attempt);
    }).catch(()=>{titlesRequest=null;});
  }
  poll=setInterval(()=>{
    if (onscreen()) loadWork({quiet:true});
  },30000);
  if (location.hash === "#java-journal") section.scrollIntoView();
}
function rosterError() {
  if (!client) return;
  routes.rosterError();
  clearSelection(); roster=[]; group=student="";
  by("refresh").disabled=true;
  by("status").textContent="Не удалось загрузить группы. Нажмите «Обновить кабинет».";
}

export {open, reset, setRoster, rosterError, stop};
