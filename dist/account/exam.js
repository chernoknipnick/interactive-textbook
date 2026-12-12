// An authenticated view of the same account. No login, identity or URL parameters
// are accepted from the route. The exam server decides admission independently.
(() => {
  "use strict";
  const el = id => document.getElementById(id);
  const home = el("account-home"), page = el("exam-page");
  const heading = el("account-title");
  const enter = el("exam-enter"), check = el("exam-check");
  const originalTitle = document.title;
  const {javaExam, javaPilot, javaPilotApi, url, publishableKey} = window.textbookConfig;
  const setting = javaPilot === true ? {api: javaPilotApi} : (javaExam || {});
  const pages = Boolean(setting.api);
  const date = new Intl.DateTimeFormat("ru-RU", {
    timeZone:"Europe/Moscow", day:"numeric", month:"long", year:"numeric", hour:"2-digit", minute:"2-digit"
  });
  let endpoint = "", destination, identity, readSession, operation, authorized = false;
  try {
    if (pages && !setting.origin && new URL(url).protocol === "https:" &&
        setting.api === new URL("/functions/v1/java-exam", url).href && location.protocol === "https:") {
      endpoint = setting.api;
      destination = new URL("../java-exam/", location.href);
    } else if (!pages) {
      const target = new URL(setting.origin);
      if (target.protocol === "https:" && target.origin !== location.origin &&
          [target.origin, target.origin + "/"].includes(setting.origin)) {
        endpoint = target.origin;
        destination = new URL("/#sso", endpoint);
      }
    }
  } catch { /* The public build has no scheduled exam endpoint by default. */ }

  const configuredEndpoint = endpoint;

  function cancel() {
    operation?.abort();
    operation = null;
    enter.disabled = check.disabled = false;
  }

  function note(text) {
    el("exam-message").textContent = text;
    el("exam-message").hidden = !text;
  }

  function update(title, admission, guidance, data = {}) {
    el("exam-state").textContent = title;
    el("exam-admission").textContent = admission;
    el("exam-guidance").textContent = guidance;
    const dates = [];
    for (const [key,label] of [["startsAt","С"], ["endsAt","До"]]) {
      const ms = Date.parse(data[key]);
      if (Number.isFinite(ms)) dates.push(label + " " + date.format(ms));
    }
    el("exam-schedule").textContent = dates.length ? dates.join("\n") + " МСК" : "Дата пока не указана";
    for (const key of ["group","login"]) {
      const value = typeof data[key] === "string" ? data[key] : "";
      const field = el("exam-"+key);
      field.textContent = value;
      field.parentElement.hidden = !value;
    }
    authorized = false;
    enter.hidden = true;
    el("exam-receipt").hidden = !(pages && data.completed === true && data.admitted === true && data.admin === false);
    el("exam-admin").hidden = !(pages && data.admin === true);
    el("exam-repeat").hidden = Boolean(data.admin || data.inProgress || data.opened || data.closed || (endpoint && !data.login));
    check.hidden = !endpoint;
    note("");
  }

  function showAssignment(info) {
    if (pages && info.admin === true) {
      update("Управление экзаменом", "Преподаватель", "Открой пульт, чтобы проверить состав группы и управлять экзаменом.",info);
    } else if (info.closed) {
      update("Экзамен завершён", info.completed ? "Работа принята" : "Приём работ закрыт",
        info.completed ? "Можно посмотреть подтверждение сдачи. Оценку уточни у преподавателя." : "Уточни результат у преподавателя.", info);
    } else if (info.admitted !== true) {
      update("Ожидаем подтверждения", "Пока нет допуска",
        info.login ? "Покажи преподавателю логин на экзамене и проверь допуск ещё раз." :
                     "Уточни у преподавателя, есть ли ты в списке группы.", info);
    } else {
      update(info.inProgress ? "Работа уже начата" : info.opened ? "Экзамен открыт" : "Ждём старта группы",
             "Подтверждён", info.inProgress ? "Время продолжает идти. Открой свою работу." :
             "Можно открыть страницу экзамена. Таймер начнётся только после получения билета.", info);
      authorized = true;
      enter.textContent = (info.inProgress ? "Продолжить работу" : "Открыть экзамен") + (pages ? " →" : " ↗");
      enter.hidden = false;
    }
  }

  async function request(path, signal) {
    const session = await readSession();
    if (signal.aborted || session?.user?.id !== identity || !session.access_token) throw Error();
    const response = await fetch(endpoint+path, {
      method: path === "/sso" ? "POST" : "GET",
      headers: { Authorization:"Bearer "+session.access_token, "Content-Type":"application/json",
        ...(pages ? {apikey:publishableKey} : {}) },
      body: path === "/sso" ? "{}" : undefined,
      cache:"no-store", credentials:"omit", redirect:"error", referrerPolicy:"no-referrer", signal
    });
    if (response.status === 403 || response.status === 409) {
      const data = await response.json().catch(() => ({}));
      return {...data, admitted:false, closed:response.status === 409};
    }
    if (!response.ok) throw Error();
    return response.json();
  }

  async function eligibility() {
    cancel();
    if (!endpoint) {
      update("Экзамен пока не назначен", "Ожидается назначение",
        "Когда преподаватель назначит экзамен, здесь появятся дата и информация о допуске.");
      return;
    }
    update("Проверяем допуск…", "Идёт проверка", "");
    check.disabled = true;
    const current = operation = new AbortController();
    const timeout = setTimeout(() => current.abort(), 12000);
    try {
      const data = await request("/eligibility", current.signal);
      if (operation !== current) return;
      if (typeof data?.admitted !== "boolean" ||
          (data.admin !== true && typeof data.closed !== "boolean")) throw Error();
      showAssignment(data);
    } catch {
      if (operation === current) update("Не удалось проверить допуск", "Нет данных", "Проверь подключение и повтори запрос.");
    } finally {
      clearTimeout(timeout);
      if (operation === current) cancel();
    }
  }

  function openExam() {
    if (!authorized || !endpoint || operation || page.hidden || !identity) return;
    if (pages) {
      location.assign(destination.href);
      return;
    }
    const popup = window.open(destination.href, "_blank");
    if (!popup) {
      note("Разреши открытие новой вкладки для учебника и попробуй снова.");
      return;
    }
    const current = operation = new AbortController();
    const signal = current.signal;
    let sent = false;
    enter.disabled = check.disabled = true;
    note("Подключаем экзамен в новой вкладке…");
    const timeout = setTimeout(() => {
      note("Не удалось установить связь с экзаменом. Попробуй снова.");
      cancel();
    }, 20000);
    signal.addEventListener("abort", () => {
      clearTimeout(timeout);
      if (!sent && !popup.closed) popup.close();
    }, {once:true});
    const ready = async event => {
      if (event.source !== popup || event.origin !== destination.origin || event.data?.type !== "exam:ready") return;
      window.removeEventListener("message", ready);
      try {
        const data = await request("/sso", signal);
        if (signal.aborted || popup.closed) throw Error();
        if (data.admitted === false) {
          showAssignment(data);
          return;
        }
        if (typeof data.token !== "string" || !data.token) throw Error();
        popup.postMessage({type:"exam:session", token:data.token}, destination.origin);
        sent = true;
        note("Экзамен открыт в новой вкладке.");
      } catch {
        if (!signal.aborted) note("Не удалось открыть экзамен. Проверь допуск ещё раз.");
      } finally {
        if (operation === current) cancel();
      }
    };
    window.addEventListener("message", ready, {signal});
  }

  function route() {
    const active = Boolean(identity) && location.hash === "#java-exam";
    if (active === !page.hidden) return;
    cancel();
    authorized = false;
    home.hidden = el("intro").hidden = active;
    heading.textContent = active ? "Экзамен по Java" : "Личный кабинет";
    el("exam-back").hidden = !active;
    page.hidden = !active;
    document.title = active ? "Экзамен по Java · Учебник" : originalTitle;
    if (active) {
      window.scrollTo(0,0);
      heading.focus({preventScroll:true});
      eligibility();
    } else if (identity) {
      el("exam-link").focus();
    }
  }

  enter.addEventListener("click", openExam);
  check.addEventListener("click", eligibility);
  window.addEventListener("hashchange", route);
  window.addEventListener("pagehide", cancel);
  window.addEventListener("pageshow", e => {
    if (e.persisted && !page.hidden && identity) eligibility();
  });
  window.textbookExam = {
    connect(id, name, getSession, allowed = false) {
      // Visitors outside the rehearsal keep the ordinary "not scheduled" page.
      const next = allowed ? configuredEndpoint : "";
      const changed = next !== endpoint && !page.hidden;
      endpoint = next;
      identity = id;
      readSession = getSession;
      el("exam-name").textContent = name;
      route();
      if (changed && !page.hidden) eligibility();
    },
    reset() {
      identity = readSession = null;
      cancel();
      route();
      el("exam-name").textContent = "";
      update("", "", "");
    }
  };
})();
