import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";

test("sales snapshots reconcile corrections, closure and deletion before scope and totals", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create temporary table sales_snapshot_days (
        company_id text, sale_day date, capture_id int, observed_at timestamptz, closed bool, validated bool,
        primary key (company_id, sale_day, capture_id)
      );
      create temporary table sales_snapshot_invoices (
        company_id text, sale_day date, capture_id int, document_id text,
        seller_key text, location_key text, amount_cents int,
        primary key (company_id, sale_day, capture_id, document_id)
      );
      create temporary table sales_excluded_invoices (company_id text, document_id text);
      insert into sales_snapshot_days values
        ('cad','2026-12-12',1,'2026-12-13T05:10Z',true,true),
        ('cad','2026-12-13',2,'2026-12-13T15:00Z',false,true),
        ('cad','2026-12-13',3,'2026-12-13T16:00Z',false,true),
        ('cad','2026-12-13',4,'2026-12-13T17:00Z',false,false),
        ('other','2026-12-13',5,'2026-12-13T16:00Z',false,true);
      insert into sales_snapshot_invoices values
        ('cad','2026-12-12',1,'legacy','rep','north',1200),
        ('cad','2026-12-12',1,'moved','rep','north',400),
        ('cad','2026-12-13',2,'edit','rep','south',500),
        ('cad','2026-12-13',2,'removed','rep','south',600),
        ('cad','2026-12-13',2,'reassigned','rep','south',700),
        ('cad','2026-12-13',3,'edit','rep','south',900),
        ('cad','2026-12-13',3,'reassigned','other-rep','south',700),
        ('cad','2026-12-13',3,'moved','rep','south',400),
        ('cad','2026-12-13',3,'deleted','rep','north',1000),
        ('cad','2026-12-13',3,'outside-location','rep','west',4000),
        ('other','2026-12-13',5,'edit','rep','south',3500);
      insert into sales_excluded_invoices values ('cad','deleted');
    `);
    await db.exec(await readFile(new URL("../diagnostics/eva-sales-live-merge-candidate.sql", import.meta.url), "utf8"));
    const scoped = `from eva_sales_resolved_invoice
      where company_id='cad' and seller_key='rep' and location_key in ('north','south')`;
    const visible = () => db.query(`select document_id,amount_cents ${scoped} order by document_id`).then(r => r.rows);
    const expected = [
      {document_id: "edit", amount_cents: 900},
      {document_id: "legacy", amount_cents: 1200},
      {document_id: "moved", amount_cents: 400},
    ];
    assert.deepEqual(await visible(), expected);
    assert.deepEqual((await db.query(`select sum(amount_cents)::int amount ${scoped}`)).rows, [{amount: 2500}]);
    await db.exec(`
      insert into sales_snapshot_days values ('cad','2026-12-13',6,'2026-12-14T05:10Z',true,true);
      insert into sales_snapshot_invoices
        select company_id,sale_day,6,document_id,seller_key,location_key,amount_cents
        from sales_snapshot_invoices where capture_id=3;
    `);
    assert.deepEqual(await visible(), expected);
    assert.deepEqual((await db.query(`select count(*)::int pending ${scoped} and not closed`)).rows, [{pending: 0}]);
  } finally {
    await db.close();
  }
});
