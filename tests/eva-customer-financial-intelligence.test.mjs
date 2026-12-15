import assert from "node:assert/strict";
import {test} from "node:test";
import {commercialBand,commercialProposal,evaluateCommercial,financialChanges,financialPolicyV2Draft,matrixSegment,permitsFinancialRating,previewNewCommercial,stageFinancialAlerts,verifiedReconciliation} from "../app/customer-financial-intelligence.ts";

const signals={coveredDays:365,sameScope:true,comparablePeriods:true,yearMinor:100000n,cohortP90Minor:200000n,
 cohortSalesMinor:1000000n,targetShareBps:2000,invoices:12,frequencyTarget:24,activeMonths:6,tenureDays:365,
 recent90Minor:20000n,priorYear90Minor:20000n,preceding90Minor:20000n,daysSincePurchase:90};

test("Commercial has eight independent factors and an unapproved policy publishes no score",()=>{
 const result=evaluateCommercial(signals);
 assert.equal(result.preview,50);
 assert.equal(result.score,null);
 assert.equal(result.coverage,100);
 assert.equal(evaluateCommercial(signals,{...commercialProposal,approved:true}).score,50);
 assert.equal(evaluateCommercial({...signals,comparablePeriods:false}).preview,null);
 assert.equal(evaluateCommercial({...signals,coveredDays:364}).preview,null);
 assert.equal(evaluateCommercial({...signals,tenureDays:364}).preview,null);
 assert.equal(evaluateCommercial({...signals,cohortSalesMinor:1n}).factors.share,null);
 assert.throws(()=>evaluateCommercial(signals,{...commercialProposal,weights:{...commercialProposal.weights,volume:99}}),/inválida/);
});

test("changes require equivalent customer, scope, coverage, reliability, dates and policy",()=>{
 const a={companyId:"one",customerId:"234",evaluatedOn:"2026-12-10",periodDays:365,scopeKey:"nj",
  policyVersion:"v1",reliability:"certified",coverage:35,factorKeys:["aging","overdue"],factors:{aging:75,overdue:80},
  score:78,overdueMinor:5000n,verifiedIncidentIds:["existing"]};
 const b={...a,evaluatedOn:"2026-12-14",score:62,overdueMinor:9200n,verifiedIncidentIds:["existing","new"]};
 assert.deepEqual(financialChanges(a,b,10,3000n),["deterioro","deuda vencida","incidencia verificada"]);
 assert.deepEqual(financialChanges(a,{...b,evaluatedOn:a.evaluatedOn},10,3000n),[]);
 for(const mismatch of [{scopeKey:"ny"},{policyVersion:"v2"},{coverage:30},{reliability:"reconciled"},{factorKeys:["aging"]},{companyId:"two"}]){
  assert.deepEqual(financialChanges(a,{...b,...mismatch},10,3000n),[]);
 }
});
test("the matrix requires both independent values",()=>{
 assert.equal(matrixSegment(90,91),"Estratégico saludable");
 assert.equal(matrixSegment(90,40),"Estratégico en riesgo");
 assert.equal(matrixSegment(40,70),"Seguimiento");
 assert.equal(matrixSegment(90,null),null);
});
test("new customers use only the observed window and publish no permanent score",()=>{
 const input={coveredDays:102,accountDays:102,completeObservedWindow:true,sameScope:true,invoices:6,
  activeMonths:3,observableMonths:4,daysSincePurchase:10,salesMinor:200000n,cohortP90Minor:400000n,cohortSalesMinor:50000000n};
 const result=previewNewCommercial(input);
 assert.equal(result.status,"provisional");
 assert.equal(result.coverage,75);
 assert.equal(result.score,null);
 assert.equal(result.factors.volume,50);
 assert.equal(result.factors.frequency,25);
 assert.equal(result.factors.continuity,75);
 assert.equal(commercialBand(result.preview)?.[1],"En desarrollo");
 for(const missing of [{completeObservedWindow:false},{sameScope:false},{accountDays:150},{invoices:4},
  {cohortP90Minor:null},{daysSincePurchase:105},{activeMonths:2}]){
  assert.equal(previewNewCommercial({...input,...missing}).preview,null);
 }
});

