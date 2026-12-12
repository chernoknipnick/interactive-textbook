const sqlTopics = [
  {id: "01", title: "Базовые понятия", detail: "Таблицы, ключи, типы данных и первый запрос."},
  {id: "02", title: "Связи между таблицами", detail: "Внешние ключи, типы связей и ER-диаграммы."},
  {id: "03", title: "Нормализация", detail: "Как убрать дублирование и навести порядок в данных."},
  {id: "04", title: "SELECT и запросы", detail: "Отбор, соединения таблиц, группировка и агрегаты."},
  {id: "05", title: "Продвинутый SQL", detail: "Подзапросы, транзакции, индексы и права доступа."}
];
const titles = Object.fromEntries(sqlTopics.map(topic => [topic.id, topic.title]));
titles.setup = "Подготовка окружения";
const javaTopics = window.javaLessons || [];
const javaWorks = window.javaPractices || [];
const javaByKey = Object.fromEntries([
  ...javaTopics.map(topic => ["java-" + topic.id, topic]),
  ...javaWorks.map(work => ["java-work-" + work.id, {...work, work: true}])
]);
const frame = document.getElementById("frame");
const status = document.getElementById("reader-status");
const assetQuery = new URL(document.currentScript.src).search;
let lastSQL = "home";
let lastJava = "java";

function element(tag, text, className) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

function topicCard(href, label, title, description, footer) {
  const card = document.createElement("a");
  card.className = "topic-card";
  if (/^(ПР|ЛР)/.test(label)) card.classList.add("work-row");
  card.href = href;
  const top = element("span", label.replace(/(ПР|ЛР)(\d+)/,"$1 $2").replace(" / JAVA", ""), "card-number");
  top.append(element("b", "↗"));
  card.append(top, element("h3", title), element("p", description),
    element("span", footer, "card-bottom"));
  return card;
}

function sidebarLink(href, number, title, container) {
  const link = document.createElement("a");
  link.href = href;
  link.append(element("i", number.replace(/(ПР|ЛР)(\d+)/,"$1 $2")), document.createTextNode(title));
  container.append(link);
}

