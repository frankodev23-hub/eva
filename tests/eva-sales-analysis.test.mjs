import assert from "node:assert/strict";
import test from "node:test";
import { strFromU8, unzipSync } from "fflate";
import { comparisonRange, difference, drillPeriod, intervalDays, previousWindow, rankAnalysis, trendSeries, trendWindow } from "../app/sales-analysis.ts";
import { chartCsv, chartWorkbook } from "../app/sales-chart-export.ts";

test("monthly and annual views use the correct grain and exclude future intervals", () => {
  assert.deepEqual(trendWindow("monthly","2026-11-20","2026-12-10","2026-12-14"),{
    start:"2026-12-01",end:"2026-12-14",daily:true,eligible:true,
  });
  assert.deepEqual(trendWindow("annual","2026-05-01","2026-12-14","2026-12-14"),{
    start:"2026-01-01",end:"2026-12-14",daily:false,eligible:true,
  });
  assert.equal(trendWindow("daily","2024-01-01","2026-12-14","2026-12-14").eligible,false);
  const rows=[{period:"2026-10-01",cents:"0",invoices:0},{period:"2026-12-01",cents:"1252",invoices:2}];
  assert.deepEqual(trendSeries(rows,"annual","2026-10-01","2026-12-14","cents"),[
    {label:"2026-10",value:0},{label:"2026-11",value:null},{label:"2026-12",value:1252},
  ]);
  assert.deepEqual(trendSeries(rows,"quarterly","2026-10-01","2026-12-14","invoices"),[{label:"2026-T4",value:2}]);
  assert.deepEqual(drillPeriod("annual","2024-02"),{start:"2024-02-01",end:"2024-02-29",mode:"monthly"});
  assert.deepEqual(drillPeriod("semiannual","2026-S2"),{start:"2026-07-01",end:"2026-12-31",mode:"daily"});
});

test("comparison dates and ranking do not replace unknown values or divide by zero", () => {
  assert.deepEqual(previousWindow("2026-01-01","2026-01-03"),{start:"2025-12-29",end:"2025-12-31"});
  assert.deepEqual(difference(5,0),{absolute:5,percent:null});
  assert.deepEqual(difference(null,5),{absolute:null,percent:null});
  assert.deepEqual(rankAnalysis([{label:"A",value:7},{label:"B",value:2},{label:"C",value:3}],"","desc",1,"Otros"),
    [{label:"A",value:7},{label:"Otros",value:5}]);
  assert.deepEqual(rankAnalysis([{label:"A",value:7},{label:"B",value:null}],"","desc",1,"Otros"),[{label:"A",value:7}]);
});

test("comparison selects explicit consecutive, calendar and custom dates", () => {
  assert.deepEqual(comparisonRange("previous","2026-12-01","2026-12-14"),{start:"2026-11-17",end:"2026-11-30"});
  assert.deepEqual(comparisonRange("last-month","2026-03-01","2026-03-31"),{start:"2026-02-01",end:"2026-02-28"});
  assert.deepEqual(comparisonRange("last-year","2024-02-01","2024-02-29"),{start:"2023-02-01",end:"2023-02-28"});
  const full=comparisonRange("full-month","2026-12-03","2026-12-14");
  assert.deepEqual(full,{start:"2026-11-01",end:"2026-11-30"});
  assert.equal(intervalDays(full),30);
  assert.deepEqual(comparisonRange("full-year","2026-12-01","2026-12-14"),{start:"2025-01-01",end:"2025-12-31"});
  assert.deepEqual(comparisonRange("custom","2026-12-01","2026-12-14",{start:"2026-10-05",end:"2026-10-08"}),{start:"2026-10-05",end:"2026-10-08"});
  assert.equal(comparisonRange("none","2026-12-01","2026-12-14"),undefined);
});

test("CSV prevents formulas and XLSX retains numeric values in separate sheets", async () => {
  const data={title:"Ventas & créditos",metric:"Importe",scale:100,rows:[{label:"=PRUEBA",value:1205},{label:"Desconocido",value:null}],format:String};
  assert.match(chartCsv(data,"2026-12-14"),/"'=PRUEBA",12\.05/);
  assert.match(chartCsv(data,"2026-12-14"),/"Desconocido",""/);
  const files=unzipSync(await chartWorkbook([data,{...data,title:"Otro grupo"}],"2026-12-14"));
  assert.match(strFromU8(files["xl/workbook.xml"]),/Ventas &amp; créditos/);
  assert.match(strFromU8(files["xl/worksheets/sheet1.xml"]),/<c r="B7"><v>12\.05<\/v><\/c>/);
  assert.doesNotMatch(strFromU8(files["xl/worksheets/sheet1.xml"]),/<f>/);
  assert.ok(files["xl/worksheets/sheet2.xml"]);
});
