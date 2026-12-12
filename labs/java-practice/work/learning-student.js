// Supplemental questions become available after an attempt is started.
(() => {
  "use strict";
  const student = document.getElementById("student");
  const submitRow = student?.querySelector(".submit-row");
  if (!submitRow) return;

  const labels = {
    transfer: {inside:"Да, открыта", outside:"Нет, закрыта", unsure:"Пока не уверен"},
    recheck: {inside:"Да, подходит", outside:"Нет, не подходит", unsure:"Пока не уверен"},
    stretch: {"minus1-and-5":"−1 и 5", "zero-and-5":"0 и 5", "minus1-and-4":"−1 и 4"},
    clarity: {clear:"Понятно", unsure:"Остались вопросы", lost:"Сложно разобраться"},
    ease: {easy:"Удобно", hard:"Неудобно", unknown:"Пока не могу оценить"}
  };
  function choices(key, question) {
    const items = Object.entries(labels[key]).map(([value,label]) =>
      '<label><input type="radio" name="' + key + '" value="' + value + '" required> ' + label + '</label>').join("");
    return '<fieldset><legend>' + question + '</legend><div class="learning-choices">' + items + '</div></fieldset>';
  }
  const card = document.createElement("details");
  card.id = "learning-extra";
  card.className = "card";
  card.hidden = true;
  card.innerHTML = `
    <summary>Проверить себя на другой задаче</summary>
    <p>По желанию. Можно пройти до или после сдачи ЛР2. Ответы и отзыв отправляются преподавателю. После первого ответа про библиотеку через неделю откроется новая задача. Сдача ЛР2 доступна отдельно.</p>
    <div class="learning-content" hidden>
      <form data-action="assess">
        ${choices("transfer", "В 17:00 библиотека открыта, если она работает с 08:00 включительно до 17:00 не включая?")}
        <button type="submit">Проверить ответ</button>
      </form>
      <section id="learning-analysis" hidden>
        <p data-result="transfer" tabindex="-1"></p>
        <details id="learning-steps">
          <summary>Разобрать по часам</summary>
          <ol><li><b>16:00.</b> Время раньше 17:00 и позже открытия. Библиотека открыта.</li>
            <li><b>17:00.</b> Это правая граница. По условию она исключена, значит, библиотека уже закрыта.</li>
            <li><b>18:00.</b> Это позже времени закрытия. Библиотека закрыта.</li></ol>
          <p>Для целого часа подходит условие <code>hour &gt;= 8 &amp;&amp; hour &lt; 17</code>.</p>
        </details>
        <details id="learning-recheck">
          <summary>Ещё один пример с границей</summary>
          <form data-action="recheck">
            ${choices("recheck", "Пропуск действует для номеров 3 ≤ n &lt; 7. Подходит ли n = 3?")}
            <button type="submit">Проверить новый пример</button>
          </form>
          <p data-result="recheck" tabindex="-1" hidden></p>
        </details>
        <details id="learning-stretch">
          <summary>Задача сложнее · два диапазона</summary>
          <form data-action="stretch">
            ${choices("stretch", "Какие два числа оба удовлетворяют условию <code>x &lt; 0 || x &gt;= 5</code>?")}
            <button type="submit">Проверить пару чисел</button>
          </form>
          <p data-result="stretch" tabindex="-1" hidden></p>
        </details>
      </section>
      <details id="learning-survey">
        <summary>Оценить задание и практикум</summary>
        <form data-action="feedback">
          ${choices("clarity", "Насколько понятно задание ЛР2?")}
          ${choices("ease", "Насколько удобно решать его здесь?")}
          <label class="learning-select" id="learning-barrier" hidden>Что было неудобно? По желанию
            <select name="barrier"><option value="">Пропустить</option><option value="navigation">Найти, куда нажать</option><option value="editor">Вводить или запускать код</option><option value="mobile">Работать с телефона</option><option value="other">Другое</option></select>
          </label>
          <label class="learning-select">Какой темп тебе сейчас подойдёт? По желанию
            <select name="pace"><option value="">Пропустить</option><option value="support">Хочу разобрать по шагам</option><option value="fits">Текущий темп подходит</option><option value="challenge">Готов к задаче сложнее</option></select>
          </label>
          <button type="submit">Сохранить отзыв</button>
        </form>
        <p data-result="feedback" tabindex="-1" aria-live="polite"></p>
        <p id="learning-pace-note"></p>
        <button type="button" id="learning-pace-go" hidden></button>
      </details>
    </div>
    <p class="learning-status" role="status"></p>
    <button type="button" class="learning-retry" hidden>Обновить ответы</button>`;
  const style = document.createElement("style");
  style.textContent = `
    #learning-extra { margin: 14px 0; min-width: 0; }
    #learning-extra [hidden] { display: none !important; }
    #learning-extra summary { cursor: pointer; min-height: 44px; padding: 10px 0; font-weight: 650; color: var(--teal); }
    #learning-extra summary:focus-visible, #learning-extra :is(button,input):focus-visible { outline: 3px solid var(--teal); outline-offset: 3px; }
    #learning-extra fieldset { margin: 10px 0; min-width: 0; border: 0; padding: 0; }
    #learning-extra legend { padding: 0; font-size: 1.05rem; font-weight: 650; line-height: 1.45; }
    #learning-extra .learning-choices { display: flex; flex-wrap: wrap; gap: 4px 12px; }
    #learning-extra label { display: inline-flex; gap: 6px; align-items: center; min-height: 44px; cursor: pointer; }
    #learning-extra input { margin: 0; accent-color: var(--teal); }
    #learning-extra .learning-select { display: grid; width: fit-content; max-width: 100%; margin: 10px 0 14px; }
    #learning-extra select { max-width: 100%; min-width: 0; min-height: 44px; }
    #learning-extra button { min-height: 44px; }
    #learning-extra details { margin-top: 12px; padding: 0 12px; border-inline-start: 2px solid var(--line); }
    #learning-extra :is(p, li) { max-width: 76ch; line-height: 1.55; }
    #learning-extra p:empty { display: none; }
    #learning-extra [data-result] { font-weight: 600; }
    #learning-extra code { overflow-wrap: anywhere; }
  `;
  document.head.append(style);
  submitRow.after(card);
  const by = selector => card.querySelector(selector);
  const content = by(".learning-content"), status = by(".learning-status"), retry = by(".learning-retry");
  const survey = by('[data-action="feedback"]');
  const paceGo = by("#learning-pace-go"), paceNote = by("#learning-pace-note");
  let current = null;
  function showBarrier() {
    const show = survey.elements.ease.value === "hard";
    by("#learning-barrier").hidden = !show;
    survey.elements.barrier.disabled = !show;
    if (!show) survey.elements.barrier.value = "";
  }
  survey.addEventListener("change", event => {
    if (event.target.name === "ease") showBarrier();
  });
  paceGo.onclick = () => {
    const details = by(paceGo.dataset.target);
    if (details) {
      details.open = true;
      details.querySelector("summary").focus();
    }
  };
  function render(row, restoreFeedback) {
    const first = row?.transfer;
    by('[data-action="assess"]').hidden = Boolean(first);
    by("#learning-analysis").hidden = !first;
    if (first) {
      const response = row.transfer_correct === true ? "Верно. В 17:00 библиотека уже закрыта. Если готов идти дальше, открой «Задача сложнее · два диапазона»." :
        "В 17:00 библиотека уже закрыта. Посмотри разбор и попробуй новый пример.";
      by('[data-result="transfer"]').textContent = "Твой первый ответ — «" + labels.transfer[first] + "». " + response;
    }
    for (const key of ["recheck", "stretch"]) {
      const answer = row?.[key], result = by('[data-result="' + key + '"]');
      by('[data-action="' + key + '"]').hidden = Boolean(answer);
      result.hidden = !answer;
      if (!answer) continue;
      const correct = row[key + "_correct"] === true;
      const reason = key === "recheck" ? "Число 3 подходит. Знак ≤ включает левую границу." :
        "Подходят −1 и 5. Первое число меньше нуля, второе равно пяти.";
      result.textContent = "Твой ответ — «" + labels[key][answer] + "». " + (correct ? "Верно. " : "") + reason;
    }
    if (restoreFeedback) {
      for (const key of ["clarity", "ease", "pace", "barrier"]) survey.elements[key].value = row?.[key] || "";
      showBarrier();
      by('[data-result="feedback"]').textContent = row?.clarity && row?.ease ? "Отзыв сохранён. Его можно изменить." : "";
    }
    const support = row?.pace === "support", challenge = row?.pace === "challenge";
    paceNote.textContent = "";
    paceGo.hidden = !first || !(support || challenge);
    if (support || challenge) {
      paceGo.dataset.target = support ? "#learning-steps" : "#learning-stretch";
      paceGo.textContent = support ? "Открыть пошаговый разбор" : "Перейти к задаче сложнее";
      if (!first) paceNote.textContent = (support ? "Пошаговый разбор" : "Задача сложнее") + " появится после твоего ответа про библиотеку.";
    }
  }
  async function send(action, fields, trigger) {
    const attempt = current;
    if (!attempt || attempt.busy) return;
    attempt.busy = true;
    card.setAttribute("aria-busy","true");
    const buttons = card.querySelectorAll("button");
    buttons.forEach(b => b.disabled = true);
    status.textContent = action === "mine" ? "Загружаем ответы…" : "Сохраняем…";
    retry.hidden = true;
    try {
      const row = await window.javaPilot.learning({attempt:attempt.id,action,...fields});
      if (current !== attempt) return;
      if (row === null ? action !== "mine" : row?.id !== attempt.id) throw Error();
      render(row, action === "mine" || action === "feedback");
      if (action === "assess") document.dispatchEvent(new Event("lr2-first-answer-saved"));
      attempt.loaded = true;
      content.hidden = false; status.textContent = "";
      if (action === "assess" && row.transfer_correct === false) by("#learning-steps").open = true;
      if (trigger) {
        by('[data-result="' + (action === "assess" ? "transfer" : action) + '"]').focus({preventScroll:true});
      }
    } catch {
      if (current !== attempt) return;
      status.textContent = "Не удалось получить подтверждение. Обнови ответы перед повторной отправкой.";
      retry.hidden = false;
    } finally {
      if (current === attempt) {
        attempt.busy = false; card.removeAttribute("aria-busy");
        buttons.forEach(b => b.disabled = false);
      }
    }
  }
  card.addEventListener("submit", event => {
    event.preventDefault();
    const form = event.target;
    const fields = Object.fromEntries(new FormData(form));
    if (form === survey) {
      fields.pace = fields.pace || null;
      fields.barrier = fields.ease === "hard" && fields.barrier ? fields.barrier : null;
    }
    send(form.dataset.action, fields, true);
  });
  retry.onclick = () => send("mine", {});
  card.addEventListener("toggle", () => {
    if (card.open && current && !current.loaded) send("mine", {});
  });
  function changeAttempt() {
    const id = student.dataset.learningAttempt;
    if (current?.id === id) return;
    current = id ? {id, loaded:false, busy:false} : null;
    card.hidden = !current;
    card.open = false;
    card.removeAttribute("aria-busy");
    content.hidden = true; retry.hidden = true; status.textContent = "";
    card.querySelectorAll("button").forEach(button => button.disabled = false);
    card.querySelectorAll("details").forEach(details => details.open = false);
    card.querySelectorAll("form").forEach(form => form.reset());
    card.querySelectorAll("[data-result]").forEach(result => result.textContent = "");
  }
  new MutationObserver(changeAttempt).observe(student, {attributes:true, attributeFilter:["data-learning-attempt"]});
  changeAttempt();
})();