const javaDescriptions={
 languages:"Чем отличаются языки и где используется Java. Разберёшься, как выбрать инструмент под задачу.",
 intro:"Как исходный код превращается в работающую программу: компиляция, байт-код и JVM.",
 "first-program":"Создашь Hello World и разберёшь main, команды вывода и порядок выполнения программы.",
 types:"Как хранить числа, символы и логические значения. Типы переменных, вычисления и преобразования.",
 bitwise:"Как число представлено битами. На примерах разберёшь AND, OR, XOR и сдвиги.",
 conditions:"Как программа принимает решения: if, else и switch. Проверка условий и выбор ветки.",
 loops:"Как повторять команды с for и while. Условия завершения и типовые ошибки в циклах.",
 arrays:"Как хранить много значений: индексы, обход, сумма, максимум и ссылки на массив.",
 methods:"Как разделить программу на понятные действия: параметры, возвращаемое значение и вызовы методов.",
 references:"Чем объект отличается от ссылки на него. Присваивание, общие объекты, копирование и null.",
 classes:"Как описывать свои сущности: поля хранят состояние, методы задают поведение объектов.",
 constructors:"Как создать объект с правильным начальным состоянием. Конструкторы и передача параметров.",
 static:"Что принадлежит классу, а что отдельному объекту. Общее состояние и статические методы.",
 "oop-summary":"Соберёшь картину ООП: ответственность классов, доступ к данным и взаимодействие объектов."
};
const javaGroups=[
 {title:"Базовый уровень",hint:"Знакомство с языком, первая программа и типы данных.",ids:["languages","intro","first-program","types"]},
 {title:"Следующий шаг · Алгоритмы",hint:"Биты, условия, циклы, массивы и собственные методы.",ids:["bitwise","conditions","loops","arrays","methods"]},
 {title:"Сложнее · Объекты и ООП",hint:"Ссылки, классы, создание объектов и общее состояние.",ids:["references","classes","constructors","static","oop-summary"]}
];
const sqlGroups=[
 {title:"Базовый уровень",hint:"Таблицы, связи и организация данных.",ids:["01","02","03"]},
 {title:"Следующий шаг · Запросы",hint:"Получение данных, транзакции, индексы и права доступа.",ids:["04","05"]}
];
function groupedTargets(container,groups,sidebar=false){
 container.classList.add(sidebar?"sidebar-groups":"topic-groups");
 if(!sidebar)container.classList.remove("topic-grid","lesson-list");
 const targets={};
 groups.forEach((group,index)=>{
  const details=document.createElement("details");details.className=sidebar?"sidebar-group":"topic-group";details.open=index===0;
  const summary=element("summary","");summary.append(element("strong",group.title),element("span",group.ids.length+([2,3,4].includes(group.ids.length)?" темы":" тем"),"group-count"));
  const body=element("div","",sidebar?"sidebar-group-body":"lesson-list");
  if(!sidebar)details.append(summary,element("p",group.hint,"group-description"),body);else details.append(summary,body);
  container.append(details);group.ids.forEach(id=>targets[id]=body);
 });return targets;
}
const javaOverview=groupedTargets(document.getElementById("java-topic-cards"),javaGroups);
const javaSidebar=groupedTargets(document.getElementById("java-topic-links"),javaGroups,true);
const sqlOverview=groupedTargets(document.getElementById("sql-topic-cards"),sqlGroups);
// Keep the SQL section order; group its existing lecture links in place.
const sqlNav=document.getElementById("sql-nav"),sqlLinks=[...sqlNav.querySelectorAll("a")].filter(a=>/^#0[1-5]$/.test(a.hash));
const sqlGroupsNode=element("div","");sqlLinks[0].before(sqlGroupsNode);
const sqlSidebar=groupedTargets(sqlGroupsNode,sqlGroups,true);sqlLinks.forEach(link=>sqlSidebar[link.hash.slice(1)].append(link));
for (const topic of sqlTopics) {
  sqlOverview[topic.id].append(topicCard(
    "#" + topic.id, "ЛЕКЦИЯ " + topic.id, topic.title, topic.detail, "Открыть лекцию →"
  ));
}
for (const topic of javaTopics) {
  const href = "#java-" + topic.id;
  sidebarLink(href, topic.number, topic.title, javaSidebar[topic.id]);
  javaOverview[topic.id].append(topicCard(
    href, "ТЕМА " + topic.number, topic.title,
    javaDescriptions[topic.id] || "Основные понятия и примеры по теме.",
    "Открыть тему →"
  ));
}
// These links exist only after the standalone Java runtime has been installed.
const runnableLabs = document.querySelector("[data-lab-entry]") ? new Map([
  ["lab01", {label:"Начать ЛР1", task:"lr1-int", hint:"6 шагов · Начни с вывода целого числа. Тренировка после входа."}],
  ["lab02", {label:"Начать ЛР2", task:"lr2-range", hint:"5 шагов · Проверь границы диапазона. Тренировка после входа."}]
]) : new Map();
for (const work of javaWorks) {
  const href = "#java-work-" + work.id;
  sidebarLink(href, work.number, work.title, document.getElementById("java-work-links"));
  for (const id of ["java-work-cards", "all-java-work-cards"]) {
    const lab = runnableLabs.get(work.id);
    const card = topicCard(href, work.number + " / JAVA", work.title,
      lab ? lab.hint : "Задание, варианты и ссылки на теорию.", "Открыть задание");
    if (!lab) document.getElementById(id).append(card);
    else {
      const row = element("article", "", "topic-card work-row lab-row");
      row.append(...card.childNodes);
      const start = element("a", lab.label, "lab-start");
      start.href = "java-lab/?task=" + lab.task;
      const sheet = element("a", "Открыть задание", "lab-sheet");
      sheet.href = href;
      row.querySelector(".card-bottom").replaceChildren(start, sheet);
      document.getElementById(id).append(row);
    }
  }
}
const sidebarNav = document.getElementById("course-sidebar");
const copyStatus = element("p", "", "sidebar-copy-status");
copyStatus.setAttribute("role", "status");
sidebarNav.append(copyStatus);
const sidebarTopics = [...sidebarNav.querySelectorAll("nav a[href^='#']")].map(link => {
  const row = element("div", "", "sidebar-topic");
  const open = element("button", "", "sidebar-topic-open");
  const copy = element("button", "", "sidebar-copy");
  const route = link.hash;
  const url = new URL(route, location.href);
  url.search = "";
  const title = link.lastChild.textContent.trim();
  open.type = copy.type = "button";
  open.dataset.topicRoute = route;
  open.append(...link.childNodes);
  copy.setAttribute("aria-label", "Скопировать ссылку: " + title);
  copy.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path class="sidebar-link-icon" d="m10 14 4-4m-6 1 4-4a3.5 3.5 0 0 1 5 5l-2 2m1-1-4 4a3.5 3.5 0 0 1-5-5l2-2"/><path class="sidebar-check-icon" d="m5 12 4 4 10-9" stroke-linejoin="round"/></svg>';
  open.addEventListener("click", event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey) {
      window.open(url.href, "_blank", "noopener");
    } else {
      location.hash = route;
    }
  });
  open.addEventListener("auxclick", event => {
    if (event.button !== 1) return;
    event.preventDefault();
    window.open(url.href, "_blank", "noopener");
  });
  let feedbackTimer;
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(url.href);
      copy.dataset.copied = "";
      copyStatus.textContent = "Ссылка скопирована: " + title;
      clearTimeout(feedbackTimer);
      feedbackTimer = setTimeout(() => { delete copy.dataset.copied; }, 1500);
    } catch {
      window.prompt("Скопируй ссылку", url.href);
    }
  });
  row.append(open, copy);
  link.replaceWith(row);
  return open;
});
document.getElementById("java-count").textContent = javaTopics.length + " тем · " + javaWorks.length + " работ";
document.getElementById("java-meta").textContent = javaTopics.length + " ТЕМ / ОТ ОСНОВ К ООП";

