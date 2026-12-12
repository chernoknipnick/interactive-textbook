// Synthetic teacher journal. No Supabase client, storage or real student records.
(() => {
  "use strict";
  const day = 86400000;
  const today = Math.floor(Date.now() / day) * day;
  const iso = ms => new Date(ms).toISOString();
  const decisions = new Map();
  const methods = new Set([
    "textbook_java_submissions", "textbook_java_submission", "textbook_java_routes",
    "textbook_java_route_decision", "textbook_java_learning"
  ]);
  function fail(message, code) {
    throw Object.assign(new Error(message), {code});
  }

  // Replay uses Unicode character offsets. Derive the final source from the
  // same edits as the timeline, including the original incorrect comparisons.
  function recording(id, exercise, started, body) {
    const scanner = exercise === "lr2-range";
    const starter = (scanner ? "import java.util.Scanner;\n\n" : "") +
      "public class Main {\n    public static void main(String[] args) {\n" +
      (scanner ? "        Scanner input = new Scanner(System.in);\n" : "") +
      body.split("\n").map(line => "        " + line + "\n").join("") + "    }\n}\n";
    let ms = 0, code = starter;
    const events = [];
    function add(delay, kind, fields) {
      ms += delay;
      events.push({ms, kind, ...fields});
    }
    function replace(delay, old, text, kind = "edit") {
      const at = code.indexOf(old);
      if (at < 0) throw Error("Invalid demo edit");
      let head = 0, tail = 0;
      const common = Math.min(old.length, text.length);
      while (head < common && old[head] === text[head]) head++;
      while (head + tail < common && old.at(-1 - tail) === text.at(-1 - tail)) tail++;
      add(delay, kind, {
        at:at + head, drop:old.length - head - tail, text:text.slice(head, text.length - tail)
      });
      code = code.slice(0, at) + text + code.slice(at + old.length);
    }
    function run(input, output) {
      add(1700, "run", {input});
      add(960, "result", {ok:true, output});
    }
    function finish() {
      add(3200, "result", {ok:true, checked:true, output:"Все проверки задания пройдены."});
      const submitted = started + ms + 1850;
      return {id, exercise, starter, code, started, submitted, events, received_at:iso(submitted + 420)};
    }
    return {add, replace, run, finish};
  }

  function variable(id, started, number) {
    const work = recording(id, "lr1-int", started, "int value = 7;\nSystem.out.println(value);");
    work.run("", "7");
    work.add(2400, "hint", {number:1});
    work.replace(2600, "7", String(number));
    work.run("", String(number));
    return work.finish();
  }

  function logic(id, started) {
    const work = recording(id, "lr1-logic", started, "int x = 15;\n// Запишите две проверки внутри println(...).");
    const line = "System.out.println(x >= 10 && x <= 20);";
    work.replace(3100, "// Запишите две проверки внутри println(...).", "System.out.println();");
    work.replace(2200, "();", "(x >= 10);");
    work.replace(1650, "10);", "10 && x <= 20);");
    work.add(1800, "copy", {count:line.length});
    work.replace(630, line, line + "\n        ");
    work.replace(500, "\n        \n", "\n        " + line + "\n", "paste");
    work.replace(3100, line + "\n    }", "System.out.println(x % 2 == 0 || x % 3 == 0);\n    }");
    work.run("", "true\ntrue");
    work.add(2200, "result", {ok:false, checked:true, output:"Ожидалось: true\nfalse\nПолучилось: true\ntrue"});
    work.add(1900, "hint", {number:1});
    work.replace(2400, "||", "&&");
    work.run("", "true\nfalse");
    return work.finish();
  }

  function range(id, started, edges, checks) {
    const work = recording(id, "lr2-range", started, "int x = input.nextInt();\n// Добавьте if и else.");
    const lower = edges.includes(10) ? ">" : ">=";
    const upper = edges.includes(20) ? "<" : "<=";
    work.replace(1800, "// Добавьте if и else.", "if () {}");
    work.replace(1250, "if ()", "if (x " + lower + " 10)");
    work.replace(1570, "10)", "10 && x " + upper + " 20)");
    work.replace(2230, "{}", '{\n            System.out.println("IN");\n        }');
    work.replace(2420, "        }\n    }", '        } else {\n            System.out.println("OUT");\n        }\n    }');
    work.run("15", "IN");
    work.run(String(edges[0]), "OUT");
    work.add(3900, "result", {ok:false, checked:true, output:edges.includes(10)
      ? "Проверь свой прогноз для числа 10 в блоке «Твой маршрут по ЛР2»."
      : "Ввод: 20\nОжидалось: IN\nПолучилось: OUT"});
    work.add(7500 + 8500 * checks, "hint", {number:1});
    if (edges.includes(10)) work.replace(2700, "> 10", ">= 10");
    if (edges.includes(20)) work.replace(2100, "< 20", "<= 20");
    work.run("10", "IN");
    work.run("20", "IN");
    work.run("21", "OUT");
    return work.finish();
  }

  // The two observations use the same attempt IDs as the routes and replays.
  // Repeat questions use an exclusive upper bound, unlike the coding task.
  function observation(id, first, profile, recent) {
    const transfer = recent ? (profile === 2 ? "unsure" : "outside") :
      ["inside", "outside", "unsure", "outside", "inside"][profile];
    const recheck = transfer === "outside" ? null : profile === 4 ? "outside" : "inside";
    const stretch = transfer !== "outside" ? null : profile === 3 ? "zero-and-5" : "minus1-and-5";
    const due = first + 7 * day;
    const status = due > today ? "waiting" : recent && profile === 3 ? "ready" : "completed";
    const complete = status === "completed";
    const low = 1 + profile, high = low + (recent ? 3 : 2);
    const discount = 50 + profile * 5, regular = discount + (recent ? 45 : 30);
    const answer = complete ? (profile === 1 || (!recent && profile === 4) ? discount : regular) : null;
    const activity = recent ? "Аренда шкафчика" : "Прокат велосипеда";
    const barrier = profile === 2 ? "editor" : profile === 4 && !recent ? "navigation" : null;
    return {
      id, demo_example:null, weekly_example:false, transfer, transfer_correct:transfer === "outside",
      transfer_at:iso(first), recheck, recheck_correct:recheck === null ? null : recheck === "inside",
      stretch, stretch_correct:stretch === null ? null : stretch === "minus1-and-5",
      clarity:transfer === "outside" ? "clear" : profile === 4 ? "lost" : "unsure",
      ease:barrier ? "hard" : "easy", barrier,
      pace:transfer !== "outside" ? "support" : profile === 0 || profile === 3 ? "challenge" : "fits",
      delayed_status:status, delayed_due_at:iso(due),
      delayed_at:complete ? iso(due + (20 + 17 * profile) * 60000) : null,
      delayed_prompt:status === "waiting" ? null :
        `${activity}. Если длительность заказа в часах удовлетворяет условию ${low} ≤ h < ${high}, заказ стоит ${discount} ₽, иначе — ${regular} ₽. Сколько рублей стоит заказ ровно на ${high} ч?`,
      delayed_answer:answer, delayed_correct:complete ? answer === regular : null
    };
  }

  function examples(student, index, position) {
    const profile = position % 5;
    const start = days => today - days * day + (480 + 7 * (index % 25)) * 60000;
    const attempt = slot => (0xda000000 + index * 16 + slot).toString(16) + "-0000-4000-8000-000000000001";
    const routes = [], observations = [], works = [];
    function addCase(slot, days, edges, prediction, checks, status) {
      const id = attempt(slot), started = start(days), submitted = status === "passed";
      const difficulty = status === "retry" || checks > 1;
      const route = {
        id, source:"lr2-range", skill:"inclusive-integer-range", rule_version:2, followup:"opening-hours",
        boundaries:edges, prediction, hint_branch:prediction === null ? null : prediction ? "code" : "interval",
        actual:"OUT", expected:"IN", status, checks, submitted, demo_example:null,
        last_difficulty:!difficulty ? null : profile === 2 ? {outcome:"compile_error"} :
          {outcome:"wrong_output", hour:17, expected:"OPEN", actual:"CLOSED"},
        decision:"practice", reason:null, updated_at:iso(started + 26000 + 8500 * checks),
        ...decisions.get(JSON.stringify([student.group_id, student.user_id, id]))
      };
      routes.push(route);
      if (submitted) works.push(range(id, started, edges, checks));
      if (status !== "offered") observations.push(observation(id, started + 180000, profile, slot === 4));
    }
    works.push(variable(attempt(1), start(24), 12 + index), logic(attempt(2), start(22)));
    addCase(3, 18, profile === 3 ? [20] : [10, 20], profile === 3 ? null : profile === 1, 2 + profile % 2, "passed");
    if (profile === 1) addCase(4, 3, [20], null, 2, "retry");
    else if (profile === 4) addCase(4, 2, [10], null, 0, "offered");
    else addCase(4, profile === 2 ? 4 : 9, [10], profile !== 2, profile === 2 ? 2 : 1, "passed");
    routes.sort((a,b) => b.updated_at.localeCompare(a.updated_at));
    works.sort((a,b) => b.received_at.localeCompare(a.received_at));
    return {routes, works, observations};
  }

  window.demoLabs = (name, args = {}, data) => {
    if (!methods.has(name)) return undefined;
    const {p_group:group, p_student:student} = args;
    const deny = () => fail("JOURNAL_ACCESS_DENIED", "42501");
    if (!group || !data?.groups?.some(g => g.id === group) || !Array.isArray(data.students)) deny();
    const members = data.students.filter(s => s.group_id === group);
    const position = members.findIndex(s => s.user_id === student);
    if (position < 0 && (name !== "textbook_java_learning" || student != null)) deny();
    const sample = person => examples(person, data.students.indexOf(person), members.indexOf(person));
    if (name === "textbook_java_learning") {
      return (student == null ? members : [members[position]]).map(person => ({
        student_id:person.user_id, name:person.full_name, observations:sample(person).observations
      })).sort((a,b) => a.name.localeCompare(b.name, "ru"));
    }
    const {routes, works} = sample(members[position]);
    if (name === "textbook_java_submissions") {
      const {p_lab:lab, p_offset:offset = 0} = args;
      if (![1,2].includes(lab) || !Number.isInteger(offset) || offset < 0) fail("INVALID_JOURNAL_FILTER", "PT400");
      return works.filter(w => w.exercise.startsWith("lr" + lab + "-")).slice(offset, offset + 25)
        .map(({id, exercise, started, submitted, received_at, events}) =>
          ({id, exercise, started, submitted, received_at, event_count:events.length}));
    }
    if (name === "textbook_java_submission") {
      return works.find(w => w.id === args.p_attempt) || fail("JAVA_SUBMISSION_NOT_FOUND", "PT404");
    }
    if (name === "textbook_java_routes") return routes;
    const route = routes.find(r => r.id === args.p_route);
    if (!route) fail("ROUTE_NOT_FOUND", "PT404");
    const decision = args.p_decision, reason = typeof args.p_reason === "string" ? args.p_reason.trim() : "";
    if (!["practice", "retry_original", "continue"].includes(decision) || !reason || Array.from(reason).length > 500)
      fail("INVALID_DECISION", "PT400");
    if (route.decision !== decision || route.reason !== reason) {
      const edit = {decision, reason, updated_at:iso(Date.now())};
      decisions.set(JSON.stringify([group, student, route.id]), edit);
      Object.assign(route, edit);
    }
    return route;
  };
})();
