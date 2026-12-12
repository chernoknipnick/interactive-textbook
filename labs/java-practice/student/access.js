// The training editor has no journal. Supabase Auth verifies the account before
// loading its scripts and again before each Run or Check action.
(() => {
  "use strict";
  const el = id => document.getElementById(id);
  const settings = window.textbookConfig;
  const practice = el("practice");
  const gate = el("accessGate");
  const requested = () => {
    const task = new URLSearchParams(location.search).get("task");
    return /^lr[12]-[a-z]{1,24}$/.test(task) ? task : "lr1-int";
  };
  function updateLinks() {
    const task = requested();
    el("labLogin").href = "../account/?practice=" + task;
    el("readLab").href = "../#java-work-lab0" + task[2];
    el("readLab").textContent = "Читать условия ЛР" + task[2];
  }
  updateLinks();
  let auth, owner, closed = false, verification;
  function block(message) {
    practice.hidden = el("practiceIntro").hidden = true;
    gate.hidden = false;
    el("accessMessage").textContent = message;
    el("accessRetry").hidden = false;
    updateLinks();
  }
  el("accessRetry").onclick = () => location.reload();
  function leave() {
    if (closed) return false;
    closed = true;
    block("Войди в учебник, чтобы продолжить.");
    practice.replaceChildren();
    location.replace(el("labLogin").href);
    return false;
  }
  async function verify() {
    if (closed) return false;
    try {
      const {data, error} = await auth.getSession();
      if (error) throw error;
      const session = data?.session;
      if (!session || (owner && session.user.id !== owner)) return leave();
      const result = await auth.getUser(session.access_token);
      if (closed) return false;
      if (result.error) {
        if ([401,403].includes(result.error.status)) return leave();
        throw result.error;
      }
      const user = result.data?.user;
      if (!user?.id || user.id !== session.user.id || user.is_anonymous) return leave();
      if (!user.email_confirmed_at) {
        block("Подтверди почту по письму и войди в учебник.");
        return false;
      }
      owner = user.id;
      return true;
    } catch {
      block("Не удалось проверить вход. Проверь подключение и повтори попытку.");
      return false;
    }
  }
  function ensureAccount() {
    return verification ??= verify().finally(() => { verification = null; });
  }
  function load(name) {
    return new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "./" + name + ".js?v=46";
      script.onload = resolve;
      script.onerror = reject;
      document.head.append(script);
    });
  }
  async function start() {
    try {
      const client = window.supabase.createClient(settings.url, settings.publishableKey, {
        auth: {storageKey:"textbook-account-session", detectSessionInUrl:false}
      });
      auth = client.auth;
      auth.onAuthStateChange((event, session) => {
        if (event === "SIGNED_OUT" || (owner && session?.user?.id !== owner)) leave();
      });
      window.addEventListener("pagehide", event => {
        if (event.persisted) practice.hidden = true;
      });
      window.addEventListener("pageshow", event => {
        if (event.persisted) location.reload();
      });
      if (!await ensureAccount() || closed) return;
      await Promise.all(["config","editor","runner","checks"].map(load));
      if (closed) return;
      window.practiceAccess = Object.freeze({owner, ensureAccount, active: () => !closed});
      practice.append(el("practiceTemplate").content.cloneNode(true));
      await load("student");
      if (closed) return;
      gate.hidden = true;
      practice.hidden = el("practiceIntro").hidden = false;
    } catch {
      block("Не удалось загрузить практикум. Проверь интернет и попробуй снова.");
    }
  }
  start();
})();