const coursePicker = document.querySelector(".course-picker");
const courseSummary = coursePicker.querySelector("summary");
const courseLinks = [...coursePicker.querySelectorAll("a")];
coursePicker.addEventListener("keydown", event => {
  if (event.key !== "Escape" || !coursePicker.open) return;
  event.stopPropagation();
  coursePicker.open = false;
  courseSummary.focus();
});
coursePicker.addEventListener("focusout", event => {
  if (event.relatedTarget && !coursePicker.contains(event.relatedTarget)) coursePicker.open = false;
});
document.addEventListener("click", event => {
  if (!coursePicker.contains(event.target)) coursePicker.open = false;
});
coursePicker.addEventListener("click", event => {
  const link = event.target.closest("a");
  if (!link) return;
  coursePicker.open = false;
  courseSummary.focus();
});
document.getElementById("toggle-sidebar").onclick = event => {
  const mobile = matchMedia("(max-width: 900px)").matches;
  if (mobile) {
    const open = document.body.classList.toggle("course-menu-open");
    event.currentTarget.setAttribute("aria-expanded", String(open));
  } else {
    const hidden = document.body.classList.toggle("focus-view");
    event.currentTarget.setAttribute("aria-expanded", String(!hidden));
  }
};
frame.addEventListener("load", () => { status.hidden = true; });

