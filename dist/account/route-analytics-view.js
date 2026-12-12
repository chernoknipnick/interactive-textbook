const stages = ["Граница", "Ответ о числе 10", "Подсказка", "Похожая задача", "Сдача ЛР2"];
const tones = {
  done: { symbol: "✓", name: "Пройдено" },
  issue: { symbol: "!", name: "Затруднение" },
  wait: { symbol: "…", name: "Ожидается" },
  skip: { symbol: "—", name: "Не применяется" }
};
const styles = `
  .ra-panel {
    --ra-done: #14604b; --ra-done-bg: #ddf3e8;
    --ra-issue: #8a4218; --ra-issue-bg: #ffecd7;
    --ra-wait: #445775; --ra-wait-bg: #e9eff7;
    --ra-skip: var(--tb-muted); --ra-skip-bg: var(--tb-recess);
    --ra-pass-bar: #187151; --ra-retry-bar: #ad6131;
    color: var(--tb-ink); min-width: 0; margin: 16px 0 24px;
    font-variant-numeric: tabular-nums; container-type: inline-size;
  }
  html[data-theme="dark"] .ra-panel {
    --ra-done: #abeacb; --ra-done-bg: #1c3b32;
    --ra-issue: #ffca9b; --ra-issue-bg: #443224;
    --ra-wait: #c3d7f0; --ra-wait-bg: #293448;
    --ra-pass-bar: #71cea1; --ra-retry-bar: #e7a974;
  }
  .ra-panel * { box-sizing: border-box; }
  .ra-panel figure { margin: 0; min-width: 0; }
  .ra-panel figure + figure { margin-top: 20px; }
  .ra-panel figcaption { margin: 0 0 10px; }
  .ra-panel figcaption strong { display: block; font-size: 19px; line-height: 1.35; }
  .ra-panel figcaption p, .ra-panel .ra-note { color: var(--tb-muted); font-size: 15px; line-height: 1.45; margin: 4px 0 0; }
  .ra-panel .ra-surface { border: 1px solid var(--tb-line); border-radius: 12px; padding: 16px; background: var(--tb-overlay); }
  .ra-panel .ra-replay {
    display: block; padding: 0; min-height: 44px; margin: 0;
    background: transparent; border: 0; color: var(--tb-accent-ink); text-align: left;
    font: inherit; text-decoration: underline; text-underline-offset: 3px; cursor: pointer;
  }
  .ra-panel .ra-replay:hover { text-decoration-thickness: 2px; }
  .ra-panel .ra-label { font-weight: 650; color: var(--tb-ink); }
  .ra-panel .ra-legend { display: flex; flex-wrap: wrap; gap: 5px 15px; margin: 0 0 12px; font-size: 14px; color: var(--tb-muted); }
  .ra-panel .ra-key { display: inline-flex; gap: 6px; align-items: center; }
  .ra-panel [data-tone="done"] { --ra-ink: var(--ra-done); --ra-bg: var(--ra-done-bg); }
  .ra-panel [data-tone="issue"] { --ra-ink: var(--ra-issue); --ra-bg: var(--ra-issue-bg); }
  .ra-panel [data-tone="wait"] { --ra-ink: var(--ra-wait); --ra-bg: var(--ra-wait-bg); }
  .ra-panel [data-tone="skip"] { --ra-ink: var(--ra-skip); --ra-bg: var(--ra-skip-bg); }
  .ra-panel .ra-symbol { display: inline-grid; place-items: center; flex: none; width: 20px; height: 20px;
    font-size: 15px; font-weight: 700; line-height: 1; background: var(--ra-bg); color: var(--ra-ink); border-radius: 4px; }
  .ra-panel .ra-matrix { border: 0; border-collapse: separate; border-spacing: 4px; width: 100%; table-layout: fixed;
    text-align: left; font-size: 14px; line-height: 1.35; overflow-wrap: anywhere; }
  .ra-panel .ra-matrix :is(td,th) { border: 0; padding: 7px; color: inherit; vertical-align: middle; text-align: left; }
  .ra-panel .ra-matrix thead th { font-weight: 500; color: var(--tb-muted); }
  .ra-panel .ra-matrix tbody td { border-radius: 6px; background: var(--ra-bg); color: var(--ra-ink); font-weight: 600; }
  .ra-panel .ra-value { display: flex; gap: 4px; align-items: baseline; }
  .ra-panel .ra-stage { display: none; }
  .ra-panel .ra-data { font-variant-numeric: tabular-nums; }
  .ra-panel .ra-chart-rows { list-style: none; margin: 12px 0 0; padding: 0; }
  .ra-panel .ra-chart-rows li { display: grid; grid-template-columns: minmax(110px, 1fr) minmax(0, 3fr);
    align-items: center; gap: 4px 14px; padding: 10px 0; line-height: 1.4; }
  .ra-panel .ra-chart-rows li + li { border-top: 1px solid var(--tb-line); }
  .ra-panel .ra-track { display: flex; overflow: hidden; width: 100%; height: 12px; margin-top: 5px;
    background: var(--tb-recess); border-radius: 4px; }
  .ra-panel .ra-bar { display: block; height: 100%; }
  .ra-panel .ra-pass-bar { background-color: var(--ra-pass-bar); }
  .ra-panel .ra-retry-bar { background-color: var(--ra-retry-bar);
    background-image: repeating-linear-gradient(130deg, transparent 0 4px, #0003 4px 6px); }
  .ra-panel .ra-bar-value { font-size: 15px; font-weight: 600; }
  .ra-panel .ra-sr { position: absolute; width: 1px; height: 1px; padding: 0; border: 0; overflow: hidden; clip-path: inset(50%); }
  @container (max-width: 720px) {
    .ra-panel .ra-matrix, .ra-panel .ra-matrix tbody { display: block; }
    .ra-panel .ra-matrix thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
    .ra-panel .ra-matrix tbody tr { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(150px, 100%), 1fr)); gap: 4px; }
    .ra-panel .ra-matrix tbody tr + tr { margin-top: 12px; border-top: 1px solid var(--tb-line); }
    .ra-panel .ra-matrix tbody th { grid-column: 1/-1; padding-inline: 0; }
    .ra-panel .ra-stage { display: block; margin-bottom: 4px; font-size: 13px; font-weight: 400; }
  }
  @container (max-width: 450px) {
    .ra-panel .ra-surface { padding: 12px; }
    .ra-panel .ra-chart-rows li { grid-template-columns: 1fr; }
  }
`;

