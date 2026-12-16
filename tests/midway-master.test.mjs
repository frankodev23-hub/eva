import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { unzipSync, strFromU8 } from "fflate";
import { tableWorkbook } from "../app/sales-chart-export.ts";
import { midwayProduct, catalogCells, catalogHeaders, fixedPrice, reconcile } from "../app/midway.ts";

const file = path => readFile(new URL("../"+path,import.meta.url),"utf8");
const restore = await file("diagnostics/eva-203-midway-restore.sql");
const original = JSON.parse(restore.split("$catalog$")[1]);
const items = original.map(p=>({...p,fixed_report_price:true}));

test("Midway recovery is the full original catalog with 112 unique products with fixed prices",async()=>{
  for (const name of ["20261207004000_midway_november_catalog","20261207008000_credit_monthly_product_metadata"]) {
    assert.deepEqual(original,JSON.parse((await file("supabase/migrations/"+name+".sql")).split("$catalog$")[1]));
  }
  assert.equal(new Set(items.map(x=>x.code)).size,112);
  assert.equal(new Set(items.map(x=>x.upc.replace(/^0+/,""))).size,112);
  assert.ok(items.every(p=>fixedPrice(p)>0));
  assert.equal(midwayProduct(items,"10-0049","0878971000127").price,1.40);
  assert.equal(midwayProduct(items,"10-1948","878971000127"),null);
  assert.equal(fixedPrice({...items[0],price:null}),null);
  assert.match(reconcile(items[0],{records:1,differences:1,missing:1,item_id:"1"}),/incompleta.*Diferencia/);
  assert.match(reconcile(items[0],{records:1,pending:1,item_id:null}),/pendiente/);
});

test("Midway catalog XLSX preserves text identifiers and numeric prices without monthly rows",async()=>{
  for (const [category,n] of [["Mix",75],["GNA",37]]) {
    const filtered=items.filter(i=>i.category===category);
    const bytes=await tableWorkbook([{title:category,rows:[catalogHeaders,...filtered.map(i=>catalogCells(i))]}]);
    const xml=strFromU8(unzipSync(bytes)["xl/worksheets/sheet1.xml"]);
    assert.equal((xml.match(/<row /g)||[]).length,n+1);
    for(const i of filtered) {
      assert.ok(xml.includes(">"+i.upc+"<"));
      assert.ok(xml.includes(">"+i.code+"<"));
      assert.ok(xml.includes("<v>"+i.price+"</v>"));
    }
  }
});

test("Master survives empty months, reimport, updates, scoped reconciliation and rollback",async()=>{
  const db=new PGlite();
  const c="10000000-0000-0000-0000-000000000000";
  try {
    await db.exec(`
      create role authenticated; create role anon; create role service_role;
      create schema private; create schema eva_sync; create schema eva_compact;
      create table public.companies(id uuid primary key,netsuite_account text,name text);
      insert into public.companies values ('${c}','5616726','CAD Import Inc');
      create table public.credit_midway_products(company_id uuid,upc text,code text,description text,price numeric,category text,fixed_report_price boolean,primary key(company_id,upc));
      create table public.credit_drafts(company_id uuid,credit_date date,netsuite_document_number text,details jsonb);
      create table eva_sync.items(company_id uuid,item_id text,payload jsonb);
      create table eva_sync.credit_memos(company_id uuid,internal_id text,payload jsonb);
      create table eva_sync.document_exclusions(company_id uuid,document_type text,internal_id text);
      create table eva_compact.sales_details_header(company_id uuid,doc bigint,transaction_type int,customer_id bigint);
      create table eva_compact.dictionary(company_id uuid,id int,value text);
      create table eva_compact.current_sales_detail_lines(company_id uuid,doc bigint,item_id bigint,quantity numeric,units int);
      create function private.can_manage_credit_products(uuid) returns boolean language sql as $$ select $1='${c}' $$;
      create function private.location_key(text) returns text language sql as $$ select lower($1) $$;
      create function private.eva_customer_history_date(text) returns date language sql as $$ select $1::date $$;
      create function private.credit_report_rows(uuid,date) returns jsonb language sql as $$
        select case when r.category not in ('GNA','Mix') then r.cells else to_jsonb(catalog.price) end
        from (select 'Mix' category,'${c}:1' row_key,'["878971000127","Gel",2,"PIEZAS","A","2026-12",1.4,"NJ",2.8]'::jsonb cells) r
        cross join (select 7 price) catalog $$;
    `);
    await db.exec(restore);
    await db.exec(await file("supabase/migrations/20261216213000_eva_midway_master.sql"));
    const status=async(month,site=null)=> (await db.query("select public.eva_midway_status($1,$2,$3) s",[c,month,site])).rows[0].s;
    const prior=await status("2026-11-01");
    assert.equal(prior.length,112);
    for(const date of ["2026-12-01","2027-01-01","2028-03-01"]) assert.deepEqual(await status(date,"NJ"),prior);
    await assert.rejects(db.query("select public.eva_midway_status(null,current_date,null)"),/Sin acceso/);
    await db.exec(`
      update public.credit_midway_products set price=9 where code='10-1949';
      insert into eva_sync.items values ('${c}','8','{"item_name":"10-0049","upc_code":"878971000127","is_inactive":"No"}');
      insert into public.credit_drafts values ('${c}','2026-12-06','CM8',
        '{"shops":[{"internal_id":"7"}],"reportLines":[{"category":"Mix","cells":["878971000127","Gel",2,"PIEZAS","A","2026-12",1.4,"NJ",2.8]},{"category":"Mix","cells":["878971000127","Gel",1,"PIEZAS","B","2027-01",1.4,"NJ",1.4]}]}');
      insert into eva_sync.credit_memos values ('${c}','3','{"customer_id":"7","document_number":"CM8","location":"NJ","transaction_date":"2026-12-06"}');
      insert into eva_compact.sales_details_header values ('${c}',3,1,7);
      insert into eva_compact.dictionary values ('${c}',1,'Credit Memo'),('${c}',2,'Pieces');
      insert into eva_compact.current_sales_detail_lines values ('${c}',3,8,-3,2);
    `);
    await db.exec(restore);
    assert.equal((await db.query("select price::int p from public.credit_midway_products where code='10-1949'")).rows[0].p,9);
    assert.equal((await db.query("select private.credit_report_rows(null,null) r")).rows[0].r[8],2.8);
    const get=async site=>(await status("2026-12-01",site)).find(s=>s.upc==="878971000127");
    assert.equal((await get("NC")).records,undefined);
    const nj=await get("NJ");
    assert.equal(nj.records,2); assert.equal(nj.qty,3); assert.equal(nj.pieces,3);
    assert.equal(nj.differences,0);
    await db.exec("update eva_compact.current_sales_detail_lines set quantity=-4");
    assert.equal((await get("NJ")).differences,1);
    await db.exec("update eva_compact.dictionary set value='Case' where id=2");
    assert.equal((await get("NJ")).pending,1);
    await db.exec(await file("diagnostics/eva-midway-master-revert.sql"));
    assert.equal((await db.query("select count(*)::int n from public.credit_midway_products")).rows[0].n,112);
  } finally {await db.close();}
});
