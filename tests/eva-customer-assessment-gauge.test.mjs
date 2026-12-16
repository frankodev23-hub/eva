import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {test} from "node:test";
import {pathToFileURL} from "node:url";
import {createRequire} from "node:module";
import React from "react";
import {renderToStaticMarkup} from "react-dom/server";
import ts from "typescript";
import {observedDebtAging} from "../app/financial-exposure.ts";

const resolve=createRequire(import.meta.url);
const jsxRuntime=pathToFileURL(resolve.resolve("react/jsx-runtime")).href;
const component=await readFile(new URL("../app/customer-assessment-gauge.tsx",import.meta.url),"utf8");
const {outputText}=ts.transpileModule(component,{compilerOptions:{module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}});
const {ScoreGauge,AssessmentHistory}=await import("data:text/javascript;base64,"+Buffer.from(outputText.replaceAll('"react/jsx-runtime"',JSON.stringify(jsxRuntime)).replace(/import styles from .*?;/, "const styles=new Proxy({}, {get:(_,key)=>key});")).toString("base64"));

test("gauge distinguishes a real zero from a missing score and shows policy boundaries",()=>{
  const bands=[[90,"Excellent","excellent"],[75,"Healthy","healthy"],[60,"Stable","stable"],[40,"Watch","watch"],[20,"High","high"],[0,"Critical","critical"]];
  const render=score=>renderToStaticMarkup(React.createElement(ScoreGauge,{score,bands,label:"Financial health"}));
  assert.match(render(null),/aria-label="Financial health"/);
  assert.doesNotMatch(render(null),/<line|stroke-dasharray/);
  assert.match(render(0),/Critical/);
  assert.match(render(0),/<line/);
  assert.match(render(75),/Healthy/);
  assert.equal((render(75).match(/stroke-dasharray/g)??[]).length,6);
});

test("history with a single snapshot emits a point and no fabricated trend",()=>{
  const html=renderToStaticMarkup(React.createElement(AssessmentHistory,{label:"History",values:[{day:"2026-12-16",score:43}]}));
  assert.match(html,/<circle/);
  assert.doesNotMatch(html,/<polyline/);
});

test("aging preserves unknown maturity and refuses totals that do not reconcile",()=>{
  const observed={fresh:true,open:653.84,overdue:null,missing_due:1,age:null,documents:1,period_end:"2026-12-16"};
  assert.equal(observedDebtAging({...observed,aging:[0,0,0,0,0,0,653.84]})?.at(-1)?.amount,653.84);
  assert.equal(observedDebtAging({...observed,aging:[0,0,0,0,0,0,653.83]}),null);
});