test("commercial classes use their own thresholds, including unavailable scores",()=>{
 for(const [score,label] of [[100,"Estratégico"],[89,"Alto valor comercial"],[74,"Consolidado"],
  [59,"En desarrollo"],[39,"Baja actividad"],[19,"Actividad reducida"]]){
  assert.equal(commercialBand(score)?.[1],label);
 }
 for(const invalid of [null,NaN,101,-1])assert.equal(commercialBand(invalid),null);
});
test("reconciliation alone cannot enable a financial score or lower the installed coverage minimum",()=>{
 const proof={runId:"same",publicationRunId:"same",detailKeysAndAmountsMatch:true,controlsStableAndReconciled:true,
  uniqueKeysAndSourceTotalVerified:true,baseCurrencyAndMonetaryBasisVerified:true,noUnexplainedAbsencesOrChanges:true};
 const evidence={reliability:"reconciled",documents:5,coverage:35,fresh:true,originalDueDatesVerified:true,
  reconciliationVerified:verifiedReconciliation(proof)};
 const policy={approved:true,allowReconciledProvisional:false,minimumDocuments:5,minimumCoverage:35};
 assert.equal(permitsFinancialRating(evidence,policy),false);
 assert.equal(permitsFinancialRating(evidence,{...policy,allowReconciledProvisional:true,approved:false}),false);
 assert.equal(permitsFinancialRating(evidence,{...policy,allowReconciledProvisional:true,minimumCoverage:30}),false);
 assert.equal(permitsFinancialRating(evidence,{...policy,allowReconciledProvisional:true}),true);
 assert.equal(permitsFinancialRating({...evidence,reliability:"provisional"},{...policy,allowReconciledProvisional:true}),false);
 assert.equal(permitsFinancialRating(evidence,financialPolicyV2Draft),false);
 for(const mismatch of [{publicationRunId:"different"},{uniqueKeysAndSourceTotalVerified:false},
  {baseCurrencyAndMonetaryBasisVerified:false},{noUnexplainedAbsencesOrChanges:false}]){
  assert.equal(permitsFinancialRating({...evidence,reconciliationVerified:verifiedReconciliation({...proof,...mismatch})},
   {...policy,allowReconciledProvisional:true}),false);
 }
});

test("local alerts exclude Driver and foreign scopes and stage idempotent events",()=>{
 const a={companyId:"one",customerId:"customer",evaluatedOn:"2026-12-10",periodDays:365,scopeKey:"nj",
  policyVersion:"v2",reliability:"reconciled",coverage:35,factorKeys:["aging"],factors:{aging:75},
  score:78,overdueMinor:5000n,verifiedIncidentIds:[],sourceRunId:"earlier"};
 const b={...a,evaluatedOn:"2026-12-14",score:60,sourceRunId:"later"};
 const grant={userId:"seller",role:"seller",companyId:"one",scopeKey:"nj",customerId:"customer"};
 const grants=[grant,grant,{...grant,role:"driver",userId:"driver"},{...grant,scopeKey:"ny",userId:"other-location"},
  {...grant,companyId:"two",userId:"other-company"},{...grant,customerId:"other",userId:"other-seller"}];
 const thresholds={points:10,overdueMinor:3000n};
 const events=stageFinancialAlerts(a,b,grants,new Set(),thresholds);
 assert.equal(events.length,1);
 assert.equal(events[0].userId,"seller");
 assert.deepEqual(stageFinancialAlerts(a,b,grants,new Set([events[0].key]),thresholds),[]);
 assert.deepEqual(stageFinancialAlerts(a,{...b,sourceRunId:a.sourceRunId},grants,new Set(),thresholds),[]);
});
