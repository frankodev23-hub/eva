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
    await db.exec(await readFile(new URL("../supabase/migrations/20261203003000_receivables_customer_assignments.sql", import.meta.url), "utf8"));
    const receivables = "select * from receivables_customer_assignments($1, array['BRAVO SUPERMARKET CLIFTON'])";
    await login(owner);
    assert.equal((await query(receivables, [company])).length, 1);
    await query(assign, [company, employee, member.role_id, member.customer_location]);
    await login(employee);
    assert.equal((await query(receivables, [company])).length, 1);
    assert.deepEqual(await query(receivables, [otherCompany]), []);
    await login(other);
    assert.deepEqual(await query(receivables, [company]), []);
    await db.exec("reset role");
    await db.exec(await readFile(new URL("../supabase/migrations/20261203004000_locations_and_sales_visits.sql", import.meta.url), "utf8"));
    const assignLocations = "select update_employee_with_locations($1,$2,$3,$4,'',true,array['collections','credits_returns'],array[]::uuid[],array['Pennsylvania'])";
    await login(other);
    await assert.rejects(query(assignLocations, [company, employee, member.role_id, "New Jersey"]));
    await login(owner);
    await query(assignLocations, [company, employee, member.role_id, "New Jersey"]);
    assert.deepEqual(await query("select additional_locations from company_members where company_id=$1 and user_id=$2", [company, employee]),
      [{ additional_locations: ["Pennsylvania"] }]);
    await query("select import_customers($1,'visitas.xlsx',$2::jsonb,false)", [company, JSON.stringify([
      { internal_id: "1001", fields: { "CAD Territory": "Clifton", "Sales Rep": "Rep Dos" } },
    ])]);
    const saveVisit = "select save_sales_route_visit($1,'1001','2026-12-03','visited','cash',20,'Confirmar entrega',true)";
    await query(saveVisit, [company]);
    await login(employee);
    assert.deepEqual(await query("select outcome,payment,needs_followup from sales_route_visits"),
      [{ outcome: "visited", payment: "cash", needs_followup: true }]);
    await assert.rejects(query(saveVisit, [company]));
    await login(other);
    assert.deepEqual(await query("select outcome from sales_route_visits"), []);
    await db.exec("reset role");
    await db.exec(await readFile(new URL("../supabase/migrations/20261203005000_field_operations.sql", import.meta.url), "utf8"));
    const snapshotSql = "select save_receivables_snapshot($1,$2::jsonb,$3)";
    const snapshots = "select payload from receivables_snapshots where company_id=$1";
    await login(employee);
    const cached = { customers: [{ name: "BRAVO SUPERMARKET CLIFTON" }], missing: 0 };
    await query(snapshotSql, [company, JSON.stringify(cached), "2026-12-01T08:00:00Z"]);
    await query(snapshotSql, [company, JSON.stringify({ customers: [] }), "2026-12-01T07:00:00Z"]);
    assert.deepEqual(await query(snapshots, [company]), [{ payload: cached }]);
    await assert.rejects(query(snapshotSql, [company, JSON.stringify({ customers: [{ name: "Fuera de locación" }] }), "2026-12-01T08:00:00Z"]));
    await login(other);
    assert.deepEqual(await query(snapshots, [company]), []);
    await login(seller);
    await query("select save_sales_visit_result($1,'1001','2026-12-03','visited','cash',20,'Seguimiento',true,$2::jsonb,null)", [
      company, JSON.stringify({ collections: "Confirmar pago" }),
    ]);
    await login(employee);
    assert.ok((await query("select body from customer_notifications_inbox($1,false)", [company])).some((row) => row.body === "Confirmar pago"));
    await login(owner);
    await query("insert into driver_route_assignments values ($1,$2,'Driver Test')", [company, driver]);
    await query("insert into billing_route_folders (company_id,name,route_date,sheets) values ($1,'Field test','2026-12-04',$2::jsonb)", [company,
      JSON.stringify([{ id: "sheet1", header: { route: "Clifton", driver: "Driver Test" }, rows: [
        { key: "row1", customer: "Bravo Supermarket Clifton", document: "INV123", kind: "INVOICE" },
      ] }])]);
    const driverStops = "select invoice,outcome from driver_delivery_stops($1,'2026-12-04')";
    const saveDelivery = "select save_driver_delivery($1,'2026-12-04','sheet1','row1','delivered','cash',12,'Entregado',false,false)";
    await login(driver);
    assert.deepEqual(await query(driverStops, [company]), [{ invoice: "INV123", outcome: null }]);
    await query(saveDelivery, [company]);
    await query(saveDelivery, [company]);
    assert.deepEqual(await query(driverStops, [company]), [{ invoice: "INV123", outcome: "delivered" }]);
    await login(other);
    assert.deepEqual(await query(driverStops, [company]), []);
    await assert.rejects(query(saveDelivery, [company]));
    await login(employee);
    assert.deepEqual(await query("select invoice,outcome from receivables_delivery_results($1,'2026-12-04')", [company]),
      [{ invoice: "INV123", outcome: "delivered" }]);
    await login(employee);
    await db.exec("reset role");
    await db.exec(await readFile(new URL("../supabase/migrations/20261203006000_sales_dashboard.sql", import.meta.url), "utf8"));
    const saveSales = "select save_sales_invoice_month($1,'2026-12-01',$2::jsonb,$3)";
    const savedRows = JSON.stringify([{ number: "INV123", customer: "Bravo Supermarket Clifton", id: "123", amount: 1200 }]);
    await login(owner);
    await query(saveSales, [company, savedRows, "2026-12-02T08:00:00Z"]);
    await query(saveSales, [company, "[]", "2026-12-01T08:00:00Z"]);
    const cachedSales = "select * from cached_sales_invoice($1,'INV123')";
    assert.deepEqual(await query(cachedSales, [company]), [{ number: "INV123", customer: "Bravo Supermarket Clifton", invoice_id: "123" }]);
    const dashboardCounts = "select customer_dashboard_counts($1,true) as counts";
    assert.ok((await query(dashboardCounts, [company]))[0].counts.customers > 0);
    await login(employee);
    assert.deepEqual(await query(cachedSales, [company]), []);
    await assert.rejects(query(saveSales, [company, savedRows, "2026-12-02T08:00:00Z"]));
    await login(other);
    assert.deepEqual(await query(dashboardCounts, [company]), [{ counts: { customers: 0, locations: 0, routes: 0, withoutSeller: 0 } }]);
    await login(employee);
    await db.exec("reset role");
    await db.exec(await readFile(new URL("../supabase/migrations/20261203007000_customer_catalog_filters.sql", import.meta.url), "utf8"));
    const filters = "select * from filtered_customer_catalog($1,'Bravo',0,$2,'','Clifton','Rep Dos','')";
    await login(owner);
    assert.deepEqual((await query(filters, [company, false])).map((row) => row.internal_id), ["1001"]);
    const [sharedCustomer] = await query(filters, [company, true]);
    assert.equal(sharedCustomer.fields["CAD Territory"], "Clifton");
    assert.equal(sharedCustomer.fields["Billing City"], undefined);
    const optionsSql = "select customer_catalog_filter_options($1,false) as options";
    assert.ok((await query(optionsSql, [company]))[0].options.route.includes("Clifton"));
    await login(other);
    assert.deepEqual(await query(filters, [company, true]), []);
    assert.deepEqual((await query(optionsSql, [company]))[0].options, { location: [], route: [], seller: [], terms: [] });
    await login(employee);
    await db.exec("reset role");
    await db.exec(await readFile(new URL("../supabase/migrations/20261203008000_customer_quick_view.sql", import.meta.url), "utf8"));
    const customerDetails = "select discount_percent,business_hours from customer_eva_details where company_id=$1";
    const financialView = "select kind,documents from customer_financial_snapshots where company_id=$1 and customer_id='1001'";
    const saveFinances = "select save_customer_financial_snapshot($1,'1001','credits',$2::jsonb,$3)";
    await login(owner);
    await query("insert into customer_eva_details values($1,'1001',2,'Lun–vie 9–17')", [company]);
    await assert.rejects(query("update customer_eva_details set discount_percent=101 where company_id=$1", [company]));
    const credits = [{ number: "CM123", cents: -250, id: "100" }];
    await query(saveFinances, [company, JSON.stringify(credits), "2026-12-02T08:00:00Z"]);
    await query(saveFinances, [company, "[]", "2026-12-01T08:00:00Z"]);
    assert.deepEqual(await query(financialView, [company]), [{ kind: "credits", documents: credits }]);
    await login(employee);
    assert.deepEqual(await query(customerDetails, [company]), [{ discount_percent: "2.00", business_hours: "Lun–vie 9–17" }]);
    assert.deepEqual(await query(financialView, [company]), []);
    await login(other);
    assert.deepEqual(await query(customerDetails, [company]), []);
    await assert.rejects(query(saveFinances, [company, "[]", "2026-12-02T08:00:00Z"]));
    await login(employee);
    const accessFinances = "select can_read_customer_finances($1,'1001') as allowed";
    await assert.rejects(query(accessFinances, [company]), /permission denied for schema private/);
    await db.exec("reset role");
    await db.exec(await readFile(new URL("../supabase/migrations/20261203009000_customer_finance_access.sql", import.meta.url), "utf8"));
    await login(owner);
    assert.deepEqual(await query(accessFinances, [company]), [{ allowed: true }]);
    await login(other);
    assert.deepEqual(await query(accessFinances, [company]), [{ allowed: false }]);
    await login(employee);
    await db.exec("reset role");
    await db.exec(await readFile(new URL("../supabase/migrations/20261203010000_shared_receivables.sql", import.meta.url), "utf8"));
    await login(owner);
    const companyPortfolio = { customers: [
      { name: "BRAVO SUPERMARKET CLIFTON", location: "dato anterior", invoices: [{ number: "INV123" }] },
      { name: "Cliente sin asignación comprobada", location: "New Jersey", invoices: [{ number: "INV999" }] },
    ], missing: 2 };
    await query("select save_receivables_snapshot($1,$2::jsonb,$3)", [company, JSON.stringify(companyPortfolio), "2026-12-03T08:00:00Z"]);
    const companySnapshot = "select load_receivables_snapshot($1) as snapshot";
    assert.deepEqual((await query(companySnapshot, [company]))[0].snapshot, companyPortfolio);
    await db.exec("reset role");
    await query("delete from receivables_snapshots where company_id=$1 and user_id=$2", [company, employee]);
    await login(employee);
    const sharedPortfolio = (await query(companySnapshot, [company]))[0].snapshot;
    assert.deepEqual(sharedPortfolio.customers.map((customer) => customer.invoices[0].number), ["INV123"]);
    assert.equal(sharedPortfolio.customers[0].location, "Pennsylvania");
    assert.equal(sharedPortfolio.missing, 0);
    await login(other);
    await assert.rejects(query(companySnapshot, [company]), /Sin acceso/);
    await login(employee);
    await db.exec("reset role");
    for (const migration of ["20261203011000_shared_customer_balances.sql", "20261203012000_combined_field_roles.sql"]) {
      await db.exec(await readFile(new URL(`../supabase/migrations/${migration}`, import.meta.url), "utf8"));
    }
    await login(owner);
    const bulk = JSON.stringify([{ number: "CM456", customer: "BRAVO SUPERMARKET CLIFTON", cents: -275, id: "456" }]);
    const saveBulk = "select save_company_credit_cache($1,$2::jsonb,now())";
    await query(saveBulk, [company, bulk]);
    const summarize = "select kind,documents from load_customer_financial_summary($1,'1001')";
    await login(employee);
    assert.deepEqual((await query(summarize, [company])).find(({ kind }) => kind === "credits").documents,
      [{ number: "CM456", cents: -275, id: "456" }]);
    await assert.rejects(query(saveBulk, [company, bulk]), /Sin acceso/);
    await login(other);
    assert.deepEqual(await query(summarize, [company]), []);
    await login(owner);
    await query("select update_employee_with_locations($1,$2,$3,'New Jersey','Rep Dos',true,array['collections','credits_returns'],array[$4]::uuid[],array['Pennsylvania'])",
      [company, employee, member.role_id, roles.Ventas]);
    assert.deepEqual(await query("select sales_rep from company_members where company_id=$1 and user_id=$2", [company, employee]), [{ sales_rep: "Rep Dos" }]);
    await login(employee);
    await db.exec("reset role");
    for (const migration of ["20261203013000_profile_photos.sql", "20261203014000_profile_role_and_credit_polish.sql"]) {
      await db.exec(await readFile(new URL(`../supabase/migrations/${migration}`, import.meta.url), "utf8"));
    }
    await login(owner);
    await query("insert into storage.objects values ('eva-profile-photos',$1)", [owner + "/avatar"]);
    await assert.rejects(query("insert into storage.objects values ('eva-profile-photos',$1)", [employee + "/avatar"]));
    const sharedCredit = [{ number: "CM999", cents: -625, id: "999" }];
    await query("select save_customer_financial_snapshot($1,'1001','credits',$2::jsonb,now()+interval '1 second')", [company, JSON.stringify(sharedCredit)]);
    await login(employee);
    assert.deepEqual(await query("select name from storage.objects where bucket_id='eva-profile-photos'"), []);
    assert.deepEqual((await query(summarize, [company])).find(({ kind }) => kind === "credits").documents, sharedCredit);
    await login(other);
    assert.deepEqual(await query(summarize, [company]), []);
    await login(employee);
    await db.exec("reset role");
    await db.exec(await readFile(new URL("../supabase/migrations/20261203015000_transaction_archive.sql", import.meta.url), "utf8"));
    const beginArchive = "select start_eva_transaction_archive($1,$2) as batch";
    const stageArchive = "select stage_eva_transaction_archive($1,$2,$3,$4,$5,$6::jsonb)";
    const finishArchive = "select finish_eva_transaction_archive($1,$2)";
    await assert.rejects(query(beginArchive, [company, true]), /administrador/);
    await login(owner);
    await assert.rejects(query(beginArchive, [company, false]), /carga histórica/);
    const [{ batch: firstArchive }] = await query(beginArchive,[company,true]);
    await assert.rejects(query(beginArchive,[company,true]), /sincronización activa/);
    const oldInvoice = { id: "900", number: "INV900", customer: "BRAVO SUPERMARKET CLIFTON", date: "2000-03-01", balance: 700, amount: 1200 };
    const oldCredit = { id: "901", number: "CM901", customer: oldInvoice.customer, date: oldInvoice.date, balance: 350 };
    await query(stageArchive,[company,firstArchive.id,"invoice",firstArchive.from,firstArchive.to,JSON.stringify([oldInvoice])]);
    await assert.rejects(query(finishArchive,[company,firstArchive.id]), /Faltan períodos/);
    await query(stageArchive,[company,firstArchive.id,"credit",firstArchive.from,firstArchive.to,JSON.stringify([oldCredit])]);
    await query(finishArchive,[company,firstArchive.id]);
    const [{ batch: nextArchive }] = await query(beginArchive,[company,false]);
    assert.equal(nextArchive.to, (await query("select ((now() at time zone 'America/New_York')::date+7)::text as day"))[0].day);
    for (const kind of ["invoice","credit"]) await query(stageArchive,[company,nextArchive.id,kind,nextArchive.from,nextArchive.to,"[]"]);
    await query(finishArchive,[company,nextArchive.id]);
    await db.exec("reset role");
    await query("update customer_financial_snapshots set queried_at='2001-01-01' where company_id=$1", [company]);
    await login(employee);
    const historicalRows = await query(summarize,[company]);
    assert.ok(historicalRows.some(({ kind, documents }) => kind === "credits" && documents.some((row) => row.number === "CM901" && row.cents === -350)));
    assert.ok((await query(companySnapshot,[company]))[0].snapshot.customers.some(({ invoices }) => invoices.some((row) => row.number === "INV900")));

    await db.exec("reset role");
    await db.exec(await readFile(new URL("../supabase/migrations/20261203016000_archive_2020_to_today.sql", import.meta.url), "utf8"));
    await login(owner);
    const [{ batch: revisedArchive }] = await query(beginArchive, [company, true]);
    assert.equal(revisedArchive.from, "2020-01-01");
    assert.equal(revisedArchive.to, (await query("select ((now() at time zone 'America/New_York')::date)::text as day"))[0].day);
    const byEntityId = { id: "235218", number: "CM235218", customer: "Different NetSuite display name",
      customerId: "1001", date: "2020-01-01", balance: 3702 };
    const foreignEntity = { ...byEntityId, id: "235219", number: "CM235219", customer: oldInvoice.customer, customerId: "1002" };
    await query(stageArchive, [company,revisedArchive.id,"invoice",revisedArchive.from,revisedArchive.to,"[]"]);
    await query(stageArchive, [company,revisedArchive.id,"credit",revisedArchive.from,revisedArchive.to,JSON.stringify([byEntityId, foreignEntity])]);
    await query(finishArchive, [company,revisedArchive.id]);
    await login(employee);
    const latestCredits = (await query(summarize,[company])).find(({ kind }) => kind === "credits").documents;
    assert.ok(latestCredits.some((row) => row.number === "CM235218" && row.cents === -3702));
    assert.ok(!latestCredits.some((row) => row.number === "CM235219"));
    await db.exec("reset role");
    await db.exec(await readFile(new URL("../supabase/migrations/20261203017000_transaction_csv_and_weekly_sync.sql", import.meta.url), "utf8"));
    await login(employee);
    await assert.rejects(query(beginArchive, [company, true]), /administrador/);
    await login(owner);
    const [{ batch: weekly }] = await query(beginArchive, [company, false]);
    const [bounds] = await query("select ((now() at time zone 'America/New_York')::date-7)::text as first, ((now() at time zone 'America/New_York')::date+7)::text as last");
    assert.equal(weekly.from, bounds.first);
    assert.equal(weekly.to, bounds.last);
    const weeklyInvoice = { id: "781", kind: "invoice", type: "Invoice", number: "INV781",
      customer: oldInvoice.customer, customerId: "1001", date: weekly.from, balance: 125, amount: 650 };
    const otherType = { id: "782", kind: "other", type: "Customer Deposit", number: "DEP782",
      customer: "", date: weekly.from, balance: null, amount: 400 };
    await query(stageArchive, [company,weekly.id,"invoice",weekly.from,weekly.to,JSON.stringify([weeklyInvoice])]);
    await query(stageArchive, [company,weekly.id,"credit",weekly.from,weekly.to,"[]"]);
    await assert.rejects(query(finishArchive, [company,weekly.id]), /Faltan períodos/);
    await query(stageArchive, [company,weekly.id,"other",weekly.from,weekly.to,JSON.stringify([otherType])]);
    await query(finishArchive, [company,weekly.id]);
    const archiveLookup = "select * from read_eva_transaction_archive($1,$2,$3)";
    assert.equal((await query(archiveLookup, [company,"other","deposit"]))[0].document.type, "Customer Deposit");
    assert.equal((await query(archiveLookup, [company,"credit","CM235218"])).length, 1);
    await login(other);
    assert.deepEqual(await query(archiveLookup, [company,"other",null]), []);
    assert.deepEqual(await query(archiveLookup, [company,"invoice",null]), []);
    await login(employee);
    assert.deepEqual(await query(archiveLookup, [company,"other",null]), []);
    assert.ok((await query(archiveLookup, [company,"credit","CM235218"])).length > 0);
    assert.deepEqual(await query(archiveLookup, [company,"credit","CM000000"]), []);
    assert.ok((await query("select * from read_eva_sales_archive($1,$2,$3)", [company,weekly.from,weekly.to]))
      .some(({ invoices }) => invoices.some(({ number }) => number === "INV781")));
    await db.exec("reset role");
    await db.exec(await readFile(new URL("../supabase/migrations/20261203018000_transaction_csv_optional_columns.sql", import.meta.url), "utf8"));
    await login(owner);
    const sparse = { id: "", kind: "invoice", type: "Invoice", number: "INV789",
      date: "2020-02-01", created: "2020-02-01", amount: null, balance: null, customer: "" };
    async function saveHistorical(document) {
      const [{ batch }] = await query(beginArchive, [company, true]);
      for (const kind of ["invoice", "credit", "other"]) {
        await query(stageArchive, [company,batch.id,kind,batch.from,batch.to,JSON.stringify(kind==="invoice" ? [document] : [])]);
      }
      await query(finishArchive, [company,batch.id]);
    }
    await saveHistorical(sparse);
    const [savedSparse] = await query(archiveLookup, [company,"invoice","INV789"]);
    assert.match(savedSparse.id, /^csv:/);
    assert.equal(savedSparse.document.balance, undefined);
    await saveHistorical({ ...sparse, id: "789", amount: 2500, balance: 1300 });
    await saveHistorical(sparse);
    const reconciled = await query(archiveLookup, [company,"invoice","INV789"]);
    assert.equal(reconciled.length, 1);
    assert.equal(reconciled[0].id, "789");
    assert.equal(reconciled[0].document.balance, 1300);
    await saveHistorical({ ...sparse, id: "789", csvRows: [sparse, { ...sparse, amount: 125 }] });
    const [withRepeatedRows] = await query(archiveLookup, [company,"invoice","INV789"]);
    assert.equal(withRepeatedRows.document.csvRows.length, 2);
    await db.exec("reset role");
    await db.exec(await readFile(new URL("../supabase/migrations/20261203019000_transaction_sync_optional_columns.sql", import.meta.url), "utf8"));
    await login(owner);
    const [{ batch: sync }] = await query(beginArchive, [company, false]);
    const journal = { kind: "other", type: "Journal", number: "JE5723", date: sync.from, amount: null, balance: null };
    const duplicateJournal = { ...journal, csvRows: [journal, { ...journal, amount: 125 }] };
    for (const kind of ["invoice", "credit", "other"]) {
      await query(stageArchive, [company,sync.id,kind,sync.from,sync.to,JSON.stringify(kind==="other" ? [duplicateJournal] : [])]);
    }
    await query(finishArchive, [company,sync.id]);
    const [savedJournal] = await query(archiveLookup, [company,"other","JE5723"]);
    assert.equal(savedJournal.document.csvRows.length, 2);
    await db.exec("reset role");
    await db.exec(await readFile(new URL("../supabase/migrations/20261203020000_unify_customer_and_receivables_balances.sql", import.meta.url), "utf8"));
    await login(owner);
    const old = { ...sparse, id: "789", customer: oldInvoice.customer, customerId: "1001", amount: 2500, balance: 1300 };
    await saveHistorical(old);
    const stale = [{ number: "INV789", cents: 1300, id: "789" }];
    await query("select save_customer_financial_snapshot($1,'1001','invoices',$2::jsonb,now()+interval '1 second')", [company, JSON.stringify(stale)]);
    const [{ batch: extended }] = await query(beginArchive,[company,false]);
    assert.ok(extended.from <= old.date);
    for (const kind of ["invoice","credit","other"]) {
      await query(stageArchive,[company,extended.id,kind,extended.from,extended.to,
        JSON.stringify(kind === "invoice" ? [{ ...old, balance: 0, status: "Paid In Full" }] : [])]);
    }
    await query(finishArchive,[company,extended.id]);
    await db.exec("reset role");
    await query("update customer_financial_snapshots set queried_at=now()+interval '1 day' where company_id=$1 and customer_id='1001' and kind='invoices'", [company]);
    await query("update receivables_snapshots set updated_at=now()+interval '1 day', payload=$2::jsonb where company_id=$1 and scope='business'",
      [company,JSON.stringify({ customers: [{ name: oldInvoice.customer, invoices: [{ number: "INV789", balance: 1300 }] }], missing: 0 })]);
    await login(owner);
    const summaryAfter = (await query(summarize,[company])).find(({ kind }) => kind === "invoices").documents;
    assert.ok(!summaryAfter.some(({ number }) => number === "INV789"));
    const after = (await query(companySnapshot,[company]))[0].snapshot;
    assert.ok(!after.customers.some(({ invoices }) => invoices.some(({ number }) => number === "INV789")));
    await saveHistorical(old);
    await db.exec("reset role");
    await db.exec(await readFile(new URL("../supabase/migrations/20261203021000_daily_window_fast_receivables.sql", import.meta.url), "utf8"));
    await login(owner);
    const [{ batch: daily }] = await query(beginArchive, [company,false]);
    const [dailyBounds] = await query("select ((now() at time zone 'America/New_York')::date-1)::text as first, ((now() at time zone 'America/New_York')::date+7)::text as last");
    assert.equal(daily.from, dailyBounds.first);
    assert.equal(daily.to, dailyBounds.last);
    for (const kind of ["invoice","credit","other"]) {
      await query(stageArchive,[company,daily.id,kind,daily.from,daily.to,"[]"]);
    }
    await query(finishArchive,[company,daily.id]);
    const savedReceivables = (await query(companySnapshot,[company]))[0].snapshot;
    assert.ok(savedReceivables.customers.some(({ invoices }) => invoices.some(({ number, balance }) => number === "INV789" && balance === 1300)));
    await db.exec("reset role");
    await db.exec(await readFile(new URL("../supabase/migrations/20261203022000_selected_sync_and_exact_document.sql", import.meta.url), "utf8"));
    await login(owner);
    const beginSelected = "select start_eva_selected_transaction_sync($1,$2,$3) as batch";
    const [{ batch: exact }] = await query(beginSelected,[company,"invoice","INV789"]);
    await assert.rejects(query(beginSelected,[company,"credit",null]), /sincronización activa/);
    await assert.rejects(query(stageArchive,[company,exact.id,"invoice",exact.from,exact.to,
      JSON.stringify([{ ...old, number: "INV788", balance: 0 }])]), /lote tiene documentos/i);
    for (const kind of ["invoice","credit","other"]) {
      await query(stageArchive,[company,exact.id,kind,exact.from,exact.to,
        JSON.stringify(kind==="invoice" ? [{ ...old, balance: 0 }] : [])]);
    }
    assert.equal(Number((await query(finishArchive,[company,exact.id]))[0].finish_eva_transaction_archive), 1);
    const afterExact = (await query(companySnapshot,[company]))[0].snapshot;
    assert.ok(!afterExact.customers.some(({ invoices }) => invoices.some(({ number }) => number === "INV789")));
    await db.exec("reset role");
    await db.exec(await readFile(new URL("../supabase/migrations/20261203023000_verified_credit_availability.sql", import.meta.url), "utf8"));
    await login(owner);
    const [{ batch: legacyCredits }] = await query(beginArchive,[company,true]);
    const credit = { ...old, kind: "credit", type: "Credit Memo", id: "790", number: "CM235702", status: "Fully Applied", balance: 14649 };
    const openCredit = { ...credit, id: "791", number: "CM235703", status: "Open", balance: 2552 };
    for (const kind of ["invoice","credit","other"]) {
      await query(stageArchive,[company,legacyCredits.id,kind,legacyCredits.from,legacyCredits.to,
        JSON.stringify(kind==="credit" ? [credit, openCredit] : [])]);
    }
    await query(finishArchive,[company,legacyCredits.id]);
    const available = (await query(summarize,[company])).find(({ kind }) => kind === "credits").documents;
    assert.ok(!available.some(({ number }) => number === "CM235702"));
    assert.ok(available.some(({ number, cents }) => number === "CM235703" && cents === -2552));
    const recheck = await query("select * from eva_older_credits_to_verify($1,$2)",[company,daily.from]);
    assert.ok(recheck.some(({ number }) => number === "CM235703"));
    assert.ok(!recheck.some(({ number }) => number === "CM235702"));
    await login(employee);
    await db.exec("reset role");
    await db.exec(await readFile(new URL("../supabase/migrations/20261203024000_member_netsuite_sync.sql", import.meta.url), "utf8"));
    const syncCatalog = "select sync_eva_customer_catalog($1,$2::jsonb,false) as result";
    await login(other);
    await assert.rejects(query(beginSelected,[company,"invoice",null]), /Sin acceso/);
    await assert.rejects(query(syncCatalog,[company,"[]"]), /Sin acceso/);
    await login(employee);
    await assert.rejects(query(beginArchive,[company,true]), /Sin acceso/);
    await assert.rejects(query("select import_customers($1,'manual.xlsx','[]'::jsonb,true)",[company]));
    const [{ result: catalog }] = await query(syncCatalog,[company,JSON.stringify([
      { internal_id: "989898", fields: { "Name": "Prueba de catálogo sincronizado" } },
    ])]);
    assert.equal(catalog.created, 1);
    const [{ batch: employeeSync }] = await query(beginSelected,[company,"credit","CM235703"]);
    for (const kind of ["invoice","credit","other"]) {
      await query(stageArchive,[company,employeeSync.id,kind,employeeSync.from,employeeSync.to,
        JSON.stringify(kind==="credit" ? [{ ...openCredit, status: "Fully Applied", balance: 0 }] : [])]);
    }
    assert.equal(Number((await query(finishArchive,[company,employeeSync.id]))[0].finish_eva_transaction_archive), 1);
    const employeeCredits = (await query(summarize,[company])).find(({ kind }) => kind === "credits").documents;
    assert.ok(!employeeCredits.some(({ number }) => number === "CM235703"));
    await db.exec("reset role");
    await db.exec(await readFile(new URL("../supabase/migrations/20261204000000_automatic_netsuite_sync.sql", import.meta.url), "utf8"));
    await db.exec(await readFile(new URL("../supabase/migrations/20261204001000_billing_open_documents.sql", import.meta.url), "utf8"));
    const billingOpen = "select * from read_eva_billing_documents($1,$2,$3)";
    await login(owner);
    const [{ batch: billingHistory }] = await query(beginArchive,[company,true]);
    const invoiceForBilling = { ...old, id: "792", number: "INV123792", status: "Open" };
    for (const kind of ["invoice","credit","other"]) {
      const records = kind === "invoice" ? [invoiceForBilling] : kind === "credit" ? [credit, openCredit] : [];
      await query(stageArchive,[company,billingHistory.id,kind,billingHistory.from,billingHistory.to,JSON.stringify(records)]);
    }
    await query(finishArchive,[company,billingHistory.id]);
    const billingNumbers = (await query(billingOpen,[company,old.date,old.date])).map(({ document }) => document.number);
    assert.deepEqual(billingNumbers, ["CM235703","INV123792"]);
    await login(other);
    assert.deepEqual(await query(billingOpen,[company,old.date,old.date]), []);
    await db.exec("reset role");
    await db.exec(await readFile(new URL("../supabase/migrations/20261204002000_netsuite_sync_on_entry.sql", import.meta.url), "utf8"));
    const claimOnEntry = "select claim_eva_netsuite_sync($1,true) as lease";
    const claimAuto = "select claim_eva_netsuite_sync($1) as lease";
    const lastAuto = "select last_eva_netsuite_sync($1) as completed";
    const releaseAuto = "select release_eva_netsuite_sync($1,$2,$3)";
    await login(employee);
    const [{ lease }] = await query(claimAuto,[company]);
    assert.ok(lease);
    await login(owner);
    assert.equal((await query(claimAuto,[company]))[0].lease, null);
    assert.equal((await query(claimOnEntry,[company]))[0].lease, null);
    await query(releaseAuto,[company,lease,true]);
    assert.equal((await query(lastAuto,[company]))[0].completed, null);
    await login(employee);
    await query(releaseAuto,[company,lease,true]);
    const [{ completed }] = await query(lastAuto,[company]);
    assert.ok(completed);
    assert.equal((await query(claimAuto,[company]))[0].lease, null);
    const [{ lease: entryLease }] = await query(claimOnEntry,[company]);
    assert.ok(entryLease && entryLease !== lease);
    await query(releaseAuto,[company,entryLease,false]);
    await db.exec("reset role");
    await query("update private.eva_netsuite_sync_schedule set started_at=now()-interval '5 minutes' where company_id=$1",[company]);
    await login(owner);
    const [{ lease: nextLease }] = await query(claimAuto,[company]);
    assert.ok(nextLease && nextLease !== lease);
    await query(releaseAuto,[company,nextLease,false]);
    assert.deepEqual((await query(lastAuto,[company]))[0].completed, completed);
    await login(other);
    await assert.rejects(query(claimAuto,[company]), /Sin acceso/);
    assert.equal((await query(lastAuto,[company]))[0].completed, null);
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
    await db.exec("reset role");
    for (const migration of ["20261203000000_credit_product_master.sql", "20261203001000_credit_product_optional_fields.sql",
      "20261204003000_mobile_credit_drafts.sql", "20261204004000_alphanumeric_product_upc.sql", "20261204005000_product_upc_dots.sql",
      "20261204006000_product_sales_history.sql", "20261204007000_product_sales_optional_fields.sql", "20261204008000_product_sales_mixed_amounts.sql", "20261204009000_product_sales_weekend_sync.sql"]) {
      await db.exec(await readFile(new URL(`../supabase/migrations/${migration}`, import.meta.url), "utf8"));
    }
    await login(employee);
    await query("select replace_credit_products($1,$2::jsonb)", [company, JSON.stringify([
      { code: "12-0291", display_name: "Producto UPC", upc_code: "7.80746E+11", base_price: 1.23 },
    ])]);
    assert.deepEqual(await query("select upc_code from credit_products where code='12-0291'"), [{ upc_code: "7.80746E+11" }]);
    const [{ id: savedCredit }] = await query(
      "insert into credit_drafts(company_id,credit_date,po,customer_name,details) values ($1,'2026-12-04','PO-1','Cliente','{}') returning id", [company]);
    assert.ok(savedCredit);
    await query("update credit_drafts set po='PO-2' where id=$1", [savedCredit]);
    assert.deepEqual(await query("select po from credit_drafts where id=$1", [savedCredit]), [{ po: "PO-2" }]);
    await login(other);
    assert.deepEqual(await query("select id from credit_drafts where id=$1", [savedCredit]), []);
    const productRows = JSON.stringify([{ date: "2026-12-04", invoice: "INV369224", customer: "Example",
      customer_id: "1001", code: "12-0291", description: "Producto UPC", quantity: "1", unit_price: "0", total: "0", seller: "" }]);
    const writeProducts = "select save_eva_product_sales($1,$2::jsonb,null,null) as imported";
    const readProducts = "select invoice from read_eva_customer_products($1,'1001','INV369224',null,null,0)";
    const readCreditPrices = "select sales_price from read_eva_credit_product_sales($1,'12-0291',array['1001'],0)";
    await assert.rejects(query(writeProducts,[company,productRows]), /Sin acceso/);
    assert.deepEqual(await query(readProducts,[company]), []);
    assert.deepEqual(await query(readCreditPrices,[company]), []);
    await login(employee);
    assert.equal((await query(writeProducts,[company,productRows]))[0].imported, 1);
    assert.equal((await query(writeProducts,[company,productRows]))[0].imported, 0);
    const withoutPrice = JSON.stringify([{ ...JSON.parse(productRows)[0], invoice: "", customer: "", quantity: null, unit_price: null, total: null }]);
    assert.equal((await query(writeProducts,[company,withoutPrice]))[0].imported, 1);
    assert.deepEqual((await query(readCreditPrices,[company])).map(({ sales_price }) => Number(sales_price)), [0]);
    await login(owner);
    const adjustment = JSON.stringify([{ ...JSON.parse(productRows)[0], invoice: "INV-DISCOUNT", quantity: null,
      unit_price: "-5", total: "-349.84", raw_values: { quantity: "." } }]);
    assert.equal((await query(writeProducts,[company,adjustment]))[0].imported, 1);
    const [discount] = await query("select unit_price,raw_values from read_eva_customer_products($1,'1001','INV-DISCOUNT',null,null,0)",[company]);
    assert.equal(Number(discount.unit_price), -5);
    assert.deepEqual(discount.raw_values,{ quantity: "." });
    assert.deepEqual((await query(readCreditPrices,[company])).map(({ sales_price }) => Number(sales_price)), [0]);
    assert.deepEqual(await query(readProducts,[company]), [{ invoice: "INV369224" }]);
    await db.exec("reset role");
    await db.exec(await readFile(new URL("../supabase/migrations/20261204010000_seller_and_driver_workspaces.sql", import.meta.url), "utf8"));
    const list = "select internal_id from filtered_customer_catalog($1,'',0,true,null,null,null,null)";
    const day = "((now() at time zone 'America/New_York')::date - 1)";
    const routeDay = `select invoice,customer_id from driver_route_day($1,${day})`;
    await login(owner);
    const [{ id: managementRole }] = await query("select id from company_roles where company_id=$1 and name='Venta'", [company]);
    const [{ id: sellerRole }] = await query("select id from company_roles where company_id=$1 and name='Vendedor'", [company]);
    await query("select update_employee_with_assignment($1,$2,$3,'','Rep Dos',true)", [company, seller, sellerRole]);
    await query(`insert into billing_route_folders(company_id,name,route_date,sheets) values($1,'Current driver route',${day},$2::jsonb) on conflict(company_id,route_date) where route_date is not null do update set sheets=excluded.sheets`, [
      company, JSON.stringify([
        { id: "assigned", header: { route: "Clifton", driver: "Driver Test" }, rows: [
          { key: "one", customer: "Bravo Supermarket Clifton", document: "INV123", kind: "INVOICE" },
        ] },
        { id: "unassigned", header: { route: "Other", driver: "Someone Else" }, rows: [
          { key: "two", customer: "Bravo Supermarket Clifton", document: "INV999", kind: "INVOICE" },
        ] },
      ]),
    ]);
    await db.exec("reset role");
    await query(`insert into public.eva_transaction_archive(company_id,kind,record_id,transaction_date,document)
      values($1,'credit','9999999901','2026-12-03',$2::jsonb),($1,'credit','9999999902','2026-12-03',$3::jsonb),
        ($1,'invoice','9999999903','2026-12-03',$4::jsonb)`, [company,
      JSON.stringify({ number: "CM9999999901", customerId: "1001", date: "2026-12-03", amount: -1000, balance: 1000, status: "Open" }),
      JSON.stringify({ number: "CM9999999902", customerId: "1002", date: "2026-12-03", amount: -1100, balance: 1100, status: "Open" }),
      JSON.stringify({ number: "INV9999999903", customerId: "1002", date: "2026-12-03", seller: "Rep Dos", amount: 9000, balance: 9000, status: "Open" }),
    ]);
    await login(owner);
    const fullCatalog = await query(list,[company]);
    await login(seller);
    const sellerCatalog = await query(list,[company]);
    assert.ok(sellerCatalog.some(({ internal_id }) => internal_id === "1001"));
    assert.ok(sellerCatalog.length < fullCatalog.length);
    assert.ok((await query("select id from read_eva_customer_documents($1,'1001','credit',0)",[company])).some(({ id }) => id === "9999999901"));
    assert.deepEqual(await query("select id from read_eva_customer_documents($1,'1002','credit',0)",[company]), []);
    assert.deepEqual(await query("select id from read_eva_transaction_archive($1,'invoice','INV9999999903')",[company]), []);
    const [visit] = await query("select id from sales_route_visits where customer_id='1001' and visit_date='2026-12-03'");
    await query("select reorder_sales_visits($1,'2026-12-03',array[$2]::uuid[])",[company,visit.id]);
    await assert.rejects(query("select reorder_sales_visits($1,'2026-12-04',array[$2]::uuid[])",[company,visit.id]));
    assert.deepEqual(await query(routeDay,[company]), []);
    await login(driver);
    assert.deepEqual(await query(routeDay,[company]), [{ invoice: "INV123", customer_id: "1001" }]);
    assert.deepEqual(await query(list,[company]), []);
    assert.equal((await query("select can_read_customer_finances($1,'1001') as allowed",[company]))[0].allowed,true);
    assert.equal((await query("select can_read_customer_finances($1,'1002') as allowed",[company]))[0].allowed,false);
    assert.deepEqual(await query("select invoice from driver_route_day($1,'2100-01-01')",[company]), []);
    await login(owner);
    await query("select update_employee_with_assignment($1,$2,$3,'','',true)", [company, employee, managementRole]);
    const generalCatalog = await query(list,[company]);
    await login(employee);
    assert.deepEqual(await query(list,[company]), generalCatalog);
    await db.exec("reset role");
    await db.exec(await readFile(new URL("../supabase/migrations/20261204011000_sales_general_and_driver_history.sql", import.meta.url), "utf8"));
    await login(owner);
    assert.deepEqual((await query("select name from company_roles where company_id=$1 and lower(name) in ('venta','ventas','ventas general') order by name",[company])).map(({ name }) => name),
      ["Ventas General"]);
    const newRole = "select r.name from company_members m join company_roles r on r.company_id=m.company_id and r.id=m.role_id where m.company_id=$1 and m.user_id=$2";
    assert.deepEqual(await query(newRole,[company,employee]),[{ name: "Ventas General" }]);
    assert.deepEqual(await query(newRole,[company,seller]),[{ name: "Vendedor" }]);
    const history = `select driver,route,stops from admin_driver_route_history($1,${day},${day},'Driver Test',0)`;
    assert.deepEqual(await query(history,[company]),[{ driver: "Driver Test", route: "Clifton", stops: 1 }]);
    await login(employee);
    assert.deepEqual(await query(list,[company]),generalCatalog);
    assert.deepEqual(await query(history,[company]),[]);
    await login(seller);
    assert.deepEqual(await query(list,[company]),sellerCatalog);
    assert.deepEqual(await query(history,[company]),[]);
    await db.exec("reset role");
    await db.exec(await readFile(new URL("../supabase/migrations/20261204012000_seller_catalog_and_delivery_updates.sql", import.meta.url), "utf8"));
    await login(seller);
    assert.deepEqual(await query(list,[company]),sellerCatalog);
    assert.deepEqual((await query("select internal_id from seller_customer_catalog($1,'',0,null,null,0)",[company])).map(({internal_id})=>internal_id).sort(),
      sellerCatalog.map(({internal_id})=>internal_id).sort());
    await db.exec("reset role");
    await query(`insert into eva_transaction_archive(company_id,kind,record_id,transaction_date,document)
      select $1,'invoice','9999999909',current_date-20,jsonb_build_object('customerId','1001','number','INV9999999909',
        'due',(now() at time zone 'America/New_York')::date-20,'balance',320,'status','Open')`,[company]);
    await login(seller);
    assert.ok((await query("select overdue_cents from seller_customer_catalog($1,'',0,null,null,8) where internal_id='1001'",[company]))
      .some(({overdue_cents})=>Number(overdue_cents)>=320));
    const detail = `select invoice from eva_delivery_detail($1,${day},'assigned')`;
    assert.deepEqual(await query(detail,[company]),[{invoice:"INV123"}]);
    await login(driver);
    assert.deepEqual(await query(detail,[company]),[{invoice:"INV123"}]);
    await assert.rejects(query(`select record_driver_delivery($1,${day},'assigned','one','delivered','unpaid',null,'',false,false,null,null,null)`,[company]),/entregas de hoy/);
    await login(other);
    assert.deepEqual(await query(detail,[company]),[]);
    const currentDay = "((now() at time zone 'America/New_York')::date)";
    await login(owner);
    await query(`insert into billing_route_folders(company_id,name,route_date,sheets) values ($1,'Today',${currentDay},$2::jsonb)
      on conflict(company_id,route_date) do update set sheets=excluded.sheets`,[company,JSON.stringify([
      {id:"today",header:{route:"Clifton",driver:"Driver Test"},rows:[{key:"one",customer:"Bravo Supermarket Clifton",document:"INV123",kind:"INVOICE"}]},
    ])]);
    await query("select add_route_catalog_at_territory($1,'vehicle','Delivery Test Van','Clifton')",[company]);
    await query("select edit_catalog_vehicle($1,'Delivery Test Van','Clifton','Delivery Test Van 2','Clifton')",[company]);
    await login(driver);
    const proof = Buffer.from("%PDF-1.4\n").toString("base64");
    const record = `select record_driver_delivery($1,${currentDay},'today','one','delivered','check',12.50,'Recibió el pedido',true,true,$2,'application/pdf','recibo.pdf') as sent`;
    assert.ok(Number((await query(record,[company,proof]))[0].sent)>=1);
    const receipt = `select name,mime from eva_delivery_receipt($1,${currentDay},'today','one')`;
    assert.deepEqual(await query(receipt,[company]),[{name:"recibo.pdf",mime:"application/pdf"}]);
    await login(seller);
    assert.ok((await query("select body from customer_notifications_inbox($1,false)",[company])).some(({body})=>body.includes("Recibió el pedido")));
    assert.deepEqual(await query(receipt,[company]),[{name:"recibo.pdf",mime:"application/pdf"}]);
    await assert.rejects(query("select edit_catalog_vehicle($1,'Delivery Test Van 2','Clifton','Unauthorized','Clifton')",[company]));
    await login(other);
    assert.deepEqual(await query(receipt,[company]),[]);
    await db.exec("reset role");
    await db.exec(await readFile(new URL("../supabase/migrations/20261204013000_mobile_seller_portfolio.sql", import.meta.url), "utf8"));
    await login(seller);
    const portfolio = await query("select internal_id from seller_customer_catalog($1,'',0,null,null,0)",[company]);
    assert.deepEqual(portfolio.map(({internal_id})=>internal_id).sort(),sellerCatalog.map(({internal_id})=>internal_id).sort());
    assert.ok((await query("select overdue_cents from seller_customer_catalog($1,'',0,null,null,8) where internal_id='1001'",[company]))
      .some(({overdue_cents})=>Number(overdue_cents)>=320));
    await query("select schedule_sales_route_customer($1,'1001','2026-12-03')",[company]);
    assert.deepEqual(await query("select outcome from sales_route_visits where company_id=$1 and customer_id='1001' and visit_date='2026-12-03'",[company]),
      [{outcome:"visited"}]);
    await assert.rejects(query("select schedule_sales_route_customer($1,'1002','2026-12-08')",[company]),/dentro de tu cartera/);
    await login(driver);
    assert.deepEqual(await query("select internal_id from seller_customer_catalog($1,'',0,null,null,0)",[company]),[]);
    await db.exec("reset role");
    await db.exec(await readFile(new URL("../supabase/migrations/20261204014000_team_driver_assignment.sql", import.meta.url), "utf8"));
    const incoming = "00000000-0000-0000-0000-000000009009";
    await query("insert into auth.users values($1,'new-driver@example.test',now())",[incoming]);
    await login(owner);
    await query("select add_route_catalog_at_territory($1,'driver','Driver Test','Clifton')",[company]);
    await query("select add_route_catalog_at_territory($1,'driver','New Driver','Clifton')",[company]);
    const updateDriver = "select update_employee_with_driver($1,$2,$3,'','',true,array[]::text[],array[]::uuid[],array[]::text[],$4)";
    await query(updateDriver,[company,driver,roles.Conductor,"Driver Test"]);
    await assert.rejects(query(updateDriver,[company,employee,roles.Conductor,"Driver Test"]),/vinculado a otra cuenta/);
    assert.deepEqual(await query(newRole,[company,employee]),[{name:"Ventas General"}]);
    await query("select invite_employee_with_driver($1,'new-driver@example.test',$2,'','',array[]::text[],array[]::uuid[],array[]::text[],'New Driver')",[company,roles.Conductor]);
    assert.deepEqual(await query("select driver_label from company_invitations where email='new-driver@example.test'"),[{driver_label:"New Driver"}]);
    await login(incoming);
    await query("select accept_company_invitation($1)",[company]);
    assert.deepEqual(await query("select route_label from driver_route_assignments where company_id=$1",[company]),[{route_label:"New Driver"}]);
    assert.deepEqual(await query(routeDay,[company]),[]);
    const stopBalances = `select kind,documents from load_driver_stop_finances($1,'1001',${currentDay},'today','one')`;
    assert.deepEqual(await query(stopBalances,[company]),[]);
    await login(driver);
    assert.deepEqual(await query("select route_label from driver_route_assignments where company_id=$1",[company]),[{route_label:"Driver Test"}]);
    assert.deepEqual(await query(routeDay,[company]),[{invoice:"INV123",customer_id:"1001"}]);
    const balances = await query(stopBalances,[company]);
    assert.ok(balances.some(({kind,documents})=>kind==="invoices" && documents.some(({number})=>number==="INV9999999909")));
    assert.deepEqual(await query(`select kind from load_driver_stop_finances($1,'1002',${currentDay},'today','one')`,[company]),[]);
    await db.exec("reset role");
    await db.exec("alter table auth.users add column raw_user_meta_data jsonb");
    await query("update auth.users set raw_user_meta_data=jsonb_build_object('phone','(201) 555-0199') where id=$1",[seller]);
    await db.exec(await readFile(new URL("../supabase/migrations/20261204015000_driver_route_history_ui.sql", import.meta.url), "utf8"));
    // Keep this historical sheet separate from the fixed December 2026 fixtures above.
    const legacyDay = `least(${currentDay}-10, date '2026-12-01')`;
    await login(owner);
    await query(`insert into billing_route_folders(company_id,name,route_date,sheets)
      values ($1,'Carpeta histórica',null,jsonb_build_array(jsonb_build_object(
        'id','legacy-sheet','header',jsonb_build_object('driver','  driver test  ','date',to_char(${legacyDay},'MM/DD/YYYY'),'route','Clifton'),
        'rows',jsonb_build_array(jsonb_build_object('key','legacy-stop','customer','Bravo Supermarket Clifton','document','INV777','kind','INVOICE')))))`,[company]);
    const legacyStops = `select invoice,customer_id from driver_route_day($1,${legacyDay})`;
    assert.deepEqual(await query(`select sheet_id from admin_driver_route_history($1,${legacyDay},${legacyDay},'Driver Test',0)`,[company]),[{sheet_id:"legacy-sheet"}]);
    await login(driver);
    assert.deepEqual(await query(legacyStops,[company]),[{invoice:"INV777",customer_id:"1001"}]);
    assert.equal((await query(`select count(*)::int n from driver_route_dates($1,${legacyDay},${legacyDay})`,[company]))[0].n,1);
    const contact = `select seller,phone from driver_stop_seller($1,${legacyDay},'legacy-sheet','legacy-stop')`;
    assert.deepEqual(await query(contact,[company]),[{seller:"Rep Dos",phone:"2015550199"}]);
    await query(`select record_driver_delivery($1,${legacyDay},'legacy-sheet','legacy-stop','delivered','unpaid',null,'registro histórico',false,false,null,null,null)`,[company]);
    await query(`select record_driver_delivery($1,${legacyDay},'legacy-sheet','legacy-stop','partial','cash',7,'corregido',false,false,null,null,null)`,[company]);
    assert.deepEqual(await query(`select outcome,notes from eva_delivery_detail($1,${legacyDay},'legacy-sheet')`,[company]),[{outcome:"partial",notes:"corregido"}]);
    await assert.rejects(query(`select record_driver_delivery($1,${currentDay}+1,'legacy-sheet','legacy-stop','delivered','unpaid',null,'',false,false,null,null,null)`,[company]),/fecha de entrega/);
    await login(incoming);
    assert.deepEqual(await query(legacyStops,[company]),[]);
    assert.deepEqual(await query(contact,[company]),[]);
    await assert.rejects(query(`select record_driver_delivery($1,${legacyDay},'legacy-sheet','legacy-stop','delivered','unpaid',null,'',false,false,null,null,null)`,[company]),/no está en tu hoja/);
    await db.exec("reset role");
    await db.exec(await readFile(new URL("../supabase/migrations/20261205000000_credit_monthly_reports.sql", import.meta.url), "utf8"));
    const creditRole = "00000000-0000-0000-0000-000000009010";
    await query("insert into company_roles(id,company_id,name,access_level) values($1,$2,'Créditos y Retornos','employee')",[creditRole,company]);
    await query("update company_members set role_id=$1,operational_roles='{}',additional_role_ids='{}' where company_id=$2 and user_id=$3",[creditRole,company,seller]);
    const seedCheck = process.env.EVA_TEST_PRIVATE_CREDIT_SEED;
    if (seedCheck) {
      const [{ name }] = await query("select name from companies where id=$1",[company]);
      await query("update companies set name='CAD Import Inc' where id=$1",[company]);
      await db.exec(await readFile(seedCheck,"utf8"));
      await query("update companies set name=$2 where id=$1",[company,name]);
      assert.equal((await query("select count(*)::int n from credit_report_seed where company_id=$1",[company]))[0].n,153);
    }
    await login(seller);
    const [{id:reportDraft}] = await query("insert into credit_drafts(company_id,credit_date,po,customer_name,details) values($1,'2026-11-12','Test','Cliente',$2::jsonb) returning id",
      [company,JSON.stringify({reportLines:[{key:"line",category:"Mix",cells:["012","Producto",2,"PIEZAS","L","2026-10-01",3,6]}]})]);
    await query("select edit_credit_month_line($1,'2026-11-01',$2,'2026-10-15','L2')",[company,reportDraft+":line"]);
    const [{report}] = await query("select credit_month_report($1,'2026-11-01') as report",[company]);
    assert.ok(report.rows.some(({key,cells})=>key===reportDraft+":line" && cells[4]==="L2" && cells[5]==="2026-10-15" && cells[7]===6));
    await login(driver);
    await assert.rejects(query("select credit_month_report($1,'2026-11-01')",[company]),/Sin acceso/);
  } finally {
    await db.close();
  }
});