function node(tag, className, value) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (value !== undefined) element.textContent = value;
  return element;
}

function symbol(tone) {
  const mark = node("span", "ra-symbol", tones[tone].symbol);
  mark.setAttribute("aria-hidden", "true");
  return mark;
}

function chart(title, note) {
  const figure = node("figure", "ra-surface");
  const caption = node("figcaption");
  caption.append(node("strong", "", title));
  if (note) caption.append(node("p", "", note));
  figure.append(caption);
  return figure;
}

function stepMatrix(rows, openReplay) {
  const figure = chart("Где возникло затруднение", "");
  const legend = node("div", "ra-legend");
  for (const [tone, {name}] of Object.entries(tones)) {
    const key = node("span", "ra-key");
    key.dataset.tone = tone;
    key.append(symbol(tone), document.createTextNode(name));
    legend.append(key);
  }
  const table = node("table", "ra-matrix");
  table.setAttribute("aria-label", "Этапы каждой попытки по ЛР2");
  table.setAttribute("role", "table");
  const header = table.createTHead().insertRow();
  for (const name of ["Попытка", ...stages]) {
    const th = node("th", "", name);
    th.scope = "col";
    header.append(th);
  }
  const body = table.createTBody();
  for (const row of rows) {
    const tr = body.insertRow();
    const label = node("th", "ra-label", row.label);
    label.scope = "row";
    if (row.submitted && openReplay) {
      const replay = node("button", "ra-replay", "Запись");
      replay.type = "button";
      replay.dataset.routeId = row.id;
      replay.setAttribute("aria-label", "Смотреть запись · " + row.label);
      replay.onclick = () => openReplay(row.id, row.label);
      label.append(replay);
    }
    tr.append(label);
    stages.forEach((stage, index) => {
      const data = row.steps[index];
      const tone = data && Object.hasOwn(tones, data.tone) ? data.tone : "skip";
      const td = tr.insertCell();
      td.dataset.tone = tone;
      const value = node("span", "ra-value");
      const description = data?.text || "Нет сведений";
      value.append(symbol(tone), node("span", "ra-sr", tones[tone].name + ". "), document.createTextNode(description));
      const mobileLabel = node("span", "ra-stage", stage);
      mobileLabel.setAttribute("aria-hidden", "true");
      td.append(mobileLabel, value);
    });
  }
  figure.append(legend, table);
  return figure;
}

function checkChart(rows) {
  const figure = chart("Проверки похожей задачи", "Сколько раз ученик проверял решение задачи о часах работы.");
  const list = node("ul", "ra-chart-rows");
  const maximum = rows.reduce((max, row) => Number.isInteger(row.checks) ? Math.max(max, row.checks) : max, 0);
  for (const row of rows) {
    const item = node("li");
    item.append(node("strong", "ra-label", row.label));
    const result = node("div", "ra-data");
    if (!Number.isInteger(row.checks) || row.checks < 0 || (row.passed && row.checks === 0)) {
      result.append(node("span", "ra-note", "Число проверок неизвестно"));
    } else {
      const passed = row.passed ? 1 : 0;
      const retry = row.checks - passed;
      const label = row.checks === 0 ? "0 · Пока без проверок" : "С ошибкой — " + retry + " · Успешно — " + passed;
      result.append(node("span", "ra-bar-value", label));
      const track = node("div", "ra-track");
      track.setAttribute("aria-hidden", "true");
      for (const [kind, count] of [["retry", retry], ["pass", passed]]) {
        if (count === 0) continue;
        const bar = node("span", "ra-bar ra-" + kind + "-bar");
        bar.style.width = (100 * count / maximum) + "%";
        track.append(bar);
      }
      result.append(track);
    }
    item.append(result);
    list.append(item);
  }
  figure.append(list);
  if (maximum > 0) figure.append(node("p", "ra-note", "Общая шкала проверок — от 0 до " + maximum + "."));
  return figure;
}

export function renderRouteAnalytics(container, rows, openReplay) {
  if (!document.getElementById("route-analytics-view-styles")) {
    const style = node("style", "", styles);
    style.id = "route-analytics-view-styles";
    document.head.append(style);
  }
  const previousFocus = container.contains(document.activeElement) ? document.activeElement.dataset.routeId : null;
  const panel = node("div", "ra-panel");
  if (rows.length === 0) {
    panel.append(node("p", "ra-note", "Диаграммы появятся, когда у ученика будет записан маршрут ЛР2."));
  } else {
    panel.append(stepMatrix(rows, openReplay), checkChart(rows));
  }
  container.replaceChildren(panel);
  if (previousFocus) {
    const buttons = panel.querySelectorAll("button[data-route-id]");
    Array.from(buttons).find(button => button.dataset.routeId === previousFocus)?.focus({preventScroll: true});
  }
}
