/* Each check runs the student's current Main.java with the stated input. */
"use strict";
const javaChecks = (() => {
  class AnswerError extends Error {}
  const tests = {
    "lr1-logic": [["","true\nfalse"]],
    "lr1-bits": [["","12\n45\n33\n104"]],
    "lr2-range": [["10","IN"],["9","OUT"],["20","IN"],["21","OUT"],["15","IN"]],
    "lr2-temperature": [["-1","ICE"],["0","COLD"],["24","COLD"],["25","WARM"],["35","WARM"],["36","HOT"]],
    "lr2-week": [["1","Пн"],["2","Вт"],["3","Ср"],["4","Чт"],["5","Пт"],["6","Сб"],["7","Вс"],["0","ERROR"]],
    "lr2-sum": [["1","1\n0"],["4","10\n2"],["5","15\n2"]],
    "lr2-reverse": [["1203","3021"],["7","7"],["120","21"],["4032","2304"]],
    "temperature": [["-5","Мороз"],["0","Без мороза"],["8","Без мороза"]]
  };
  function outputsMatch(id, output, expected) {
    if(id==="lr1-int") return /^[+-]?\d+$/.test(output) && Number.isInteger(Number(output)) && Number(output)!==7;
    if(id==="lr1-types") return output.split("\n").length===8;
    if(id==="lr1-arithmetic") {
      const [rem,quot,inc,dec,...extra]=output.split("\n");
      return rem==="1" && quot==="6" && /^[+-]?\d+$/.test(inc) && /^[+-]?\d+$/.test(dec) && Number(inc)===Number(dec)+1 && !extra.length;
    }
    return output===expected;
  }
  function cases(id, source) {
    if(id==="lr1-int") return [["","одно целое число, отличное от 7"]];
    if(id==="lr1-types") return [["","восемь строк со значениями"]];
    if(id==="lr1-arithmetic") return [["","1, 6, затем значения после ++ и -- на отдельных строках"]];
    if(id==="lr1-even") {
      // The exercise asks for one number in the source, tested with two values.
      const m=/\bint\s+(\w+)\s*=\s*(-?\d+)\s*;/.exec(source);
      if(!m) throw new AnswerError("Для проверки оставьте целое число в объявлении int number = 12; или измените его значение.");
      const at=m.index+m[0].lastIndexOf(m[2]);
      return [[12,"true"],[13,"false"]].map(([value,expected])=>["",expected,{at,length:m[2].length,value:String(value)}]);
    }
    return tests[id];
  }
  const required = {
    "lr1-int":[[/\bint\s+[\p{L}_$]/u,"Объявите целую переменную типа int."]],
    "lr1-types":["byte","short","int","long","float","double","char","boolean"].map(t=>[new RegExp("\\b"+t+"\\s+[\\p{L}_$]","u"),"Добавьте переменную типа "+t+"."]),
    "lr1-arithmetic":[[/%/,"Найдите остаток через %."],[/\//,"Вычислите целую часть с помощью /."],[/\+\+/,"Примените ++."],[/--/,"Примените --."]],
    "lr1-logic":[[/&&/,"Соедините условия через &&."],[/%/,"Проверьте делимость через %."]],
    "lr1-bits":[[/&/,"Используйте побитовое И."],[/\|/,"Добавьте побитовое ИЛИ."],[/\^/,"Добавьте XOR."],[/<</,"Сдвиньте 13 влево."]],
    "lr1-even":[[/[&|^~]|<<|>>/,"Проверьте чётность побитовой операцией."]],
    "lr2-week":[[/\bswitch\b/,"Разберите номер дня через switch."]],
    "lr2-sum":[[/\bfor\b/,"Обойдите числа циклом for."]],
    "lr2-reverse":[[/\bwhile\b/,"Разберите число циклом while."]]
  };
  // Substitute just the initializer in a temporary test copy so hard-coded output
  // cannot pass the two introductory exercises. The stored Main.java stays intact.
  async function checkVariables(id,code,source,execute) {
    const probes=id==="lr1-int" ? {int:["194","194"]} : {
      byte:["73","73"],short:["1790","1790"],int:["194","194"],long:["65800L","65800"],
      float:["1.25f","1.25"],double:["6.75","6.75"],char:["'Q'","Q"],boolean:["false","false"]
    };
    const changes=[];
    for(const [type,[literal]] of Object.entries(probes)) {
      const match=new RegExp("\\b"+type+"\\s+[\\p{L}_$][\\p{L}\\p{N}_$]*\\s*=","u").exec(source);
      if(!match) continue; // Separate declaration and assignment is also valid Java.
      const start=match.index+match[0].length;
      const end=source.indexOf(";",start);
      if(end<0 || source.slice(start,end).includes(",")) continue;
      changes.push({start,end,literal,type});
    }
    if(changes.length!==Object.keys(probes).length) return;
    let sample=code;
    for(const {start,end,literal} of changes.sort((a,b)=>b.start-a.start)) sample=sample.slice(0,start)+literal+sample.slice(end);
    const result=await execute(sample,"");
    const actual=result.output.trim().split(/\r?\n/).map(x=>x.trim()).sort();
    const expected=Object.values(probes).map(pair=>pair[1]).sort();
    if(!result.ok) throw new Error("Не удалось выполнить проверку с заменой значений. Повторите проверку.");
    if(JSON.stringify(actual)!==JSON.stringify(expected))
      throw new AnswerError("Выведите значения самих переменных через println. Если значение переменной поменять, должен измениться и вывод.");
  }
  async function check(id,code,execute,progress,{diagnoseRange=false}={}) {
    // Preserve positions for the even/odd literal substitution.
    const source=code.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g,s=>" ".repeat(s.length));
    for(const [pattern,message] of required[id] || []) if(!pattern.test(source)) throw new AnswerError(message);
    const suite=cases(id,source);
    if(!suite) throw Error("Для этого задания проверка ещё не готова.");
    const excludedBoundaries=[];
    let firstBoundaryError;
    for(const [i,[input,expected,replace]] of suite.entries()) {
      progress("Проверяем пример "+(i+1)+" из "+suite.length+"…");
      const sample=replace ? code.slice(0,replace.at)+replace.value+code.slice(replace.at+replace.length) : code;
      const result=await execute(sample,input);
      if(!result.ok) throw new AnswerError(result.output || "Программа завершилась с ошибкой.");
      const out=result.output.replace(/\r\n?/g,"\n").trim().split("\n").map(line=>line.trim()).join("\n");
      if(!outputsMatch(id,out,expected)) {
        const label=replace ? "Число в коде: "+replace.value+"\n" : input ? "Ввод: "+input+"\n" : "";
        const error=new AnswerError(label+"Ожидалось: "+expected+"\nПолучилось: "+(out||"(пустой вывод)"));
        if(diagnoseRange && id==="lr2-range" && (input==="10" || input==="20") && out==="OUT") {
          // A boundary diagnosis also requires correct answers inside the range and on both sides.
          firstBoundaryError??=error;
          excludedBoundaries.push(Number(input));
          continue;
        }
        throw error;
      }
    }
    if(firstBoundaryError) {
      firstBoundaryError.boundaries=excludedBoundaries;
      throw firstBoundaryError;
    }
    if(id==="lr1-int" || id==="lr1-types") {
      progress("Проверяем, меняется ли вывод вместе с переменными…");
      await checkVariables(id,code,source,execute);
    }
  }
  return {check, isAnswerError:error=>error instanceof AnswerError};
})();
