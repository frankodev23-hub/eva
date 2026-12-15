import assert from "node:assert/strict";
import {test} from "node:test";
import {strFromU8,unzipSync} from "fflate";
import {filterMatrixPoints,matrixExportRows,unknownFinancialRisk} from "../app/customer-financial-intelligence.ts";
import {tableWorkbook} from "../app/sales-chart-export.ts";

test("commercial XLSX matches the filtered view across pages and leaves unknown financial scores empty",async()=>{
  const authorized=Array.from({length:31},(_,index)=>({
    id:String(index),name:`Cliente ${index}`,commercial:66+index%10,score:index%2===0?null:70,
  }));
  const page=filterMatrixPoints(authorized.slice(0,25),unknownFinancialRisk);
  const rows=matrixExportRows(authorized,unknownFinancialRisk);
  assert.deepEqual(rows.slice(1,page.length+1).map(row=>row.slice(0,3)),
    page.map(point=>[point.name,point.commercial,point.score]));
  assert.equal(rows.length,17);
  assert.equal(rows.at(-1)[0],"Cliente 30");
  const bytes=await tableWorkbook([{title:"Matriz comercial",rows}]);
  const worksheet=strFromU8(unzipSync(bytes)["xl/worksheets/sheet1.xml"]);
  assert.match(worksheet,/<c r="B17"><v>66<\/v><\/c>/);
  assert.doesNotMatch(worksheet,/<c r="C17"/);
});
