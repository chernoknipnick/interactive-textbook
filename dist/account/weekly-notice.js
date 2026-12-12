// This module is loaded only after the account has verified the student.
const card = document.getElementById("weekly-notice");
const home = document.getElementById("account-home");
const link = card.querySelector("a");
const status = document.getElementById("java-practice-status");
let client, timer, pending, channel, revision = 0, lastCheck = 0;
let dirty = true;

function invalidate() {
  revision++;
  clearTimeout(timer);
  pending?.abort();
  pending = null;
}

function hide() {
  card.hidden = true;
  link.removeAttribute("href");
}

function visible() {
  return client && !document.hidden && !home.hidden;
}

async function refresh() {
  if (!visible()) { dirty = true; return; }
  invalidate();
  const current = revision;
  const controller = new AbortController();
  pending = controller;
  dirty = false;
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const query = client.rpc("textbook_java_learning_student", {p_request: {action:"weekly_notice"}});
    const {data, error} = await (query.abortSignal ? query.abortSignal(controller.signal) : query);
    if (current !== revision) return;
    if (error || !data) throw Error();
    const {task, next_check_in_ms: delay} = data;
    status.hidden = true;
    if (task?.id) {
      const url = new URL("../java-lab/work/", location.href);
      url.searchParams.set("task","lr2-range");
      url.searchParams.set("repeat",task.id);
      url.hash = "learning-retention";
      link.href = url.href;
      card.hidden = false;
    } else hide();
    lastCheck = Date.now();
    if (Number.isFinite(delay) && delay > 0) timer = setTimeout(refresh, Math.min(2147483000, delay+100));
  } catch {
    if (current !== revision) return;
    hide();
    status.textContent = "Не удалось проверить повторные задания. Можно обновить кабинет.";
    status.hidden = false;
    timer = setTimeout(refresh, 60000);
  } finally {
    clearTimeout(timeout);
    if (current === revision) pending = null;
  }
}

function subscribe() {
  if (!client || channel || !window.BroadcastChannel) return;
  try {
    channel = new BroadcastChannel("lr2-weekly");
    channel.onmessage = event => {
      if (event.data === "completed" || event.data === "scheduled") refresh();
    };
  } catch { /* Visibility changes also refresh the notice. */ }
}

export function reset() {
  invalidate();
  client = null;
  channel?.close();
  channel = null;
  lastCheck = 0;
  dirty = true;
  status.hidden = true;
  hide();
}

export function connect(connection, background) {
  client = connection;
  subscribe();
  if (!background || dirty || (!pending && Date.now() - lastCheck > 30000)) refresh();
}

function resume() {
  if (visible() && !pending && (dirty || Date.now() - lastCheck > 30000)) refresh();
}
new MutationObserver(resume).observe(home, {attributes:true, attributeFilter:["hidden"]});
document.addEventListener("visibilitychange", resume);