function route() {
  let key = location.hash.slice(1).split("/")[0] || "library";
  if (key === "practice") {
    // Older links to the retired SQL activity now open the course overview.
    key = "home";
    history.replaceState(history.state, "", "#home");
  }
  const searchAnchor = key === "search";
  const courseAnchor = key === "courses";
  if (searchAnchor || key === "main") key = "library";
  if (courseAnchor) key = "library";
  if (!["library", "home", "java", "java-practice", "all-practice"].includes(key) && !titles[key] && !javaByKey[key]) {
    key = "library";
  }
  const java = key === "java" || key === "java-practice" || Boolean(javaByKey[key]);
  const library = key === "library";
  const hub = key === "all-practice";
  const reader = Boolean(titles[key] || javaByKey[key]);
  document.body.dataset.course = library || hub ? "" : java ? "java" : "sql";
  if (java) lastJava = key;
  else if (!library && !hub) lastSQL = key;
  document.body.classList.toggle("library-view", library);
  document.body.classList.toggle("practice-hub-view", hub);
  document.body.classList.toggle("reading", reader);
  document.body.classList.remove("course-menu-open");
  if (!reader) document.body.classList.remove("focus-view");
  document.getElementById("sql-nav").hidden = java;
  document.getElementById("java-nav").hidden = !java;
  coursePicker.open = false;
  for (const link of courseLinks) {
    const course = link.dataset.course;
    if (course === "java") link.href = "#" + lastJava;
    if (course === "sql") link.href = "#" + lastSQL;
    if (course === (java ? "java" : "sql")) {
      link.setAttribute("aria-current", "true");
      document.getElementById("current-course").textContent = link.textContent;
    } else link.removeAttribute("aria-current");
  }
  for (const [id, visible] of [
    ["library", library], ["home", key === "home"], ["java-home", key === "java"],
    ["java-practice-home", key === "java-practice"], ["all-practice", hub], ["reader", reader]
  ]) {
    document.getElementById(id).hidden = !visible;
  }
  sidebarTopics.forEach(button => {
    if (button.dataset.topicRoute === "#" + key) {
      button.setAttribute("aria-current", "page");
      const group = button.closest("details");
      if (group) group.open = true;
    } else {
      button.removeAttribute("aria-current");
    }
  });
  document.getElementById("toggle-sidebar").setAttribute(
    "aria-expanded", String(!matchMedia("(max-width: 900px)").matches && !document.body.classList.contains("focus-view"))
  );
  const breadcrumb = document.getElementById("app-breadcrumb");
  if(reader) document.querySelector(".reader-bar").insertBefore(breadcrumb,document.getElementById("reader-practice"));
  else document.getElementById("main").prepend(breadcrumb);
  if (reader) {
    const topic = javaByKey[key];
    const material = topic
      ? "java/" + (topic.work ? "work-" : "") + topic.id + ".html"
      : key === "setup" ? "lectures/setup.html"
      : "lectures/course.html";
    const url = material + assetQuery + (material === "lectures/course.html" ? "#" + key : "");
    if (frame.getAttribute("src") !== url) {
      const loaded = frame.contentDocument;
      const next = new URL(url, location.href);
      next.hash = "";
      status.hidden = loaded?.readyState === "complete" && loaded.URL.split("#", 1)[0] === next.href;
      frame.src = url;
    }
    frame.title = topic?.title || titles[key];
    document.getElementById("reader-heading").textContent=frame.title;
    document.getElementById("external").href = url;
    document.getElementById("reader-name").textContent = frame.title;
    const practiceLink=document.getElementById("reader-practice");
    practiceLink.hidden = !java;
    const backLink = document.getElementById("reader-back");
    backLink.textContent = topic?.work ? "К практическим работам" : "← Все темы";
    backLink.href = topic?.work ? "#java-practice" : java ? "#java" : "#home";
  }
  const pageHeadings=[...document.querySelectorAll('[data-page-heading]')];
  const visibleHeading=pageHeadings.find(h=>!h.closest('section[hidden]'));
  for(const heading of pageHeadings){const tag=heading===visibleHeading?'H1':'H2';if(heading.tagName!==tag){const replacement=document.createElement(tag);for(const attr of heading.attributes)replacement.setAttribute(attr.name,attr.value);replacement.append(...heading.childNodes);heading.replaceWith(replacement);}}
  document.title = (reader ? frame.title : library ? "Учебник" : hub ? "Практические работы" : java ? "Java" : "Базы данных и SQL") + " · От понимания к практике";
  const crumb = document.getElementById("app-breadcrumb");
  crumb.replaceChildren(); crumb.hidden = library;
  const homeLink = element("a", "Дисциплины"); homeLink.href = "#library"; crumb.append(homeLink);
  if (!library) {
    crumb.append(element("span", "/"));
    if (hub) crumb.append(element("span", "Практические работы"));
    else {
      const courseLink = element("a", java ? "Java" : "Базы данных и SQL");
      courseLink.href = java ? "#java" : "#home"; crumb.append(courseLink);
      if (reader || key === "java-practice") crumb.append(element("span", "/"), element("span", reader ? frame.title : "Практика"));
    }
  }
  if (reader) {
    const sequence = java ? (javaByKey[key]?.work ? javaWorks.map(w=>"java-work-"+w.id) : javaTopics.map(t=>"java-"+t.id)) : ["setup",...sqlTopics.map(t=>t.id)];
    const pos = sequence.indexOf(key);
    for (const [id,offset] of [["previous-material",-1],["next-material",1]]) {
      const link = document.getElementById(id), target = sequence[pos+offset];
      link.hidden = !target; if(target){link.href="#"+target;link.title=javaByKey[target]?.title||titles[target];}
    }
    document.getElementById("material-position").textContent = (pos+1)+" из "+sequence.length;
    try {localStorage.setItem("textbook-last-material",JSON.stringify({href:"#"+key,title:frame.title,course:java?"Java":"SQL"}));} catch {}
  }
  if(library) updateResume();
  window.scrollTo({top:0,behavior:'instant'});
  if(searchAnchor) requestAnimationFrame(()=>document.getElementById("material-search").focus());
  if (courseAnchor) requestAnimationFrame(() => document.getElementById("courses").scrollIntoView());
}
window.addEventListener("hashchange", route);

const materials = [
 ...sqlTopics.map(t=>({title:t.title,href:"#"+t.id,course:"Базы данных и SQL",kind:"Лекция"})),
 {title:"Подготовка окружения",href:"#setup",course:"Базы данных и SQL",kind:"Инструкция"},
 ...javaTopics.map(t=>({title:t.title,href:"#java-"+t.id,course:"Java",kind:"Лекция"})),
 ...javaWorks.map(t=>({title:t.title,href:"#java-work-"+t.id,course:"Java",kind:t.number})),
 {title:"Распознавание цифр",href:"neural-network/lab/",course:"Нейросети",kind:"Практика"},
 {title:"Словарь и вопросы",href:"neural-network/reference.html",course:"Нейросети",kind:"Справочник"},
 ...(window.itMaterials||[])
];
const search = document.getElementById("material-search");
function updateResume(){
 const link=document.getElementById("resume-material"); link.hidden=true;
 try {
  const last=JSON.parse(localStorage.getItem("textbook-last-material"));
  const match=materials.find(m=>m.href===last?.href);
  if(match){link.href=match.href;document.getElementById("resume-title").textContent=match.course+" · "+match.title;link.hidden=false;}
 }catch{}
}
window.textbookSearchFallback=materials;
route();
