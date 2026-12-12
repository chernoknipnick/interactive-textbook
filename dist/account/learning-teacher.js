// The API orders cards by creation and routes by last change. A shared
// attempt label keeps the review, the route and the weekly result aligned.
export function attemptLabel(id) {
  return "Попытка " + String(id).slice(0,8).toUpperCase();
}

const wording = {
  clarity:{clear:"Понятно", unsure:"Остались вопросы", lost:"Сложно разобраться"},
  ease:{easy:"Удобно", hard:"Неудобно", unknown:"Пока не оценил"},
  pace:{support:"Разобрать по шагам", fits:"Темп подходит", challenge:"Попробовать сложнее"},
  barrier:{navigation:"Найти, куда нажать",editor:"Вводить или запускать код",mobile:"Работать с телефона",other:"Другое"}
};
function el(tag, text, cls) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (cls) element.className = cls;
  return element;
}
function action(label, click) {
  const button = el("button",label);
  button.type = "button";
  button.onclick = click;
  return button;
}
function metric(key, label, count, total, detail, empty="Нет ответов") {
  const row = el("div", undefined, "learn-metric");
  Object.assign(row.dataset, {metric:key, count, total});
  const line = el("div", undefined, "learn-metric-label");
  line.append(el("strong",label),el("b",total ? count+" из "+total : empty));
  const track = el("div", undefined, "learn-track");
  track.setAttribute("aria-hidden","true");
  const bar = el("i"); bar.style.width = (total ? 100*count/total : 0)+"%";
  track.append(bar);
  row.append(line,track,el("small",detail));
  return row;
}
function responseText(key, rows) {
  return Object.entries(wording[key]).map(([value,label]) =>
    label+" — "+rows.filter(r=>r[key]===value).length).join(" · ");
}
function stats(people) {
  const rows = people.flatMap(p=>p.observations);
  const first = rows.filter(r=>typeof r.transfer_correct==="boolean");
  const initialDifficulty = first.filter(r=>!r.transfer_correct);
  const paired = initialDifficulty.filter(r=>typeof r.recheck_correct==="boolean");
  const advanced = rows.filter(r=>typeof r.stretch_correct==="boolean");
  const feelings = rows.filter(r=>r.clarity);
  const ease = rows.filter(r=>r.ease==="easy" || r.ease==="hard");
  const outcomes = el("section",undefined,"learn-plot");
  outcomes.append(el("h5","Как решают новые задачи"),
    metric("transfer","Верно на первом примере",first.filter(r=>r.transfer_correct).length,first.length,"Первый ответ на вопрос о закрытии библиотеки."),
    metric("recheck","Справились на следующем примере",paired.filter(r=>r.recheck_correct).length,paired.length,
      "После ошибки или «не уверен». Следующий пример попробовали "+paired.length+" из "+initialDifficulty.length+" таких попыток."),
    metric("stretch","Верно в задаче сложнее",advanced.filter(r=>r.stretch_correct).length,advanced.length,"Среди тех попыток, где ученик выбрал задачу с двумя диапазонами."));
  const survey = el("section",undefined,"learn-plot learn-survey");
  survey.append(el("h5","Что говорят ученики"),
    metric("clarity","Понятно условие ЛР2",feelings.filter(r=>r.clarity==="clear").length,feelings.length,responseText("clarity",rows)),
    metric("ease","Удобно работать в практикуме",ease.filter(r=>r.ease==="easy").length,ease.length,
      responseText("ease",rows)+". В долю входят ответы «Удобно» и «Неудобно»."));
  const obstacles=rows.filter(r=>r.ease==="hard" && wording.barrier[r.barrier]);
  if (obstacles.length) {
    const causes=Object.entries(wording.barrier)
      .map(([key,label])=>[label,obstacles.filter(r=>r.barrier===key).length]).filter(([,n])=>n);
    survey.append(el("p","Что было неудобно. "+causes.map(([label,n])=>label+" — "+n).join(" · ")+".","learn-cause"));
  }
  const charts = el("div",undefined,"learn-plots"); charts.append(outcomes,survey);
  const pace = el("section",undefined,"learn-plot learn-pace");
  pace.append(el("h5","Какой темп выбирают"));
  const total = rows.filter(r=>wording.pace[r.pace]).length;
  if (!total) pace.append(el("p","Пока никто не указал предпочтение.","learn-note"));
  else {
    const preferences=el("div",undefined,"learn-preferences");
    for (const [key,label] of Object.entries(wording.pace)) {
      const n=rows.filter(r=>r.pace===key).length;
      const cues={support:"Предложите разбор граничных значений.",fits:"Оставьте следующий пример доступным.",challenge:"Предложите задачу с двумя диапазонами."};
      preferences.append(metric(key,label,n,total,n ? cues[key] : ""));
    }
    pace.append(preferences);
  }
  charts.append(pace);
  return charts;
}
function outcome(row, field) {
  if (!row[field]) return "Без ответа";
  if (row[field]==="unsure") return "Не уверен";
  return row[field+"_correct"] ? "Верно" : "Ошибка";
}
const moscowDate = new Intl.DateTimeFormat("ru-RU", {
  day:"2-digit", month:"2-digit", year:"numeric", hour:"2-digit", minute:"2-digit", timeZone:"Europe/Moscow"
});
function dateLabel(iso) {
  const time = Date.parse(iso);
  return Number.isFinite(time) ? moscowDate.format(time)+" МСК" : "";
}
function elapsedLabel(first, next) {
  const minutes = Math.floor((Date.parse(next)-Date.parse(first))/60000);
  if (!Number.isFinite(minutes) || minutes < 0) return "Интервал неизвестен";
  const days=Math.floor(minutes/1440), hours=Math.floor(minutes%1440/60);
  return [days+" дн.", hours && hours+" ч.", minutes%60 && minutes%60+" мин."].filter(Boolean).join(" ");
}
function pairedAnswer(title, question, answer, correct, stamp, stage) {
  const cell=el("div",undefined,"week-answer");
  cell.setAttribute("data-weekly-"+stage,"");
  cell.append(el("h6",title));
  if (question) cell.append(el("p",question));
  cell.append(el("strong",answer));
  if (typeof correct==="boolean") {
    const badge=el("span",correct ? "Верно" : "Неверно","week-result");
    badge.dataset.correct=String(correct); cell.append(badge);
  }
  if (stamp) cell.append(el("small",stamp));
  return cell;
}
function weeklyPair(row) {
  const pair=el("article",undefined,"week-pair");
  const state=row.delayed_status || "unavailable";
  pair.dataset.retentionAttempt=row.id;
  pair.dataset.state=state;
  const head=el("header");
  head.append(el("strong",attemptLabel(row.id)));
  const interval=el("span",undefined,"week-interval"); interval.setAttribute("data-weekly-interval","");
  if (state==="completed") interval.textContent="Между ответами "+elapsedLabel(row.transfer_at,row.delayed_at);
  else if (state==="ready") interval.textContent="Недельное задание доступно";
  else if (state==="waiting") interval.textContent="Срок ещё не наступил";
  else interval.textContent="Дата первого замера неизвестна";
  head.append(interval); pair.append(head);
  const columns=el("div",undefined,"week-columns");
  const choices={inside:"Да, открыта",outside:"Нет, закрыта",unsure:"Пока не уверен"};
  columns.append(pairedAnswer("Первый замер","Библиотека работает с 08:00 включительно до 17:00, не включая 17:00. Открыта ли она в 17:00?",
    "Ответ ученика — "+(choices[row.transfer] || "не записан"),row.transfer==="unsure" ? null : row.transfer_correct,dateLabel(row.transfer_at),"first"));
  let response, date;
  if (state==="completed") {
    response="Ответ ученика — "+row.delayed_answer+" ₽";
    date=dateLabel(row.delayed_at);
  } else {
    response=state==="waiting" ? "Ожидает срока" : state==="ready" ? "Ожидает ответа" : "Нет недельного результата";
    const due=dateLabel(row.delayed_due_at);
    date=due ? (state==="ready" ? "Доступно с " : "Откроется ")+due : "";
  }
  columns.append(pairedAnswer("Повторная проверка",row.delayed_prompt,response,
    state==="completed" ? row.delayed_correct : null,date,"repeat"));
  pair.append(columns);
  return pair;
}
function weekly(people, individual, drill) {
  const section=el("section",undefined,"learn-weekly");
  section.setAttribute("aria-label","Повторная проверка через неделю");
  const heading=el("h5","Повторная проверка через неделю");
  section.append(heading);
  const eligible = r=>r.delayed_status==="ready" || r.delayed_status==="completed";
  const finished = r=>r.delayed_status==="completed";
  if (individual) {
    const rows=people.flatMap(p=>p.observations).filter(row=>row.transfer);
    if (!rows.length) section.append(el("p","Отсчёт семи дней начнётся после первого ответа на задачу про библиотеку."));
    else {
      rows.sort((a,b)=>(b.transfer_at||"").localeCompare(a.transfer_at||""));
      const older=el("details");
      if (rows.length>2) older.append(el("summary","Остальные попытки ("+(rows.length-2)+")"));
      rows.forEach((row,i)=>(i<2 ? section : older).append(weeklyPair(row)));
      if (older.childElementCount) section.append(older);
    }
    return section;
  }
  const invited=people.filter(p=>p.observations.some(eligible));
  const returned=invited.filter(p=>p.observations.some(finished));
  const all=people.flatMap(p=>p.observations);
  const complete=all.filter(finished);
  const summary=el("div",undefined,"week-overview");
  summary.append(metric("weekly-return","Ответили повторно",returned.length,invited.length,"Ученики, у которых наступил срок хотя бы одной проверки.","Пока нет доступных заданий"),
    metric("weekly-result","Верно через неделю",complete.filter(r=>r.delayed_correct===true).length,complete.length,
      "Только завершённые повторные попытки."));
  section.append(summary);
  const waiting=all.filter(r=>r.delayed_status==="waiting").length;
  const ready=all.filter(r=>r.delayed_status==="ready").length;
  section.append(el("p","Заданий, ожидающих ответа, — "+ready+". Ещё не открылись — "+waiting+".","learn-note"));
  for (const person of people.filter(p=>p.observations.some(r=>r.transfer))) {
    const line=el("div",undefined,"week-person"), name=el("strong",person.name);
    name.id="week-person-"+person.student_id;
    const go=action("Сравнить ответы",()=>drill(person.student_id));
    go.setAttribute("aria-describedby",name.id);
    line.append(name,go); section.append(line);
  }
  return section;
}
function details(people, individual, drill) {
  const list = el("div",undefined,"learn-observations");
  if (!individual) {
    const members=el("details");
    members.append(el("summary","Открыть ответы по ученикам"));
    for (const person of people) {
      const line=el("div",undefined,"learn-member");
      const transfer=person.observations.filter(r=>typeof r.transfer_correct==="boolean");
      line.append(action(person.name,()=>drill(person.student_id)),
        el("span",transfer.length ? "Первый пример верно — "+transfer.filter(r=>r.transfer_correct).length+" из "+transfer.length :
          "Пока нет ответа на первый пример"));
      members.append(line);
    }
    list.append(members);
    return list;
  }
  for (const person of people) for (const row of person.observations) {
    const card = el("details");
    const label = attemptLabel(row.id);
    card.append(el("summary",label+" · подробнее"));
    const dl=el("dl");
    for (const [key,value] of [
      ["Первый пример",outcome(row,"transfer")],["Следующий пример",outcome(row,"recheck")],["Два диапазона",outcome(row,"stretch")],
      ["Понятность задания",wording.clarity[row.clarity]||"Без ответа"],["Удобство практикума",wording.ease[row.ease]||"Без ответа"],
      ["Что было неудобно",wording.barrier[row.barrier]||"Не указано"],["Выбранный темп",wording.pace[row.pace]||"Не указан"]
    ]) dl.append(el("dt",key),el("dd",value));
    card.append(dl); list.append(card);
  }
  return list;
}
export function learningPanel(host, individual, drill) {
  let serial = 0, context = "", client, group, student, payload, pending=false, digest="";
  const title = el("h4",individual ? "Понимание и обратная связь" : "Как группа справляется с ЛР2");
  const heading=el("div",undefined,"learn-heading");
  const reload=action("Обновить данные",()=>load());
  heading.append(title,reload);
  const message = el("p",undefined,"learn-note");
  message.setAttribute("role","status");
  const content=el("div");
  host.append(heading,message,content); host.hidden=true;
  function draw() {
    if (!payload) return;
    const people=payload;
    const rows=people.flatMap(p=>p.observations);
    const participating=people.filter(p=>p.observations.length).length;
    message.textContent=(individual ? "" : "Учеников с ответами — "+participating+" из "+people.length+". ")+"Попыток с ответами — "+rows.length+".";
    if (!rows.length) {
      content.replaceChildren(el("p","Пока нет ответов. Ученик может открыть «Проверить себя на другой задаче» в ЛР2.","learn-empty")); return;
    }
    const hasWeekly=rows.some(row=>"delayed_status" in row);
    content.replaceChildren(...(hasWeekly ? [weekly(people,individual,drill)] : []),stats(people),details(people,individual,drill),
      el("p","Участие добровольное. В каждой попытке учитывается первый ответ на каждый вопрос.","learn-note"));
  }
  async function load() {
    if (!context || !client || pending) return;
    const generation=serial;
    pending=true; reload.disabled=true;
    if (!payload) message.textContent="Загружаем ответы…";
    try {
      const {data,error}=await client.rpc("textbook_java_learning",{p_group:group,p_student:student||null});
      if (generation!==serial) return;
      if (error || !Array.isArray(data)) throw Error();
      const next=JSON.stringify(data);
      if (digest!==next) {payload=data; digest=next; draw();}
    } catch {
      if (generation!==serial) return;
      payload=null; digest=""; content.replaceChildren();
      message.textContent="Не удалось загрузить ответы. Нажмите «Обновить данные».";
    } finally {
      if (generation===serial) {pending=false; reload.disabled=false;}
    }
  }
  function select(connection, groupId, studentId) {
    const next=groupId ? groupId+"/"+(studentId||"") : "";
    if (context===next && client===connection) return;
    serial++; context=next; client=connection; group=groupId; student=studentId;
    pending=false; payload=null; digest="";
    host.hidden=!context; content.replaceChildren(); message.textContent="";
    if (context) load();
  }
  return {select,load};
}
