import {RANGE_HINTS} from "./range-hints.mjs";

export async function checkHours(expression, execute) {
  const hours=[7,8,12,17,18,0,9,16,23];
  const source=[
    "public class Main {",
    "  static boolean isOpen(int hour) {",
    "    return ("+expression+");",
    "  }",
    "  public static void main(String[] args) {",
    "    for (int hour : new int[]{"+hours.join(",")+"})",
    '      System.out.println(isOpen(hour) ? "OPEN" : "CLOSED");',
    "  }",
    "}"
  ].join("\n");
  const result=await execute(source);
  if(!result.ok) {
    const outcome=/Main\.java:\d+:\s*error\b/i.test(result.output) ? "compile_error" : undefined;
    return {passed:false,outcome,message:"Java не смогла выполнить условие.\n"+(result.output || "Проверь запись выражения.")};
  }
  const actual=result.output.trim().split(/\r?\n/).map(line=>line.trim());
  for(const [index,hour] of hours.entries()) {
    const expected=hour>=8 && hour<=17 ? "OPEN" : "CLOSED";
    if(actual[index]!==expected) {
      const observed=["OPEN","CLOSED"].includes(actual[index]) ? actual[index] : undefined;
      return {passed:false,outcome:"wrong_output",hour,actual:observed,
        message:"В "+hour+":00 ожидалось "+expected+", получилось "+(actual[index] || "пустое значение")+". Можно исправить условие и проверить ещё раз."};
    }
  }
  if(actual.length!==hours.length) return {passed:false,outcome:"wrong_output",message:"Проверка получила лишние строки. Введи только условие."};
  return {passed:true,outcome:"passed",message:"Верно! Твоё условие прошло проверки на обеих границах, внутри и вне диапазона."};
}

