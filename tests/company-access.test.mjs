import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { PGlite } from "@electric-sql/pglite";

const owner = "00000000-0000-0000-0000-000000000001";
const other = "00000000-0000-0000-0000-000000000002";
const employee = "00000000-0000-0000-0000-000000000003";
const admin = "00000000-0000-0000-0000-000000000004";

test("empresa, invitaciones, roles y revocación con RLS", async () => {
  const db = new PGlite({ extensions: { pg_trgm } });
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create schema auth;
      create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz);
      create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      grant usage on schema auth to authenticated;
      insert into auth.users values
        ('${owner}', 'owner@example.test', now()),
        ('${other}', 'other@example.test', now()),
        ('${employee}', 'employee@example.test', null),
        ('${admin}', 'admin@example.test', now());
    `);
    await db.exec(await readFile(new URL("../supabase/migrations/20261130150000_companies.sql", import.meta.url), "utf8"));
    await db.exec(await readFile(new URL("../supabase/migrations/20261130160000_customer_catalog.sql", import.meta.url), "utf8"));
    const query = async (sql, params = []) => (await db.query(sql, params)).rows;
    const login = async (user) => {
      await db.exec("set role authenticated");
      await query("select set_config('request.jwt.claim.sub', $1, false)", [user]);
    };
    const activate = async (user) => {
      await db.exec("reset role");
      await query("update auth.users set email_confirmed_at = now() where id = $1", [user]);
    };
    await login(owner);
    const [{ id: company }] = await query("select create_company('Importadora Demo') id");
    const roles = Object.fromEntries((await query("select name,id from company_roles")).map(({ name, id }) => [name, id]));
    assert.equal(Object.keys(roles).length, 8);
    await query("select add_department($1, 'Operaciones')", [company]);
    await query("select add_company_role($1, 'Supervisor')", [company]);
    const [{ id: department }] = await query("select id from departments");
    await query("select invite_employee($1, 'Employee@Example.Test', $2, $3)", [company, roles.Ventas, department]);
    await query("select invite_employee($1, 'admin@example.test', $2, null)", [company, roles.Administrador]);
    await query("select invite_employee($1, 'cancelled@example.test', $2, null)", [company, roles.Ventas]);
    await query("select cancel_employee_invitation($1, 'cancelled@example.test')", [company]);
    assert.equal((await query("select email from company_invitations")).length, 2);

    await login(other);
    assert.deepEqual(await query("select id from companies"), []);
    assert.deepEqual(await query("select user_id from company_members"), []);
    await assert.rejects(query("select add_department($1, 'Ajeno')", [company]), /No tienes permisos/);
    await assert.rejects(query("select accept_company_invitation($1)", [company]), /ya no está disponible/);
    const [{ id: otherCompany }] = await query("select create_company('Segunda empresa') id");
    const [{ id: foreignRole }] = await query("select id from company_roles where name = 'Ventas'");
    assert.deepEqual(await query("select id from companies"), [{ id: otherCompany }]);

    await login(employee);
    assert.deepEqual(await query("select * from my_company_invitations()"), []);
    await assert.rejects(query("select accept_company_invitation($1)", [company]), /Verifica el correo/);
    await activate(employee);
    await login(employee);
    assert.equal((await query("select * from my_company_invitations()"))[0].company_name, "Importadora Demo");
    await query("select accept_company_invitation($1)", [company]);
    assert.deepEqual(await query("select id from companies"), [{ id: company }]);
    assert.deepEqual(await query("select user_id, department_id from company_members"), [{ user_id: employee, department_id: department }]);
    assert.deepEqual(await query("select email from company_invitations"), []);
    await assert.rejects(query("select invite_employee($1, 'test@example.test', $2, null)", [company, roles.Ventas]), /No tienes permisos/);
    await assert.rejects(query("update company_members set role_id = $1", [roles.Propietario]), /permission denied/);

    await login(admin);
    await query("select accept_company_invitation($1)", [company]);
    await assert.rejects(query("select update_employee($1, $2, $3, null, false)", [company, owner, roles.Ventas]), /No puedes modificar/);
    await assert.rejects(query("select update_employee($1, $2, $3, null, true)", [company, employee, roles.Administrador]), /no se puede asignar/);
    await assert.rejects(query("select update_employee($1, $2, $3, null, true)", [company, employee, foreignRole]), /no se puede asignar/);
    await query("select update_employee($1, $2, $3, null, false)", [company, employee, roles.Conductor]);

    await login(employee);
    assert.deepEqual(await query("select id from companies"), []);
    await assert.rejects(query("select accept_company_invitation($1)", [company]), /ya no está disponible/);
    await login(owner);
    await query("select update_employee($1, $2, $3, null, true)", [company, employee, roles.Conductor]);
    await login(employee);
    assert.deepEqual(await query("select role_id from company_members"), [{ role_id: roles.Conductor }]);
    await assert.rejects(query("select create_company('Empresa adicional')"), /ya pertenece/);
    assert.deepEqual(await query("select * from search_customers($1, '', 0)", [company]), []);
    const importRows = (rows, preview) => query(
      "select import_customers($1, 'clientes.xlsx', $2, $3) totals",
      [company, JSON.stringify(rows), preview],
    );
    const first = [{ internal_id: "18606", fields: { Name: "Cliente de prueba", Balance: 20 } }];
    await assert.rejects(importRows(first, false), /No tienes permisos/);

    await login(owner);
    await query("select set_netsuite_account($1, '5616726')", [company]);
    assert.deepEqual(await query("select netsuite_account from companies"), [{ netsuite_account: "5616726" }]);
    await assert.rejects(query("select set_netsuite_account($1, 'invalid.com')", [company]), /check constraint/);
    assert.deepEqual(await importRows(first, true), [{ totals: { created: 1, updated: 0, unchanged: 0 } }]);
    assert.deepEqual(await query("select internal_id from customers"), []);
    await importRows(first, false);
    await assert.rejects(importRows([...first, ...first], false), /duplicados/);
    const update = [
      { internal_id: "18606", fields: { Status: "Active" } },
      { internal_id: "1000", fields: { Name: "Otro cliente" } },
    ];
    assert.deepEqual(await importRows(update, false), [{ totals: { created: 1, updated: 1, unchanged: 0 } }]);
    assert.deepEqual(await importRows(update, false), [{ totals: { created: 0, updated: 0, unchanged: 2 } }]);
    assert.deepEqual(await query("select * from search_customers($1, '18606', 0)", [company]),
      [{ internal_id: "18606", fields: { Name: "Cliente de prueba", Balance: 20, Status: "Active" } }]);
    assert.equal((await query("select * from customer_imports")).length, 3);
    await login(other);
    assert.deepEqual(await query("select * from search_customers($1, '', 0)", [company]), []);
    assert.deepEqual(await query("select * from customer_imports"), []);
    await assert.rejects(importRows(first, false), /No tienes permisos/);
    await db.exec("set role anon");
    await assert.rejects(query("select create_company('Sin sesión')"), /permission denied/);
    await db.exec("reset role");
    await db.exec(await readFile(new URL("../supabase/migrations/20261130170000_customer_locations.sql", import.meta.url), "utf8"));
    await login(employee);
    assert.deepEqual(await query("select internal_id from customers"), []);

    await login(owner);
    await importRows([
      { internal_id: "18606", fields: { "Customer Location": " New Jersey " } },
      { internal_id: "1001", fields: { "Customer Location": "new  jersey" } },
      { internal_id: "1002", fields: { "Customer Location": "Pennsylvania" } },
    ], false);
    assert.deepEqual(await query("select * from company_customer_locations($1)", [company]),
      [{ location: "New Jersey" }, { location: "Pennsylvania" }]);
    await login(other);
    await query("select import_customers($1, 'otro.xlsx', $2, false)", [otherCompany,
      JSON.stringify([{ internal_id: "900", fields: { "Customer Location": "New Jersey" } },
        { internal_id: "901", fields: { "Customer Location": "Otra sucursal" } }])]);
    await login(owner);
    await assert.rejects(
      query("select update_employee_at_location($1, $2, $3, 'Otra sucursal', true)", [company, employee, roles.Conductor]),
      /Customer Location del catálogo/,
    );
    await query("select update_employee_at_location($1, $2, $3, 'new jersey', true)", [company, employee, roles.Conductor]);
    const invited = "00000000-0000-0000-0000-000000000005";
    await db.exec("reset role");
    await query("insert into auth.users values ($1, 'new@example.test', now())", [invited]);
    await login(owner);
    await query("select invite_employee_at_location($1, 'new@example.test', $2, 'Pennsylvania')", [company, roles.Ventas]);
    await login(invited);
    await query("select accept_company_invitation($1)", [company]);
    assert.deepEqual(await query("select customer_location from company_members"), [{ customer_location: "Pennsylvania" }]);
    assert.deepEqual(await query("select internal_id from customers"), [{ internal_id: "1002" }]);

    await login(employee);
    assert.deepEqual(await query("select * from company_customer_locations($1)", [company]), []);
    assert.deepEqual((await query("select internal_id from search_customers($1, '', 0)", [company])).map((r) => r.internal_id), ["1001", "18606"]);
    assert.deepEqual(await query("select internal_id from customers where company_id = $1", [otherCompany]), []);
    await assert.rejects(query("select invite_employee_at_location($1, 'bad@example.test', $2, 'New Jersey')", [company, roles.Ventas]), /No tienes permisos/);
    await login(owner);
    await query("select update_employee_at_location($1, $2, $3, 'Pennsylvania', true)", [company, employee, roles.Conductor]);
    await login(employee);
    assert.deepEqual(await query("select internal_id from customers"), [{ internal_id: "1002" }]);
    await login(owner);
    await query("select update_employee_at_location($1, $2, $3, 'Pennsylvania', false)", [company, employee, roles.Conductor]);
    await login(employee);
    assert.deepEqual(await query("select internal_id from customers"), []);

    await login(owner);
    await importRows([
      { internal_id: "18606", fields: { "Sales Rep": "Rep Uno", "CAT Territory": "Territorio CAD" } },
      { internal_id: "1001", fields: { "Sales Rep": "Rep Dos" } },
      { internal_id: "1002", fields: { "Sales Rep": "rep  uno" } },
    ], false);
    await login(other);
    await query("select import_customers($1, 'otro.xlsx', $2, false)", [otherCompany,
      JSON.stringify([{ internal_id: "900", fields: { "Sales Rep": "Rep Uno" } }])]);

    await db.exec("reset role");
    await db.exec(await readFile(new URL("../supabase/migrations/20261130180000_sales_rep_and_drivers.sql", import.meta.url), "utf8"));
    await login(owner);
    assert.deepEqual(await query("select * from company_sales_reps($1)", [company]),
      [{ sales_rep: "Rep Dos" }, { sales_rep: "Rep Uno" }]);
    assert.deepEqual(await query("select fields->>'CAD Territory' territory, fields ? 'CAT Territory' old from customers where internal_id = '18606'"),
      [{ territory: "Territorio CAD", old: false }]);
    await assert.rejects(query("select update_employee_with_assignment($1, $2, $3, '', 'Inventado', true)",
      [company, employee, roles.Ventas]), /Sales Rep del catálogo/);
    await query("select update_employee_with_assignment($1, $2, $3, '', 'rep uno', true)", [company, employee, roles.Ventas]);
    await login(employee);
    assert.deepEqual(await query("select sales_rep, customer_location from company_members"),
      [{ sales_rep: "Rep Uno", customer_location: null }]);
    assert.deepEqual(await query("select internal_id from customers order by internal_id"), [{ internal_id: "1002" }, { internal_id: "18606" }]);
    assert.deepEqual(await query("select * from company_sales_reps($1)", [company]), []);
    await login(owner);
    await query("select update_employee_with_assignment($1, $2, $3, '', '', true)", [company, employee, roles.Conductor]);
    await login(employee);
    assert.deepEqual(await query("select sales_rep, customer_location from company_members"),
      [{ sales_rep: null, customer_location: null }]);
    assert.deepEqual(await query("select internal_id from customers"), []);

    await db.exec("reset role");
    const driver = "00000000-0000-0000-0000-000000000006";
    const seller = "00000000-0000-0000-0000-000000000007";
    await query("insert into auth.users values ($1, 'driver@example.test', now()), ($2, 'seller@example.test', now())", [driver, seller]);
    await login(owner);
    await query("select invite_employee_with_assignment($1, 'driver@example.test', $2, '', '')", [company, roles.Conductor]);
    await query("select invite_employee_with_assignment($1, 'seller@example.test', $2, '', 'Rep Dos')", [company, roles.Ventas]);
    await login(driver);
    await query("select accept_company_invitation($1)", [company]);
    assert.deepEqual(await query("select sales_rep, customer_location from company_members"),
      [{ sales_rep: null, customer_location: null }]);
    assert.deepEqual(await query("select internal_id from customers"), []);
    await login(seller);
    await query("select accept_company_invitation($1)", [company]);
    assert.deepEqual(await query("select internal_id from customers"), [{ internal_id: "1001" }]);


    await db.exec("reset role");
    await db.exec(`
      create schema storage;
      create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
      create table storage.objects (bucket_id text, name text);
      alter table storage.objects enable row level security;
      grant usage on schema storage to authenticated;
      grant select, insert on storage.objects to authenticated;
    `);
    await db.exec(await readFile(new URL("../supabase/migrations/20261130190000_customer_followup.sql", import.meta.url), "utf8"));
    await login(driver);
    assert.deepEqual(await query("select internal_id from shared_customer_catalog($1, '', 0)", [company]),
      [{ internal_id: "1000" }, { internal_id: "1001" }, { internal_id: "1002" }, { internal_id: "18606" }]);
    assert.deepEqual(await query("select internal_id from shared_customer_catalog($1, '', 0)", [otherCompany]), []);
    const attachment = `${company}/18606/${driver}/00000000-0000-0000-0000-000000000010`;
    await query("insert into storage.objects values ('eva-followups', $1)", [attachment]);
    await assert.rejects(query("select save_customer_followup($1, '1001', 'Archivo ajeno', null, null, $2, 'nota.pdf')",
      [company, attachment]), /no pertenece/);
    await query("select save_customer_followup($1, '18606', 'Abre a las 8', null, null, $2, 'horario.pdf')", [company, attachment]);
    const [{ activity }] = await query("select save_customer_followup($1, '18606', 'Llamar al cliente', now(), $2, null, null) activity", [company, seller]);

    await login(seller);
    assert.deepEqual(await query("select body from customer_followups order by body"), [{ body: "Abre a las 8" }, { body: "Llamar al cliente" }]);
    assert.deepEqual(await query("select name from storage.objects"), [{ name: attachment }]);
    await assert.rejects(query("update customer_followups set body = 'alterado'"), /permission denied/);
    assert.deepEqual(await query("select complete_customer_activity($1, $2) done", [company, activity]), [{ done: true }]);

    await login(other);
    assert.deepEqual(await query("select body from customer_followups"), []);
    assert.deepEqual(await query("select name from storage.objects"), []);
    await assert.rejects(query("select save_customer_followup($1, '18606', 'Otra empresa', null, null, null, null)", [company]), /No tienes acceso/);
    assert.deepEqual(await query("select complete_customer_activity($1, $2) done", [company, activity]), [{ done: false }]);

    await db.exec("reset role");
    await db.exec(await readFile(new URL("../supabase/migrations/20261130200000_eva_scheduling.sql", import.meta.url), "utf8"));
    await login(owner);
    await importRows([
      { internal_id: "18606", fields: { "Company Name": "Dani Smith Market", Phone: "973-555-0100" } },
      { internal_id: "1001", fields: { "Company Name": "Dani Smith Market II" } },
    ], false);
    await login(driver);
    assert.deepEqual(await query("select internal_id, phone, exact from find_followup_customers($1, 'Dani  Smith Market')", [company]),
      [{ internal_id: "18606", phone: "973-555-0100", exact: true }, { internal_id: "1001", phone: null, exact: false }]);
    assert.deepEqual(await query("select name, phone from followup_customer_contacts($1, array['18606'])", [company]),
      [{ name: "Dani Smith Market", phone: "973-555-0100" }]);
    const [{ id: note }] = await query("select id from customer_followups where body = 'Abre a las 8'");
    assert.deepEqual(await query("select schedule_followup_note($1, $2, now() + interval '1 hour') done", [company, note]), [{ done: true }]);
    assert.deepEqual(await query("select schedule_followup_note($1, $2, now() + interval '1 hour') done", [company, note]), [{ done: false }]);
    await login(other);
    assert.deepEqual(await query("select * from find_followup_customers($1, 'Dani Smith Market')", [company]), []);
    assert.deepEqual(await query("select * from followup_customer_contacts($1, array['18606'])", [company]), []);

    await db.exec("reset role");
    await db.exec(await readFile(new URL("../supabase/migrations/20261130210000_eva_customer_search.sql", import.meta.url), "utf8"));
    await login(owner);
    await importRows([
      { internal_id: "18606", fields: { "Company Name": "Bravo Supermarket - Paterson, LLC", Phone: "(973) 555-0100" } },
      { internal_id: "1001", fields: { "Company Name": "Bravo Supermarket - Clifton" } },
      { internal_id: "1002", fields: { "Company Name": "Bravo Supermarket - Paterson" } },
    ], false);
    const match = (await query("select internal_id, score from find_followup_customers($1, 'Bravo Supermarket Patterson')", [company]))[0];
    assert.equal(match.internal_id, "1002");
    assert.ok(match.score >= 0.95);
    assert.equal((await query("select internal_id from search_customers($1, 'Bravo supermarket paterson llc', 0)", [company]))[0].internal_id, "18606");
    assert.equal((await query("select internal_id from search_customers($1, '9735550100', 0)", [company]))[0].internal_id, "18606");
    assert.equal((await query("select business_dashboard($1) stats", [company]))[0].stats.customers, 4);
    assert.equal((await query("select business_dashboard($1) stats", [company]))[0].stats.drivers, 2);
    await login(driver);
    assert.deepEqual(await query("select internal_id from search_customers($1, 'Bravo', 0)", [company]), []);
    assert.ok((await query("select internal_id from shared_customer_catalog($1, 'Bravo Supermarket Patterson', 0)", [company])).length > 0);
    assert.deepEqual(await query("select business_dashboard($1) stats", [company]), [{ stats: null }]);
    const counts = await query("select event_count::int from followup_month_counts($1, now() - interval '1 day', now() + interval '2 days', 'America/New_York', false)", [company]);
    assert.equal(counts.reduce((sum, item) => sum + item.event_count, 0), 2);
    await login(other);
    assert.deepEqual(await query("select internal_id from find_followup_customers($1, 'Bravo Supermarket Patterson')", [company]), []);
    assert.deepEqual(await query("select * from followup_month_counts($1, now() - interval '1 day', now() + interval '2 days', 'America/New_York', false)", [company]), []);

    await db.exec("reset role");
    await db.exec(await readFile(new URL("../supabase/migrations/20261130220000_eva_billing.sql", import.meta.url), "utf8"));
    await login(owner);
    const invoices = [
      { internal_id: "5001", source_name: "Bravo Supermarket Paterson, LLC", document_number: "INV-01", status: "Open", issued_on: "2026-11-30", amount: "100.00", amount_paid: "40.00", amount_remaining: "60.00" },
      { internal_id: "5002", source_name: "Bravo Supermarket Patterson", document_number: "INV-02", status: "Paid In Full", issued_on: "2026-11-27", amount: "35.00", amount_paid: "35.00", amount_remaining: "0.00" },
    ];
    const billingImport = (rows, preview) => query("select import_billing_invoices($1, $2, $3) result", [company, JSON.stringify(rows), preview]);
    assert.deepEqual(await billingImport(invoices, true), [{ result: { new: 2, existing: 0, linked: 1, review: 1 } }]);
    assert.deepEqual(await query("select internal_id from billing_invoices"), []);
    await billingImport(invoices, false);
    assert.deepEqual(await query("select internal_id, customer_id from billing_invoices order by internal_id"),
      [{ internal_id: "5001", customer_id: "18606" }, { internal_id: "5002", customer_id: null }]);
    await query("select link_billing_customer($1, '5002', '1002')", [company]);
    assert.deepEqual(await billingImport(invoices, true), [{ result: { new: 0, existing: 2, linked: 2, review: 0 } }]);
    await billingImport([{ ...invoices[0], status: "Paid In Full", amount_paid: "100.00", amount_remaining: "0.00" }], false);
    assert.deepEqual(await query("select internal_id from billing_invoice_list($1, '2026-11-30', '2026-12-06', array['Paid In Full'], array['18606'], false, 0, 25)", [company]),
      [{ internal_id: "5001" }]);
    const [{ id: billingRole }] = await query("select id from company_roles where name = 'Facturación'");
    await query("select update_employee_with_assignment($1, $2, $3, 'Pennsylvania', '', true)", [company, employee, billingRole]);
    await login(employee);
    assert.equal((await query("select internal_id from billing_invoices")).length, 2);
    await login(driver);
    assert.deepEqual(await query("select internal_id from billing_invoices"), []);
    await assert.rejects(billingImport(invoices, false), /permisos de Facturación/);
    await login(other);
    assert.deepEqual(await query("select internal_id from billing_invoices where company_id = $1", [company]), []);


    await db.exec("reset role");
    await db.exec(await readFile(new URL("../supabase/migrations/20261130230000_eva_retire_invoice_import.sql", import.meta.url), "utf8"));
    await login(owner);
    await assert.rejects(billingImport(invoices, false), /permission denied/);
    assert.equal((await query("select internal_id from billing_invoices")).length, 2);

    await db.exec("reset role");
    await db.exec(await readFile(new URL("../supabase/migrations/20261201000000_eva_index_customer_search.sql", import.meta.url), "utf8"));
    await login(owner);
    await importRows([{ internal_id: "18606", fields: { "Company Name": "HAMPTON FOOD SUPERMARKET INC" } }], false);
    assert.equal((await query("select internal_id from shared_customer_catalog($1, 'HAMPTON', 0)", [company]))[0].internal_id, "18606");
    assert.equal((await query("select internal_id from shared_customer_catalog($1, 'Bravo Supermarket Patterson', 0)", [company]))[0].internal_id, "1002");
    assert.equal((await query("select internal_id from search_customers($1, '9735550100', 0)", [company]))[0].internal_id, "18606");
    await login(driver);
    assert.deepEqual(await query("select internal_id from search_customers($1, 'HAMPTON', 0)", [company]), []);
    assert.equal((await query("select internal_id from shared_customer_catalog($1, 'HAMPTON', 0)", [company]))[0].internal_id, "18606");
    await login(other);
    assert.deepEqual(await query("select internal_id from shared_customer_catalog($1, 'HAMPTON', 0)", [company]), []);

    await db.exec("reset role");
    await db.exec(await readFile(new URL("../supabase/migrations/20261201010000_eva_route_catalog.sql", import.meta.url), "utf8"));
    const listRoutes = () => query("select * from list_route_catalog($1)", [company]);
    const addRoute = (kind, label) => query("select add_route_catalog($1, $2, $3)", [company, kind, label]);
    await login(employee);
    const roster = await listRoutes();
    assert(roster.some(({ kind, label }) => kind === "driver" && label === "driver@example.test"));
    assert(roster.some(({ kind, label }) => kind === "seller" && label === "Rep Dos"));
    await addRoute("route", "Spring Valley");
    await addRoute("route", " spring valley ");
    await login(owner);
    await addRoute("vehicle", "Hino 1");
    assert.equal((await listRoutes()).filter(({ kind }) => kind === "route").length, 1);
    await login(driver);
    assert.deepEqual(await listRoutes(), []);
    await assert.rejects(addRoute("route", "Newark"), /Sin permiso/);
    await login(other);
    assert.deepEqual(await listRoutes(), []);

    await db.exec("reset role");
    await db.exec(await readFile(new URL("../supabase/migrations/20261201020000_eva_shared_notifications.sql", import.meta.url), "utf8"));
    await login(owner);
    await importRows([{ internal_id: "1001", fields: { "Customer Location": "Pennsylvania" } }], false);
    await login(driver);
    const [{ count }] = await query(
      "select share_customer_notification($1, '1001', 'Llamar para pago', now() + interval '1 day', null, null) count", [company]);
    assert.equal(count, 2);
    await login(seller);
    const [task] = await query("select * from customer_notifications_inbox($1, false)", [company]);
    assert.equal(task.body, "Llamar para pago");
    await query("select complete_customer_notification($1, $2)", [company, task.id]);
    assert.equal((await query("select * from customer_notifications_inbox($1, true)", [company])).length, 1);
    await login(employee);
    assert.equal((await query("select * from customer_notifications_inbox($1, false)", [company]))[0].id, task.id);
    await login(other);
    assert.deepEqual(await query("select * from customer_notifications_inbox($1, false)", [company]), []);
    assert.deepEqual(await query("select id from customer_followups where id = $1", [task.id]), []);
    await db.exec("reset role");
    await db.exec(await readFile(new URL("../supabase/migrations/20261201030000_eva_route_territories.sql", import.meta.url), "utf8"));
    await login(employee);
    await query("select add_route_catalog_at_territory($1, 'vehicle', 'Unidad 7', 'Pennsylvania')", [company]);
    const territoryCatalog = await query("select * from list_route_catalog_by_territory($1)", [company]);
    assert(territoryCatalog.some((entry) => entry.kind === "vehicle" && entry.label === "Unidad 7" && entry.territory === "Pennsylvania"));
    assert(territoryCatalog.some((entry) => entry.kind === "seller" && entry.label === "Rep Dos" && entry.territory === "Pennsylvania"));
    await login(other);
    assert.deepEqual(await query("select * from list_route_catalog_by_territory($1)", [company]), []);
    await db.exec("reset role");
    await query("update public.companies set name = 'CAD Import Inc' where id = $1", [company]);
    await query("insert into public.route_catalog (company_id, kind, label) values ($1, 'driver', 'Sin territorio'), ($2, 'vehicle', 'Otra empresa')", [company, otherCompany]);
    await db.exec(await readFile(new URL("../supabase/migrations/20261201040000_eva_route_catalog_territory_check.sql", import.meta.url), "utf8"));
    assert.deepEqual(await query("select label from public.route_catalog where label in ('Sin territorio','Otra empresa')"), [{ label: "Otra empresa" }]);
    assert.equal((await query("select count(*)::integer as count from public.company_members where company_id = $1 and user_id = $2", [company, driver]))[0].count, 1);
    await assert.rejects(query("insert into public.route_catalog (company_id, kind, label) values ($1, 'vehicle', 'Nuevo sin territorio')", [company]), /route_catalog_territory_required/);
    await db.exec(await readFile(new URL("../supabase/migrations/20261201050000_eva_invoice_territories.sql", import.meta.url), "utf8"));
    await db.exec(await readFile(new URL("../supabase/migrations/20261201060000_eva_invoice_territory_lookup.sql", import.meta.url), "utf8"));
    await db.exec(await readFile(new URL("../supabase/migrations/20261202170000_billing_route_customer_details.sql", import.meta.url), "utf8"));
    await login(owner);
    await importRows([{ internal_id: "1001", fields: {
      "Shipping Address 1": "123 Broad St", "Shipping City": "Clifton", "Shipping State": "NJ",
      "Shipping Zip": "07011", "Price Level": "Nivel 2",
    } }], false);
    const routeDetails = "select * from billing_route_customer_details($1, array['BRAVO SUPERMARKET CLIFTON', 'Cliente desconocido'])";
    await login(employee);
    assert.deepEqual(await query(routeDetails, [company]), [{
      customer_name: "BRAVO SUPERMARKET CLIFTON", address: "123 Broad St, Clifton, NJ, 07011", price_level: "Nivel 2",
    }]);
    await login(driver);
    assert.deepEqual(await query(routeDetails, [company]), []);
    await login(other);
    assert.deepEqual(await query(routeDetails, [company]), []);
    await db.exec("reset role");
    const assignments = "select * from invoice_customer_assignments($1, array['BRAVO SUPERMARKET CLIFTON', 'Cliente desconocido'])";
    await login(employee);
    assert.deepEqual(await query(assignments, [company]), [{
      customer_name: "BRAVO SUPERMARKET CLIFTON", customer_location: "Pennsylvania", route: null, seller: "Rep Dos",
    }]);
    await login(driver);
    assert.deepEqual(await query(assignments, [company]), []);
    await login(other);
    assert.deepEqual(await query(assignments, [company]), []);
    await db.exec("reset role");
    for (const migration of ["20261201070000_billing_route_folders.sql", "20261202090000_billing_route_days.sql"]) {
      await db.exec(await readFile(new URL(`../supabase/migrations/${migration}`, import.meta.url), "utf8"));
    }
    await login(employee);
    await query("insert into billing_route_folders(company_id,name,route_date) values ($1,'Miércoles','2026-12-02'),($1,'Jueves','2026-12-03')", [company]);
    await assert.rejects(query("insert into billing_route_folders(company_id,name,route_date) values ($1,'Duplicado','2026-12-02')", [company]),
      /billing_route_folders_one_per_day/);
    await login(other);
    assert.deepEqual(await query("select id from billing_route_folders where company_id = $1", [company]), []);
    await db.exec("reset role");
    await db.exec(await readFile(new URL("../supabase/migrations/20261202223000_credit_roles.sql", import.meta.url), "utf8"));
    const creditChoices = "select * from credit_customer_choices($1, 'Bravo Supermarket Clifton')";
    await login(employee);
    assert.deepEqual(await query(creditChoices, [company]), []);
    const [member] = await query("select role_id, customer_location from company_members where company_id = $1 and user_id = $2", [company, employee]);
    const assign = "select update_employee_with_roles($1,$2,$3,$4,'',true,array['credits_returns','billing','collections'])";
    await assert.rejects(query(assign, [company, employee, member.role_id, member.customer_location]));
    await login(owner);
    await query(assign, [company, employee, member.role_id, member.customer_location]);
    await login(employee);
    assert.equal((await query(creditChoices, [company]))[0].internal_id, "1001");
    assert.deepEqual(await query(creditChoices, [otherCompany]), []);
    await db.exec("reset role");
    await db.exec(await readFile(new URL("../supabase/migrations/20261203002000_employee_additional_company_roles.sql", import.meta.url), "utf8"));
    await login(owner);
    await query("select add_company_role($1,'Despacho adicional')", [company]);
    await query("select add_company_role($1,'Ventas adicionales')", [company]);
    const extraCompanyRoles = (await query("select id from company_roles where company_id=$1 and name in ('Despacho adicional','Ventas adicionales')", [company])).map((role) => role.id);
    assert.equal(extraCompanyRoles.length, 2);
    const assignCompanyRoles = "select update_employee_with_company_roles($1,$2,$3,$4,'',true,array['credits_returns'], $5::uuid[])";
    await query(assignCompanyRoles, [company, employee, member.role_id, member.customer_location, extraCompanyRoles]);
    const [assignedMember] = await query("select additional_role_ids, operational_roles from company_members where company_id=$1 and user_id=$2", [company, employee]);
    assert.deepEqual(assignedMember.additional_role_ids.sort(), extraCompanyRoles.sort());
    assert.deepEqual(assignedMember.operational_roles, ["credits_returns"]);
    const [adminRole] = await query("select id from company_roles where company_id=$1 and access_level='admin'", [company]);
    await assert.rejects(query(assignCompanyRoles, [company, employee, member.role_id, member.customer_location, [adminRole.id]]), /roles de empleado/);
    await db.exec("reset role");
    await db.exec(await readFile(new URL("../supabase/migrations/20261202230000_credit_product_catalog.sql", import.meta.url), "utf8"));
    await login(employee);
    const stock = JSON.stringify([{ code: "12-0291", display_name: "Producto de prueba", sale_unit: "CASE", pieces: 24 }]);
    assert.equal((await query("select import_credit_products($1,$2::jsonb) as imported", [company, stock]))[0].imported, 1);
    await query("select import_credit_products($1,$2::jsonb)", [company, JSON.stringify([{ code: "12-0291", display_name: "Nombre actualizado" }])]);
    assert.deepEqual(await query("select code, display_name, sale_unit, pieces from credit_products"), [
      { code: "12-0291", display_name: "Nombre actualizado", sale_unit: "CASE", pieces: 24 },
    ]);
    await login(other);
    assert.deepEqual(await query("select code from credit_products"), []);
    await assert.rejects(query("select import_credit_products($1,$2::jsonb)", [company, stock]), /Sin acceso/);
  } finally {
    await db.close();
  }
});
