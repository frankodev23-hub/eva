import assert from "node:assert/strict";
import {test} from "node:test";
import {financialExposure} from "../app/financial-exposure.ts";

const observation={fresh:true,open:100.11,overdue:25.10,missing_due:0,age:42.15,documents:1,period_end:"2026-12-15",reliability:"reconciled"};

test("one verifiable invoice exposes balances, aging and origin independently of a score",()=>{
  const result=financialExposure(observation);
  assert.deepEqual(result,{open:100.11,current:75.01,overdue:25.10,overduePercent:25.07,
    age:42.2,documents:1,reference:"2026-12-15",source:"Conciliada"});
});

test("missing maturity, stale evidence and zero balances preserve unknowns",()=>{
  assert.equal(financialExposure({...observation,missing_due:1}).current,null);
  assert.equal(financialExposure({...observation,missing_due:1}).overdue,null);
  assert.equal(financialExposure({...observation,fresh:false}),null);
  assert.equal(financialExposure({...observation,open:0,overdue:0}).overduePercent,null);
  assert.equal(financialExposure({...observation,open:100,overdue:101}).current,null);
});