export function createRangeRoute({accountId,execute,backToCode,nextTaskUrl}) {
  const el=id=>document.getElementById(id);
  let current=null;
  const message=(id,text)=>{
    const target=el(id);
    target.hidden=!text;
    target.textContent=text || "";
  };
  function remember(state) {
    try {localStorage.setItem(state.key,JSON.stringify(state.saved));} catch { /* Memory still holds this attempt. */ }
  }
  function display(state) {
    if(state!==current) return;
    const route=state.route;
    const boundaries=route?.boundaries || state.saved.offer || [];
    const hasEvidence=boundaries.length>0;
    const includesTen=boundaries.includes(10);
    const prediction=route?.prediction ?? state.saved.predict;
    const answered=includesTen && typeof prediction==="boolean";
    const completedBeforeQuestion=route?.checks>0 || route?.status==="passed";
    const needsPrediction=includesTen && !answered && !completedBeforeQuestion;
    const branch=answered ? RANGE_HINTS[prediction ? "code" : "interval"] : null;
    el("adaptiveRoute").hidden=!hasEvidence && !state.error;
    el("adaptivePrediction").hidden=!needsPrediction || Boolean(route && route.decision!=="practice");
    message("adaptiveAnswer",answered ? "Твой ответ на вопрос о числе 10 — «"+(prediction ? "Да" : "Нет")+"»." : "");
    message("adaptiveHintTitle",branch?.title);
    el("adaptiveNumberLine").hidden=!answered || prediction;
    const practice=route?.decision==="practice" && route.status!=="passed" && !needsPrediction;
    el("adaptivePractice").hidden=!practice;
    el("adaptiveCheck").disabled=state.checking || Boolean(state.saved.pending);
    el("adaptiveCondition").disabled=el("adaptiveCheck").disabled;
    el("adaptiveReturn").hidden=!hasEvidence;
    el("adaptiveContinue").hidden=route?.decision!=="continue" || !nextTaskUrl;
    if(nextTaskUrl) el("adaptiveContinue").href=nextTaskUrl;
    message("adaptiveReason",hasEvidence && !needsPrediction
      ? "В исходном задании при "+boundaries.map(n=>"x = "+n).join(" и ")+" программа вывела OUT. Значения 9, 15 и 21 она обработала верно."
      : "");
    let advice=branch?.text || "";
    if(!advice && hasEvidence && !needsPrediction) {
      advice="Квадратные скобки включают оба конца диапазона. Подставь в условие "+boundaries.join(" и ")+". Какое сравнение учитывает равенство на этой границе?";
    }
    message("adaptiveAdvice",advice);
    const decisions={
      retry_original:"Преподаватель предложил вернуться к исходному заданию.",
      continue:"Преподаватель разрешил перейти к следующей задаче."
    };
    const decisionText=decisions[route?.decision];
    message("adaptiveDecision",[decisionText,route?.reason].filter(Boolean).join(" "));
    let feedback=state.feedback;
    if(!feedback && route?.status==="passed") feedback="Похожая задача решена. Обе границы учтены.";
    if(!feedback && route?.status==="retry") feedback="Последняя проверка похожей задачи выявила ошибку. Попробуй ещё раз.";
    message("adaptiveResult",needsPrediction ? "" : feedback);
    message("adaptiveConnection",state.error);
  }
  function request(state,body) {
    return window.javaPilot.adaptive({attempt:state.id,...body});
  }
  function synchronize(state) {
    // Ordering and a stable event UUID preserve a single check after a lost response.
    state.sync=state.sync.then(async()=>{
      try {
        if(state.saved.offer) {
          state.route=await request(state,{action:"start",boundaries:state.saved.offer});
          delete state.saved.offer;
          remember(state);
        } else state.route=await request(state,{action:"mine"});
        if(state.route && typeof state.saved.predict==="boolean") {
          if(state.route.decision==="practice" && state.route.boundaries.includes(10) && typeof state.route.prediction!=="boolean") {
            try {
              state.route=await request(state,{action:"predict",includes_ten:state.saved.predict});
            } catch(error) {
              if(!["PREDICTION_CONFLICT","PREDICTION_NOT_APPLICABLE","ROUTE_CHANGED"].includes(error.code)) throw error;
              state.route=await request(state,{action:"mine"});
            }
          }
          delete state.saved.predict;
          remember(state);
        }
        if(state.route && state.saved.pending) {
          try {
            state.route=await request(state,{action:"practice",...state.saved.pending});
          } catch(error) {
            if(error.code!=="ROUTE_CHANGED") throw error;
            state.route=await request(state,{action:"mine"});
            state.feedback="Преподаватель поменял маршрут во время проверки. Результат этой проверки в журнале не учтён.";
          }
          delete state.saved.pending;
          remember(state);
        }
        state.error="";
        if(!state.route && (state.saved.known || state.saved.pending || typeof state.saved.predict==="boolean")) {
          delete state.saved.pending;
          delete state.saved.predict;
          delete state.saved.lastRoute;
          state.saved.known=false;
          state.feedback="";
          state.error="В журнале нет маршрута. Чтобы получить маршрут заново, проверь решение исходной задачи.";
          remember(state);
        }
        if(state.route) {
          state.saved.known=true;
          state.saved.lastRoute=state.route;
          remember(state);
        }
      } catch {
        state.error="Связь с журналом прервалась. Нажми «Обновить маршрут», чтобы повторить обмен.";
      }
      display(state);
    });
    return state.sync;
  }
  async function open(id) {
    const key="textbook-java-work-range/"+accountId+"/"+id;
    let saved={};
    try {saved=JSON.parse(localStorage.getItem(key)) || {};} catch { /* No draft on this device. */ }
    const state={id,key,saved,route:saved.lastRoute || null,feedback:"",error:"",checking:false,sync:Promise.resolve()};
    current=state;
    el("adaptivePractice").open=false;
    el("adaptiveCondition").value=saved.draft || "";
    display(state);
    await synchronize(state);
  }
  async function offer(id,boundaries) {
    const state=current;
    if(state?.id!==id) return;
    const firstOffer=!state.route;
    state.saved.offer=boundaries;
    remember(state);
    await synchronize(state);
    if(state===current && !el("adaptiveRoute").hidden) {
      el("adaptiveRoute").scrollIntoView({block:"nearest"});
      if(firstOffer) el("adaptiveTitle").focus({preventScroll:true});
    }
  }
  async function answer(includesTen) {
    const state=current;
    if(!state || el("adaptivePrediction").hidden) return;
    state.saved.predict=includesTen;
    remember(state);
    display(state);
    el("adaptiveHintTitle").focus({preventScroll:true});
    await synchronize(state);
  }
  el("adaptiveYes").onclick=()=>answer(true);
  el("adaptiveNo").onclick=()=>answer(false);
  el("adaptiveCondition").oninput=()=>{
    if(!current) return;
    current.saved.draft=el("adaptiveCondition").value;
    remember(current);
  };
  el("adaptiveForm").onsubmit=async event=>{
    event.preventDefault();
    const state=current;
    const expression=el("adaptiveCondition").value.trim();
    if(!expression || !state || state.checking || state.saved.pending || el("adaptivePractice").hidden) return;
    state.checking=true;
    state.feedback="Проверяем условие в Java…";
    display(state);
    try {
      const {message:feedback,...result}=await checkHours(expression,execute);
      if (!result.outcome) {
        state.feedback=feedback;
        return;
      }
      state.saved.pending={event:crypto.randomUUID(),...result};
      state.feedback=feedback;
      remember(state);
      await synchronize(state);
      if(state===current && !state.error && el("adaptivePractice").hidden) el("adaptiveReturn").focus();
    } catch {
      state.feedback="Среда Java временно недоступна. Проверку можно повторить.";
    } finally {state.checking=false;display(state);}
  };
  el("adaptiveRefresh").onclick=()=>{if(current) synchronize(current);};
  el("adaptiveReturn").onclick=backToCode;
  window.addEventListener("online",()=>{if(current) synchronize(current);});
  document.addEventListener("visibilitychange",()=>{
    if(!document.hidden && current && !el("adaptiveRoute").hidden) synchronize(current);
  });
  return {open,offer};
}
