"use strict";

// Only the teacher's authenticated page loads this script. Student Java is a
// string passed to the existing WebAssembly VM, never source for this page.
(() => {
  const partial = {
    13: ["Battery", "private int charge;\n    Battery(int charge) { this.charge = charge; }\n    int getCharge() { return charge; }"],
    17: ["Device", "private int level;\n    private static int created;\n    int getLevel() { return level; }\n    static int getCreatedCount() { return created; }"],
    39: ["Cell", "private int value;\n    Cell(int value) { this.value = value; }"]
  };
  const skipped = new Set("при что для или как это если после когда его так уже только есть через".split(" "));

  function terms(text) {
    const words = text.toLowerCase().replace(/ё/g,"е").match(/[a-zа-я0-9]+/g) || [];
    return new Set(words.filter(w=>(w.length>=3 || /^\d+$/.test(w)) && !skipped.has(w)).map(w=>w.slice(0,5)));
  }
  function matches(key, answer) {
    const given = terms(answer);
    return [...key].filter(term=>given.has(term)).length;
  }
  function lines(text) {
    return text ? text.replace(/\r\n?/g,"\n").replace(/\n$/,"").split("\n") : [];
  }
  function textScores(key, answers) {
    const keywords = terms(key.theory), count = matches(keywords, answers[0]);
    const first = count / Math.max(1,keywords.size) >= .45 ? 2 : count>=2 ? 1 : 0;
    const trace = lines(answers[1].trim()), expected = lines(key.expected);
    // A student can explain the last output line after a separator. Keep the
    // output exact: 80, 8.0 and 8 0 are all different from the expected 8.
    const last = expected.length - 1;
    const finalLine = trace[last]?.trim();
    if (expected[last] && finalLine?.startsWith(expected[last]) &&
        expected.slice(0,last).every((line,i)=>line===trace[i]?.trim())) {
      const suffix = finalLine.slice(expected[last].length);
      const note = /^(?:\s*(?:[—–:;]|\/\/)\s*|\s*[-.,]\s+|\s+(?=\())(.+)$/u.exec(suffix)?.[1];
      if (note && /\p{L}/u.test(note)) trace.splice(last,1,expected[last],note);
    }
    const output = expected.every((line,i)=>line===trace[i]?.trim());
    const why = terms(key.why), hits = matches(why,trace.slice(expected.length).join("\n"));
    const second = Number(output) + (hits>=Math.max(2,why.size*.45) ? 2 : Number(hits>=1));
    return {
      points:[first,second],
      reasons:[
        "Предварительно совпали основы "+count+" из "+keywords.size+" значимых слов. Преподавателю нужно проверить смысл ответа и пример.",
        (output?"Вывод совпал. ":"Проверьте точность вывода и переносы строк. ")+
          "Объяснение оценено предварительно по совпадениям слов ("+hits+" из "+why.size+"). Преподавателю нужно проверить ход вычислений."
      ]
    };
  }
  function checkingSource(number, key, source, tag) {
    const tests = key.checks
      .replace(/try \{ (.*?); throw new AssertionError\(\); \}\s*catch \(IllegalArgumentException expected\) \{ \}/g,
               "try { $1; reportResult(false); } catch (IllegalArgumentException expected) { reportResult(true); }")
      .replace(/^\s*assert (.+);$/gm,"reportResult($1);");
    const total = (key.checks.match(/\bassert |throw new AssertionError/g)||[]).length;
    if (!total || tests.includes("assert ")) throw Error("Нет проверок");
    const mask = source.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, s=>" ".repeat(s.length));
    const main = /\bclass\s+Main\b[^{]*\{/.exec(mask);
    if (!main) {
      let helper = key.helper || "";
      const classes = new Set(Array.from(mask.matchAll(/\bclass\s+(\w+)/g),m=>m[1]));
      if (helper && classes.has(helper.trim().split(/\s+/)[2])) helper = "";
      if (partial[number]) {
        const [name,fields] = partial[number];
        if (!classes.has(name)) source = "static class "+name+" {\n"+fields+"\n"+source+"\n}";
      }
      return checkingSource(number,key,"public class Main {\n"+helper+"\n"+source+"\n}",tag);
    }
    source = source.replace(/\bvoid\s+main\s*\(/g,"void studentMain(");
    const pos = source.indexOf("{",main.index)+1;
    const harness = '\n    static void reportResult(boolean good) { System.out.println("'+tag+'" + (good ? "Y" : "N")); }\n'+
      '    public static void main(String[] args) throws Exception {\n        '+tests+'\n    }\n    ';
    return {program:source.slice(0,pos)+harness+source.slice(pos),total};
  }
  async function evaluate({ticket,answers,key,starter}) {
    const {points,reasons} = textScores(key,answers);
    const code = answers[2];
    const tag = "check"+Array.from(crypto.getRandomValues(new Uint8Array(10)),b=>b.toString(16).padStart(2,"0")).join("");
    const {program,total} = checkingSource(ticket,key,code,tag);
    const {ok,output} = await window.studentJava.run(program);
    const flags = Array.from(output.matchAll(new RegExp(tag+"([YN])","g")),m=>m[1]);
    if (flags.length>total || (!ok && !flags.length && /загрузить среду|не смог запустить|передать программу|Дождитесь окончания|запустить Java/.test(output))) {
      throw Error("Нет результата проверки");
    }
    const passed = flags.filter(x=>x==="Y").length;
    const compiled = Boolean(flags.length || ok);
    let practical = 0;
    if (compiled) {
      practical = 1+Math.floor(4*passed/total)/2+Number(passed===total && ok);
      const comments = /\/\/([^\n]+)|\/\*([\s\S]*?)\*\//g;
      const clean = code.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g,"");
      const calls = clean.match(/System\.out\.print\w*\s*\(|\bassert\s+/g)||[];
      const explains = Array.from(code.matchAll(comments),m=>m[1]||m[2]||"").some(comment=>
        terms(comment).size>=3 && !starter.includes(comment.trim()));
      if (calls.length>=2 && passed) practical += explains ? 1 : .5;
    }
    points.push(Math.min(5,practical));
    reasons.push("Пройдено тестов: "+passed+" из "+total+". "+(compiled ?
      "Проверьте две собственные проверки и объяснение в коде." :
      "Код не прошёл запуск с тестами. Проверьте сигнатуру и ошибки компиляции."));
    const sum = points[0]+points[1]+points[2];
    const mark = sum<5 || points[2]<2 ? 2 : sum>=9 ? 5 : sum>=7 ? 4 : 3;
    return {points,reasons,mark,passed,total};
  }

  async function processOne() {
    const status = document.getElementById("queueStatus");
    const teacher = ()=>status && !document.getElementById("controls")?.hidden && typeof window.examRequest==="function";
    let delay = 6000;
    try {
      if (!teacher()) return;
      if (!window.studentJava?.run) {
        status.textContent="Не удалось загрузить среду Java. Перезагрузите страницу пульта.";
        return;
      }
      const response = await window.examRequest("/pending",{method:"GET",cache:"no-store"});
      if (!response.ok) throw Error();
      const {job} = await response.json();
      if (!teacher()) return;
      if (!job) {
        status.textContent="Очередь автопроверки пуста.";
        return;
      }
      status.textContent="Проверяем билет № "+job.ticket+". Оставьте пульт открытым.";
      let auto;
      try {
        auto = await evaluate(job);
      } catch {
        auto = {error:"Проверка Java прервана. Можно повторить или оценить вручную."};
      }
      if (!teacher()) return;
      const saved = await window.examRequest("/auto",{
        method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({id:job.id,auto})
      });
      if (!saved.ok && saved.status!==409) throw Error();
      status.textContent=saved.status===409?"Состояние работы изменилось. Обновляем очередь.":
        auto.error?"Не удалось проверить Java. Работа доступна в журнале.":"Проверка билета № "+job.ticket+" завершена.";
      delay=500;
    } catch {
      if (teacher()) status.textContent="Автопроверка приостановлена. Повторяем подключение…";
    } finally {
      if (status) setTimeout(processOne,delay);
    }
  }
  if (document.readyState==="loading") document.addEventListener("DOMContentLoaded",processOne,{once:true});
  else processOne();
})();
