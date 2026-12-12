(() => {
  document.querySelectorAll(".term-legend[open]").forEach(node=>node.removeAttribute("open"));
  const materialPath = location.pathname;
  if (materialPath.includes("/lectures/") || materialPath.endsWith("/practice.html")) {
    document.body.classList.add("tb-legacy-material");
  }
  if (window.self !== window.top) {
    document.body.classList.add("embedded-reader");
    return;
  }
  if (document.querySelector(".tb-header")) return;
  const scriptUrl = new URL(document.currentScript.src);
  const base = new URL("./", scriptUrl);
  const header = document.createElement("header");
  header.className = "tb-header";
  const logo = document.createElement("a");
  logo.className = "tb-brand";
  logo.href = new URL("./#library", base).href;
  const icon = document.createElement("img");
  icon.src = new URL("favicon.svg", base).href;
  icon.alt = "";
  logo.append(icon, document.createTextNode("учебник"), Object.assign(document.createElement("span"), {textContent: "./"}));
  const topicToggle = document.createElement("button");
  topicToggle.className = "tb-topic-toggle";
  topicToggle.textContent = "Темы";
  topicToggle.type = "button";
  topicToggle.setAttribute("aria-expanded", "false");
  const menuToggle = document.createElement("button");
  menuToggle.className = "tb-mobile-toggle";
  menuToggle.type = "button";
  menuToggle.textContent = "Меню";
  menuToggle.setAttribute("aria-expanded", "false");
  menuToggle.setAttribute("aria-controls", "tb-global-nav");
  const nav = document.createElement("nav");
  nav.id = "tb-global-nav";
  nav.className = "tb-global-nav";
  nav.setAttribute("aria-label", "Основная навигация");
  for (const [number, title, path] of [
    ["01", "Дисциплины", "./#library"],
    ["02", "Практика", "./#all-practice"],
    ["03", "Личный кабинет", "account/"],
    ["04", "Нейросети", "neural-network/"]
  ]) {
    const link = document.createElement("a");
    link.href = new URL(path, base).href;
    const label = document.createElement("small");
    label.textContent = number;
    link.append(label, document.createTextNode(title));
    nav.append(link);
  }
  const feedback = document.createElement("button");
  feedback.type = "button";
  feedback.className = "tb-contact";
  feedback.textContent = "Помощь и идеи";
  const news=document.createElement("button");news.type="button";news.className="tb-contact tb-news";news.textContent="Что нового";
  const more=document.createElement("details");more.className="tb-more";
  const summary=document.createElement("summary");summary.textContent="Ещё";
  const moreItems=document.createElement("div");moreItems.append(news,feedback);
  const external=document.getElementById("external");if(external) moreItems.append(external);
  more.append(summary,moreItems);nav.append(more);
  moreItems.addEventListener("click",()=>more.open=false);
  function courseBrand(){
    const course=document.body.dataset.course || (location.pathname.includes("/it/")?"it":"");
    if(course)document.body.dataset.course=course;
    const courseInfo = {
      java: ["Java", "./#java"],
      sql: ["Базы данных и SQL", "./#home"],
      it: ["Информационные технологии", "it/"],
      neural: ["Нейросети", "neural-network/"]
    }[course];
    const name = courseInfo?.[0];
    const courseName=document.createElement("span");courseName.className="tb-course-name";courseName.textContent=name||"учебник";logo.title=name||"Все дисциплины";logo.replaceChildren(icon,courseName);
    if (course === "it" || course === "sql") {
      const shortName = document.createElement("abbr");
      shortName.className = "tb-course-abbr";
      shortName.title = name;
      shortName.textContent = course === "it" ? "ИТ" : "SQL";
      courseName.after(shortName);
    }
    if(name){logo.href=new URL(courseInfo[1],base).href;const small=document.createElement("small");small.textContent=" / учебник";logo.append(small);}else{logo.href=new URL("./#library",base).href;const span=document.createElement("span");span.textContent="./";logo.append(span);}
  }
  courseBrand();window.addEventListener("hashchange",courseBrand);
  const themeToggle=document.createElement("details");window.textbookTheme.bind(themeToggle);
  header.append(logo, topicToggle, nav, themeToggle, menuToggle);
  const oldHeader = document.querySelector("body > header");
  if (oldHeader) oldHeader.replaceWith(header);
  else document.body.prepend(header);
  const fog = document.createElement("div");
  fog.className = "tb-atmosphere";
  fog.setAttribute("aria-hidden", "true");
  document.body.prepend(fog);
  const scrim = document.createElement("div");
  scrim.className = "tb-scrim";
  document.body.append(scrim);
  document.body.classList.add("has-site-shell");
  const sidebar = document.querySelector("#course-sidebar, .layout > aside");
  if (sidebar) {
    sidebar.classList.add("tb-topics");
    if (!sidebar.id) sidebar.id = "tb-course-topics";
    document.body.classList.add("has-course-menu");
    topicToggle.setAttribute("aria-controls", sidebar.id);
  }
  function closeMenus(restoreFocus = false) {
    const opener = document.body.classList.contains("course-menu-open") ? topicToggle : menuToggle;
    if(restoreFocus) opener.focus();
    document.body.classList.remove("site-menu-open", "course-menu-open");
    topicToggle.setAttribute("aria-expanded", "false");
    menuToggle.setAttribute("aria-expanded", "false");
  }
  menuToggle.onclick = () => {
    const open = !document.body.classList.contains("site-menu-open");
    closeMenus();
    document.body.classList.toggle("site-menu-open", open);
    menuToggle.setAttribute("aria-expanded", String(open));
  };
  topicToggle.onclick = () => {
    const open = !document.body.classList.contains("course-menu-open");
    closeMenus();
    document.body.classList.toggle("course-menu-open", open);
    topicToggle.setAttribute("aria-expanded", String(open));
  };
  nav.querySelectorAll("a").forEach(link => link.addEventListener("click", () => closeMenus()));
  function markSection() {
    const links = nav.querySelectorAll("a");
    const active = location.pathname.includes("/neural-network/") ? 3 : location.pathname.includes("/account/") ? 2
      : location.hash.includes("practice") || location.hash.includes("java-work-") || location.pathname.includes("practice") || location.pathname.includes("/java/work-") ? 1 : 0;
    links.forEach((link, index) => {
      if (index === active) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    });
  }
  markSection();
  window.addEventListener("hashchange", markSection);
  sidebar?.addEventListener("click", event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey) return;
    const topic = event.target.closest("[data-topic-route]");
    if (!topic && !event.target.closest("a")) return;
    const mobile = document.body.classList.contains("course-menu-open");
    closeMenus(mobile && Boolean(topic || event.target.closest(".course-picker")));
  });
  scrim.onclick = () => closeMenus(true);
  window.addEventListener("hashchange", () => closeMenus());
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && (document.body.classList.contains("site-menu-open") || document.body.classList.contains("course-menu-open"))) closeMenus(true);
  });
  // Shared orientation for standalone material pages.
  const main = document.querySelector("main"), isIT = location.pathname.includes("/it/");
  if(main && !document.getElementById("app-breadcrumb")) {
    const crumb = document.createElement("nav");crumb.className="tb-breadcrumb tb-standalone-crumb";crumb.setAttribute("aria-label","Путь к материалу");
    const addLink=(text,url)=>{const a=document.createElement("a");a.textContent=text;a.href=new URL(url,base).href;crumb.append(a);};
    const sep=()=>crumb.append(document.createTextNode(" / "));
    addLink("Дисциплины","./#library");sep();
    const title=main.querySelector("h1")?.textContent.trim()||document.title;
    if(isIT){addLink("Информационные технологии","it/");
      if(!location.pathname.endsWith("/it/")&&!location.pathname.endsWith("/it/index.html")){
        sep();const current=document.createElement("span");current.textContent=title;crumb.append(current);
        try{localStorage.setItem("textbook-last-material",JSON.stringify({href:"it/"+location.pathname.split("/").pop(),title,course:"Информационные технологии"}));}catch{}
      }
      const tabs=document.createElement("nav");tabs.className="course-tabs";tabs.setAttribute("aria-label","Материалы дисциплины");
      for(const [label,path] of [["Лекции","it/#topic-01"],["Практика","it/#practice"]]) {
        const a=document.createElement("a");
        a.textContent=label;
        a.href=new URL(path,base).href;
        tabs.append(a);
      }
      function updateITSection(){
        const inPractice=location.pathname.includes("practice") || /^#practice(?:-|$)/.test(location.hash);
        [...tabs.children].forEach((a,i)=>{
          if ((i===1) === inPractice) a.setAttribute("aria-current","page");
          else a.removeAttribute("aria-current");
        });
      }
      updateITSection();
      window.addEventListener("hashchange",updateITSection);
      main.prepend(tabs);
    } else {
      if (document.body.dataset.course === "neural" && (location.pathname.endsWith("/reference.html") || location.pathname.includes("/neural-network/lab/"))) {
        addLink("Нейросети", "neural-network/");
        const isLab=location.pathname.includes("/neural-network/lab/");
        if(isLab)crumb.lastElementChild.classList.add("lab-back");
        try {
          const href = isLab ? "neural-network/lab/" : "neural-network/reference.html";
          localStorage.setItem("textbook-last-material",JSON.stringify({href,title,course:"Нейросети"}));
        } catch {}
        sep();
      }
      const current = document.createElement("span");
      current.textContent = location.pathname.includes("/account/") ? "Личный кабинет" : title;
      crumb.append(current);
    }
    main.prepend(crumb);
  }
  let updatesReady;
  function ensureUpdates() {
    if (!updatesReady) {
      updatesReady = new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = new URL("site-updates.js" + scriptUrl.search, base).href;
        script.onload = resolve;
        script.onerror = () => {
          script.remove();
          updatesReady = undefined;
          reject(new Error("Не удалось загрузить новости"));
        };
        document.head.append(script);
      });
    }
    return updatesReady;
  }
  function focusUpdatesOpener() {
    (menuToggle.getClientRects().length ? menuToggle : summary).focus();
  }
  async function openUpdates(feedback) {
    closeMenus();
    try {
      await ensureUpdates();
      window.textbookUpdates.open(feedback, focusUpdatesOpener);
    } catch {
      focusUpdatesOpener();
    }
  }
  news.onclick = () => openUpdates(false);
  feedback.onclick = () => openUpdates(true);
  ensureUpdates().catch(() => {});
})();
