import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";

test("resolve commercial location aliases inside the company and reject ambiguous or missing values", async () => {
  const db = new PGlite();
  const company = "00000000-0000-4000-8000-000000000001";
  const other = "00000000-0000-4000-8000-000000000002";
  const migration = await readFile("supabase/migrations/20261215180000_eva_sales_location_alias.sql", "utf8");
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema private;
      create table public.customers(company_id uuid, location_key text);
      create table public.company_location_settings(company_id uuid, location text);
      create function private.location_key(text) returns text language sql immutable as $$select nullif(lower(btrim($1)),'')$$;
      ${migration.slice(migration.indexOf("create function private.eva_sales_location_keys"),
        migration.indexOf("insert into private.eva_sales_location_alias_rollback"))}
    `);
    const run = async (sql, params) => (await db.query(sql, params)).rows;
    const lookup = async (id, keys) => (await run("select private.eva_sales_location_keys($1,$2) keys",[id,keys]))[0].keys.sort();
    await run("insert into customers values($1,'cad locations : 009-nj'),($1,'cad locations : 010-oh'),($2,'other : 009-nj')",[company,other]);
    await run("insert into company_location_settings values($1,'CAD LOCATIONS : 009-NJ')",[company]);
    assert.deepEqual(await lookup(company,[" CAD LOCATIONS : 009-NJ "]),["009-nj","cad locations : 009-nj"]);
    assert.deepEqual(await lookup(company,["009-NJ"]),["009-nj","cad locations : 009-nj"]);
    assert.deepEqual(await lookup(company,["CAD LOCATIONS : 010-OH","CAD LOCATIONS : 009-NJ"]),
      ["009-nj","010-oh","cad locations : 009-nj","cad locations : 010-oh"]);
    assert.deepEqual(await lookup(company,["",null]),[]);
    await run("insert into customers values($1,'another division : 009-nj')",[company]);
    assert.deepEqual(await lookup(company,["CAD LOCATIONS : 009-NJ"]),["cad locations : 009-nj"]);
    assert.deepEqual(await lookup(company,["009-NJ"]),["009-nj"]);
    assert.deepEqual(await lookup(other,["OTHER : 009-NJ"]),["009-nj","other : 009-nj"]);
    assert.deepEqual(await lookup(other,["CAD LOCATIONS : 009-NJ"]),["cad locations : 009-nj"]);
  } finally { await db.close(); }
});
