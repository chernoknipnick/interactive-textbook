import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import vm from "node:vm";
import {checkHours} from "./work/adaptive-range.mjs";

const checks=vm.runInNewContext(readFileSync(new URL("./static/checks.js", import.meta.url),"utf8")+"; javaChecks");
const classify=(evaluate,options={diagnoseRange:true})=>checks.check("lr2-range","",async (_code,input)=>({
  ok:true,output:evaluate(Number(input))
}),()=>{},options);

test("classifies only exclusions at the endpoints of the original interval",async()=>{
  for(const missed of [[10],[20],[10,20]]) {
    await assert.rejects(classify(x=>x>=10 && x<=20 && !missed.includes(x)?"IN":"OUT"),e=>
      checks.isAnswerError(e) && String(e.boundaries)===String(missed));
  }
  await classify(x=>x>=10 && x<=20?"IN":"OUT");
  for(const answer of [()=>"IN",()=>"OUT",()=>"bad",x=>x>10?"IN":"OUT"]) {
    await assert.rejects(classify(answer),e=>checks.isAnswerError(e) && !e.boundaries);
  }
  await assert.rejects(classify(x=>x>10 && x<=20?"IN":"OUT",{}),e=>!e.boundaries);
  await assert.rejects(classify(()=>{throw Error("runtime unavailable");}),e=>!checks.isAnswerError(e));
});

test("transfer exercise inspects both endpoints, inside, outside and exact console output",async()=>{
  const expression="hour >= 8 && hour <= 17";
  const output=["CLOSED","OPEN","OPEN","OPEN","CLOSED","CLOSED","OPEN","OPEN","CLOSED"];
  const verify=lines=>checkHours(expression,async source=>{
    assert.ok(source.includes("return ("+expression+");"));
    return {ok:true,output:lines.join("\n")};
  });
  assert.equal((await verify(output)).outcome,"passed");
  for(const idx of [0,1,2,3,4,8]) {
    const wrong=output.slice();
    wrong[idx]=wrong[idx]==="OPEN"?"CLOSED":"OPEN";
    const reply=await verify(wrong);
    assert.equal(reply.passed,false);
    assert.equal(reply.outcome,"wrong_output");
    assert.equal(reply.actual,wrong[idx]);
    assert.equal(reply.hour,[7,8,12,17,18,0,9,16,23][idx]);
  }
  assert.equal((await verify([...output,"extra"])).passed,false);
  const invalid=await checkHours("bad Java",async()=>({ok:false,output:"Main.java:3: error: cannot find symbol"}));
  assert.equal(invalid.outcome,"compile_error");
  assert.equal((await verify(["debug"])).actual,undefined);
  await assert.rejects(checkHours(expression,async()=>{throw Error("runtime unavailable");}));
});
