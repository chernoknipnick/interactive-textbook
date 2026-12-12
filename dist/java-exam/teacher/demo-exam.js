// Standalone in-tab model for the teacher showcase. No production transport,
// credentials, student service or Java runtime are used here.
(() => {
  "use strict";
  const storageKey = "textbook-showcase-exam";
  const minute = 60000, duration = 90 * minute;
  const reply = (value, status = 200) => Response.json(value, {status});
  const bad = (error, status = 409) => reply({error}, status);

  // Original miniature exercises. IDs are intentionally outside the exam bank.
  // Scores and explanations are fixtures, not a second implementation of a grader.
  const cards = [
    {
      title: "Свободные места в мастерской",
      theory: "Как включить нижнюю границу в условие?",
      concept: "Оператор >= принимает в том числе значение самой границы.",
      explanation: "Если нужно хотя бы 12 мест, то и ровно 12 подходит. Пишу places >= 12.",
      java: "int places = 12;\nSystem.out.println(places >= 12);",
      expected: "true", why: "Обе части сравнения равны, а знак >= допускает равенство.",
      reasoning: "Мест ровно двенадцать, поэтому условие выполнено.",
      task: "Напишите метод fits(int places), который возвращает true, если есть хотя бы 12 мест.",
      code: "static boolean fits(int places) {\n    return places > 12;\n}",
      issue: "Для 12 мест вернётся false. Сравните > и >=."
    },
    {
      title: "Распределение книг по полкам",
      theory: "Чем отличаются операции / и % над положительными целыми числами?",
      concept: "Целочисленное деление даёт целую часть частного, % даёт остаток.",
      explanation: "Через / узнаю число полных полок, а через % — сколько книг останется.",
      java: "int books = 23;\nSystem.out.println(books % 5);",
      expected: "3", why: "23 = 4 × 5 + 3.",
      reasoning: "На четыре полки уйдёт 20 книг, ещё три останутся.",
      task: "Напишите метод left(int books), возвращающий остаток после заполнения полок по 5 книг. Число книг неотрицательно.",
      code: "static int left(int books) {\n    return books % 5;\n}"
    },
    {
      title: "Сумма баллов за тренировки",
      theory: "Зачем перед суммированием задают начальное значение накопителя?",
      concept: "Ноль является нейтральным элементом сложения. Для пустого массива сумма останется нулевой.",
      explanation: "Стартую с нуля, чтобы в результат вошли только баллы из массива.",
      java: "int sum = 0;\nfor (int n : new int[]{3, 0, 4}) sum += n;\nSystem.out.println(sum);",
      expected: "7", why: "Прибавляем по очереди 3, 0 и 4 к нулю.",
      reasoning: "Сумма меняется с 0 до 3, остаётся 3 и становится 7.",
      task: "Напишите метод total(int[] scores), возвращающий сумму элементов. Для пустого массива верните 0.",
      code: "static int total(int[] scores) {\n    int sum = 0;\n    for (int n : scores) sum += n;\n    return sum;\n}"
    },
    {
      title: "Последняя буква в коде аудитории",
      theory: "Почему индекс последнего символа непустой строки на единицу меньше её длины?",
      concept: "Индексы в Java начинаются с нуля. Последний индекс равен length() − 1.",
      explanation: "При трёх символах есть позиции 0, 1, 2. Позиции 3 уже нет.",
      java: "String room = \"A12\";\nSystem.out.println(room.charAt(room.length() - 1));",
      expected: "2", why: "Длина строки равна 3, по индексу 2 находится символ '2'.",
      reasoning: "Метод вернул последний символ строки.",
      task: "Напишите метод last(String room), возвращающий последний символ непустого кода аудитории.",
      code: "static char last(String room) {\n    return room.charAt(room.length() - 1);\n}"
    },
    {
      title: "Проверка пропуска",
      theory: "Когда выражение a && b имеет значение true?",
      concept: "Логическое И истинно, только если истинны оба условия.",
      explanation: "Должны выполняться оба условия одновременно.",
      java: "boolean active = true;\nint visits = 0;\nSystem.out.println(active && visits > 0);",
      expected: "false", why: "Условие visits > 0 ложно, поэтому всё выражение ложно.",
      reasoning: "Пропуск активен, но посещений не осталось.",
      task: "Напишите метод allowed(boolean active, int visits). Пускайте только с активным пропуском и положительным остатком посещений.",
      code: "static boolean allowed(boolean active, int visits) {\n    return active || visits > 0;\n}",
      issue: "При активном пропуске и нуле посещений метод разрешает вход. Здесь нужны оба условия."
    },
    {
      title: "Счётчик прочитанных страниц",
      theory: "Где хранится состояние отдельного экземпляра класса?",
      concept: "Нестатические поля принадлежат конкретному объекту. У разных экземпляров могут быть разные значения.",
      explanation: "У каждого читателя свой объект и своё поле pages. Оно меняется только у этого читателя.",
      java: "int pages = 8;\npages += 4;\nSystem.out.println(pages);",
      expected: "12", why: "Операция += прибавляет 4 к значению 8 и записывает результат обратно.",
      reasoning: "Было восемь прочитанных страниц, добавили ещё четыре.",
      task: "Напишите класс Reader с полем pages, изначально равным нулю, и методом read(int n), который добавляет n страниц.",
      code: "class Reader {\n    int pages = 0;\n    void read(int n) {\n        pages += n;\n    }\n}"
    },
    {
      title: "Поиск самой низкой температуры",
      theory: "С какого значения лучше начинать поиск минимума непустого массива?",
      concept: "Начальное значение берут из массива, например первый элемент. Ноль может оказаться меньше всех исходных чисел.",
      explanation: "Ставлю минимум равным первому измерению и сравниваю с остальными.",
      java: "int low = 8;\nif (low > 5) low = 5;\nSystem.out.println(low);",
      expected: "5", why: "8 больше 5, поэтому выполняется присваивание low = 5.",
      reasoning: "Сработал if, и прежнее значение заменилось на 5.",
      task: "Напишите метод minimum(int[] t), который находит минимум непустого массива температур.",
      code: "static int minimum(int[] t) {\n    int min = 0;\n    for (int n : t) if (n < min) min = n;\n    return min;\n}",
      issue: "Для температур 8 и 5 метод возвращает 0 вместо 5. Проверьте начальное значение min."
    },
    {
      title: "Нумерация рядов в зале",
      theory: "В какой момент цикл for проверяет условие продолжения?",
      concept: "Проверка выполняется перед каждой итерацией, включая первую. Тело может не выполниться ни разу.",
      explanation: "Если условие сразу ложно, ни одной итерации не будет.",
      java: "for (int row = 1; row <= 3; row++) {\n    System.out.print(row);\n}",
      expected: "123", why: "Цикл выводит 1, 2, 3 подряд. Метод print не добавляет пробелы или переносы строк.",
      reasoning: "При значении 4 условие уже ложно, а до него цифры печатаются слитно.",
      task: "Напишите метод rows(int n), печатающий числа от 1 до n подряд без разделителей. Для n = 0 ничего не печатайте.",
      code: "static void rows(int n) {\n    for (int i = 1; i <= n; i++) System.out.print(i);\n}"
    }
  ];
  function mark([a,b,c]) {
    const total = a+b+c;
    return total < 5 || c < 2 ? 2 : total >= 9 ? 5 : total >= 7 ? 4 : 3;
  }
  function material(work) {
    const c = cards[work.card];
    const ticket = {id:101+work.card, title:c.title, theory:c.theory, java:c.java, task:c.task};
    const key = {theory:c.concept, expected:c.expected, why:c.why};
    const answers = [c.explanation, c.expected+(work.short ? "" : "\n"+c.reasoning), c.code]
      .map((text,i) => i < work.filled ? text : "");
    const points = [2,work.short ? 1.5 : 3,c.issue ? 3 : 5].map((n,i) => answers[i] ? n : 0);
    const reasons = ["Сравните объяснение студента с определением.",
      work.short ? "Вывод указан верно, но отсутствует объяснение." : "Указаны вывод и ход выполнения.",
      c.issue || "В демонстрационном решении учтены условия задачи."]
      .map((reason,i) => answers[i] ? reason : "Ответ не заполнен.");
    const auto = work.failed ? {error:"Демонстрация сбоя проверки Java. Повторите проверку или выставьте баллы вручную."}
      : {points, mark:mark(points), reasons};
    const reviewReasons = [];
    if (!work.manual) {
      if (work.failed) reviewReasons.push("Сбой проверки Java");
      if (work.filled < 3) reviewReasons.push("Есть пропуски");
      if (work.short && answers[1]) reviewReasons.push("Вывод без объяснения");
      if (c.issue && answers[2]) reviewReasons.push("Проверьте граничный случай");
    }
    return {ticket, key, answers, auto, reviewReasons};
  }

  window.createDemoExam = function createDemoExam(data) {
    const groups = data.groups.slice().sort((a,b) => a.name.localeCompare(b.name,"ru",{numeric:true}));
    // Generate local aliases from the showcase roster. No emails or account IDs in storage.
    const roster = groups.flatMap((group,g) => data.students.filter(s => s.group_id===group.id)
      .map((s,i) => ({login:"demo-"+(group.name.match(/\d+/)?.[0] || g+1)+"-"+String(i+1).padStart(2,"0"),
        profileName:s.full_name, group:group.name, g, i})));
    const names = new Map(roster.map(r => [r.login,r.profileName]));
    const signature = JSON.stringify(roster.map(r => [r.login,r.group,r.profileName]));
    function issue(row,started,card,swaps=0) {
      row.approved = true;
      return row.work = {id:row.number, examGroup:row.group, started, card:card%cards.length,
        deadline:started+duration-swaps*5*minute, swaps, extraMinutes:0, extensions:[],
        finished:null, forced:false, expired:false, filled:0, short:false, failed:false,
        gradeRev:0, manual:null, leaves:0, signal:"visible"};
    }
    function finishWork(w,at,forced=false,expired=false) {
      w.finished=at;
      w.forced=forced;
      w.expired=expired;
    }
    function initial() {
      const now = Math.floor(Date.now()/minute)*minute;
      const schedules = groups.slice(0,3).map((group,g) => {
        const startsAt = now - [1530,42,5][g]*minute;
        return {group:group.name, startsAt, endsAt:startsAt+duration, admissionReviewed:g<2,
          openedAt:g<2 ? startsAt+minute : null, closedAt:g===0 ? startsAt+duration : null};
      });
      const students = roster.map(({login,group,g,i},index) => {
        const row = {number:6001+index,login,group,approved:false,work:null};
        if (g===0) {
          const slot=schedules[0];
          const w=issue(row,slot.openedAt+i*15000,i,i===4 ? 1 : 0);
          w.filled=3;
          w.short=i===2;
          w.leaves=i===5 ? 2 : 0;
          finishWork(w,slot.openedAt+(75-i*4)*minute);
          if (i===1 || i===6) {
            const {points}=material(w).auto;
            w.manual={points,mark:mark(points),override:null,changedAt:slot.closedAt+minute,
              comment:i===1 ? "Верно найдены остаток и число полных полок." : "Проверь начальное значение на массиве из положительных чисел."};
            w.gradeRev=1;
          }
        } else if (g===1 && i<6) {
          const slot=schedules[1];
          const w=issue(row,slot.openedAt+i*minute,(i+2)%cards.length,i===2 ? 1 : 0);
          if (i<2) {
            w.filled=3;
            w.failed=i===1;
            finishWork(w,slot.openedAt+(37-i*3)*minute);
          } else {
            w.signal=i===2 ? "hidden" : i===3 ? "offline" : "visible";
            w.leaves=i===2 ? 3 : 0;
          }
        } else if(g===1 && i===6) row.approved=true;
        return row;
      });
      return {version:1, signature, students, schedules};
    }
    let db;
    try {
      const saved=JSON.parse(sessionStorage.getItem(storageKey));
      if(saved?.version===1 && saved.signature===signature &&
        Array.isArray(saved.students) && Array.isArray(saved.schedules)) db=saved;
    } catch { /* Storage unavailable: keep only this page's in-memory model. */ }
    const save=() => {
      try { sessionStorage.setItem(storageKey,JSON.stringify(db)); } catch {}
    };
    if (!db) { db=initial();save(); }
    const byId=id => db.students.find(r => r.work?.id===id)?.work;
    const slotFor=group => db.schedules.find(s => s.group===group);
    const members=group => db.students.filter(r => r.group===group);
    const waiting=group => members(group).filter(r => !r.work);
    function tick(now) {
      let changed=false;
      for(const row of db.students) {
        const w=row.work;
        if(!w || w.finished!=null) continue;
        const elapsed=Math.min(now,w.deadline)-w.started;
        const filled=elapsed>=((row.number%4)*8+34)*minute ? 3 : elapsed>=16*minute ? 2 : elapsed>=minute ? 1 : 0;
        if(filled>w.filled) { w.filled=filled;changed=true; }
        if(now>=w.deadline) { finishWork(w,w.deadline,false,true);changed=true; }
      }
      if(changed) save();
    }
    function desk(now) {
      const students=db.students.map(({login,group,approved,work:w}) => {
        const base={login,profileName:names.get(login),group,approved,id:null,examGroup:null,
          started:null,finished:null,ticket:null,deadline:null,swaps:0,extraMinutes:0,leaves:0,
          filled:0,graded:false,checking:false,reviewReasons:[],expired:false,forced:false};
        if(!w) return base;
        const done=w.finished!=null;
        const lastAt=done ? w.finished : Math.max(w.started,now-(w.signal==="offline" ? 35000 : 1000));
        return {...base,id:w.id,examGroup:w.examGroup,ticket:101+w.card,started:w.started,
          finished:w.finished,deadline:w.deadline,swaps:w.swaps,extraMinutes:w.extraMinutes,
          leaves:w.leaves,filled:w.filled,graded:!!w.manual,forced:w.forced,expired:w.expired,
          reviewReasons:done ? material(w).reviewReasons : [],lastAt,
          lastSave:done ? w.finished : Math.max(w.started,lastAt-4000),
          lastState:!done && w.signal==="hidden" ? "hidden" : "visible"};
      });
      return reply({now,scheduled:true,openedAt:null,closedAt:null,schedules:db.schedules,students});
    }
    function submission({work:w,login,group}) {
      const elapsed=w.finished-w.started;
      const hidden=Math.min(elapsed,w.leaves*8000);
      const unknown=w.signal==="offline" ? Math.min(elapsed-hidden,35000) : 0;
      const history=w.swaps ? [{at:w.started+2*minute,ticket:101+(w.card+1)%cards.length,answers:["","",""]}] : [];
      return {...material(w),id:w.id,owner:login,ownerGroup:group,examGroup:w.examGroup,
        started:w.started,finished:w.finished,deadline:w.deadline,forced:w.forced,expired:w.expired,
        extensions:w.extensions,extraMinutes:w.extraMinutes,swaps:w.swaps,history,leaves:w.leaves,
        hidden,unknown,visible:elapsed-hidden-unknown,gradeRev:w.gradeRev,manual:w.manual};
    }
    function grade(b,now) {
      const w=byId(b.id);
      if(!w || w.finished==null || b.rev!==w.gradeRev) return bad("Работа изменилась. Обновите журнал.");
      if(b.retry) {
        if(w.manual || !w.failed) return bad("Эта работа уже проверена.");
        // Retrying restores the built-in outcome. Demo jobs never enter a real queue.
        w.failed=false;
      } else {
        const {points,override,comment=""}=b;
        if(!Array.isArray(points) || points.length!==3 ||
          !points.every((v,i)=>Number.isFinite(v) && v>=0 && v<=[2,3,5][i] && Number.isInteger(v*2)) ||
          (override!=null && ![2,3,4,5].includes(override)) || typeof comment!=="string" || comment.length>2000)
          return bad("Проверьте баллы и комментарий.",400);
        w.manual={points,override:override??null,mark:override??mark(points),comment,changedAt:now};
      }
      w.gradeRev++;
      save();
      return reply({ok:true});
    }

    const open=(slot,now) => slot && slot.closedAt==null && now<slot.endsAt;
    return async function demoRequest(path,options={}) {
      if(options.signal?.aborted) throw options.signal.reason;
      const now=Date.now();
      tick(now);
      const method=(options.method || "GET").toUpperCase();
      if(method==="GET") {
        if(path==="/desk") return desk(now);
        if(path==="/state") return reply({attempts:db.students.filter(r=>r.work?.finished!=null).map(submission)});
        if(path==="/pending") return reply({job:null});
        return bad("В демонстрации нет такого раздела.",404);
      }
      if(method!=="POST") return bad("Эта операция недоступна в демонстрации.",405);
      let b;
      try { b=JSON.parse(options.body); } catch { return bad("Не удалось прочитать данные.",400); }
      if(!b || typeof b!=="object") return bad("Проверьте данные.",400);
      if(path==="/grade") return grade(b,now);
      const {group,startsAt,endsAt}=b;
      const slot=slotFor(group);
      switch(path) {
        case "/schedule": {
          if(typeof group!=="string" || !group.trim() || group.length>40 || group==="*" ||
             !Number.isSafeInteger(startsAt) || !Number.isSafeInteger(endsAt) ||
             endsAt-startsAt!==duration || endsAt<=now || endsAt>=253402300800000)
            return bad("Укажите группу и доступное время выдачи билетов.",400);
          if(slot?.openedAt!=null) return bad("Экзамен уже начат.");
          if(!slot && db.schedules.length>=5) return bad("В расписании уже пять групп.");
          if(!slot || startsAt!==slot.startsAt || endsAt!==slot.endsAt) {
            const next={group,startsAt,endsAt,openedAt:null,closedAt:null,admissionReviewed:false};
            if(slot) Object.assign(slot,next);
            else db.schedules.push(next);
            for(const r of waiting(group)) r.approved=false;
          }
          break;
        }
        case "/unschedule": {
          if(!slot || slot.openedAt!=null) return bad("Эту выдачу билетов уже нельзя отменить.");
          db.schedules=db.schedules.filter(s=>s!==slot);
          for(const r of waiting(group)) r.approved=false;
          break;
        }
        case "/admission": {
          if(!open(slot,now) || startsAt!==slot.startsAt || endsAt!==slot.endsAt)
            return bad("Расписание изменилось. Обновите список допуска.");
          const rows=waiting(group);
          if(!Array.isArray(b.roster) || b.roster.length!==rows.length)
            return bad("Состав группы изменился. Обновите список допуска.");
          const changes=new Map(b.roster.map(x=>[x?.login,x]));
          if(rows.some(r=>changes.get(r.login)?.approved!==r.approved || typeof changes.get(r.login)?.allow!=="boolean"))
            return bad("Допуск изменился. Сверьте список ещё раз.");
          for(const r of rows) {
            const allow=changes.get(r.login).allow;
            if(allow && !r.approved && slot.openedAt!=null) issue(r,now,r.number-6001);
            r.approved=allow;
          }
          slot.admissionReviewed=true;
          break;
        }
        case "/launch": {
          if(!open(slot,now) || slot.openedAt!=null || now<slot.startsAt)
            return bad("Запуск возможен только в назначенное время.");
          const ready=waiting(group).filter(r=>r.approved);
          if(!slot.admissionReviewed || !ready.length) return bad("Сначала сохраните допуск студентов.");
          slot.openedAt=now;
          // Simulate ticket pickup by the admitted demo students.
          for(const r of ready) issue(r,now,r.number-6001);
          break;
        }
        case "/finish": {
          if(!slot || slot.openedAt==null || slot.openedAt!==b.openedAt || slot.closedAt!=null)
            return bad("Проверьте состояние экзамена.");
          slot.closedAt=now;
          for(const {work} of members(group)) {
            if(work && work.finished==null) finishWork(work,now,true);
          }
          break;
        }
        case "/extend": {
          const w=byId(b.id);
          const {minutes,reason=""}=b;
          if(!w || w.finished!=null || w.deadline!==b.deadline) return bad("Попытка изменилась. Откройте её заново.");
          if(!Number.isInteger(minutes) || minutes<1 || minutes>90 || typeof reason!=="string" || reason.length>200)
            return bad("Укажите от 1 до 90 целых минут и краткую причину.",400);
          w.deadline+=minutes*minute;
          w.extraMinutes+=minutes;
          w.extensions.push({at:now,minutes,reason});
          break;
        }
        case "/group": {
          const row=db.students.find(r=>r.login===b.login);
          if(!row || row.work || row.group!==b.previous) return bad("Группа или статус студента уже изменились.");
          if(!open(slot,now) || group===row.group) return bad("Выберите другую группу с доступной выдачей.");
          row.group=group;
          row.approved=false;
          break;
        }
        default: return bad("Эта операция недоступна в демонстрации.",404);
      }
      save();
      return desk(now);
    };
  };
})();
