import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";

test("adaptive sales block sizing preserves whole documents, retries and coverage", async () => {
  const db = new PGlite();
  try {
    await db.exec(await readFile(new URL("../diagnostics/eva-sales-next-document-block.sql", import.meta.url), "utf8"));
    const next = async (manifest, cursor, budget, lines, duration) => (await db.query(
      "select * from pg_temp.eva_next_sales_document_block($1,$2,$3,$4,$5)",
      [JSON.stringify(manifest),cursor,budget,lines,duration],
    )).rows[0];
    for (const count of [357,1000,5000]) {
      const manifest=Array.from({length:count},(_,index)=>({document_id:index+1,lines:index%137+1}));
      let cursor=0, budget=null, lines=null, duration=null, processed=0, coveredLines=0;
      while (true) {
        const block=await next(manifest,cursor,budget,lines,duration);
        if (!block.document_count) break;
        assert.equal(Number(block.first_document),cursor+1);
        assert.deepEqual(await next(manifest,cursor,budget,lines,duration),block);
        if (block.oversized) {
          assert.equal(block.document_count,1);
          assert.ok(Number(block.line_count)>block.line_budget);
        } else {
          assert.ok(Number(block.line_count)<=block.line_budget);
        }
        cursor=Number(block.last_document);
        budget=block.line_budget;
        lines=Number(block.line_count);
        duration=processed%2===0 ? 7200 : 1000;
        processed+=block.document_count;
        coveredLines+=lines;
      }
      assert.equal(processed,count);
      assert.equal(coveredLines,manifest.reduce((total,doc)=>total+doc.lines,0));
    }
    const large=await next([{document_id:1,lines:9000},{document_id:2,lines:3}],0,null,null,null);
    assert.equal(large.oversized,true);
    assert.equal(large.document_count,1);
    assert.equal(Number(large.line_count),9000);
  } finally {
    await db.close();
  }
});
