"use client";

import { Icon } from "./eva-icon";

import type { Session } from "@supabase/supabase-js";
import Link from "next/link";
import { createPortal } from "react-dom";
import { action, message, supabase } from "./client";
import { CustomerCatalog } from "./customer-catalog";
import { Billing } from "./billing";
import { RouteCatalogAdmin } from "./route-catalog";
import { Notifications } from "./notifications";
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";

type Company = { id: string; name: string; netsuite_account: string | null };
type PortalMode = "business" | "employee" | "registration";
type Role = { id: string; name: string; access_level: "owner" | "admin" | "employee" };
type CustomerLocation = { location: string };
type SalesRep = { sales_rep: string };
type Member = { user_id: string; email: string; role_id: string; department_id: string | null; customer_location: string | null; sales_rep: string | null; active: boolean };
type Invitation = { email: string; role_id: string; expires_at: string; customer_location: string | null; sales_rep: string | null };
type BusinessPanel = "dashboard" | "customers" | "team" | "route-catalog";
type BusinessStats = {
  customers: number; employees: number; sales: number; drivers: number; sales_unassigned: number;
  inactive: number; pending: number; last_import: { name: string; date: string } | null;
};
type Pending = { company_id: string; company_name: string; expires_at: string };

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section className="card"><h2>{title}</h2>{children}</section>;
}

export function Portal({ mode }: { mode: PortalMode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const [branding, setBranding] = useState<HTMLSpanElement | null>(null);
  const [navigation, setNavigation] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!supabase) return;
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, current) => {
      setSession(current);
      setReady(true);
    });
    return () => subscription.unsubscribe();
  }, []);
  return <>
    <header className="portal-header">
      <div className="portal-brand"><Link href="/" className="brand">EVA</Link><span ref={setBranding} /></div>
      <div className="portal-navigation" ref={setNavigation} />
      {session && <div className="session">
      <span>{session.user.email}</span>
      <button className="secondary" onClick={() => void supabase?.auth.signOut()}><Icon name="logout" />Cerrar sesión</button>
    </div>}</header>
    <main>
      {!supabase ? <p role="alert">Configura las variables públicas de Supabase para iniciar EVA.</p>
        : !ready ? <p role="status">Cargando sesión…</p>
        : session ? <Workspace key={session.user.id} session={session} mode={mode} branding={branding} navigation={navigation} />
        : <Login mode={mode} />}
    </main>
  </>;
}

function Login({ mode }: { mode: PortalMode }) {
  const [employeeSignup, setEmployeeSignup] = useState(false);
  const register = mode === "registration" || employeeSignup;
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase) return;
    const input = new FormData(event.currentTarget);
    const email = String(input.get("email")).trim();
    const password = String(input.get("password"));
    setBusy(true);
    setStatus("");
    setError("");
    try {
      const result = register
        ? await supabase.auth.signUp({ email, password, options: { emailRedirectTo: new URL(mode === "employee" ? "/employee" : "/business", window.location.origin).href } })
        : await supabase.auth.signInWithPassword({ email, password });
      if (result.error) throw result.error;
      if (register && !result.data.session) setStatus("Revisa tu correo para confirmar la cuenta y entrar a EVA.");
    } catch (reason) {
      setError(message(reason));
    } finally {
      setBusy(false);
    }
  }

  return <div className="login">
    <h1>{mode === "registration" ? "Registrar empresa" : mode === "business" ? "Login Business" : "Login Employee"}</h1>
    <form onSubmit={submit} className="stack">
      <label>Correo<input name="email" type="email" autoComplete="email" required /></label>
      <label>Contraseña<input name="password" type="password" autoComplete={register ? "new-password" : "current-password"} minLength={register ? 8 : undefined} required /></label>
      <button disabled={busy}>{busy ? "Procesando…" : register ? "Crear cuenta" : "Iniciar sesión"}</button>
    </form>
    {error && <p role="alert">{error}</p>}
    {status && <p role="status">{status}</p>}
    <div className="row portal-links">
      {mode === "business" && <Link href="/business/register">Registrar empresa</Link>}
      {mode === "registration" && <Link href="/business">Login Business</Link>}
      {mode === "employee" && <button className="link" onClick={() => { setEmployeeSignup(!employeeSignup); setStatus(""); setError(""); }}>
        {employeeSignup ? "Ya tengo una cuenta" : "Crear cuenta de empleado"}
      </button>}
      {mode !== "registration" && <Link href={mode === "business" ? "/employee" : "/business"}>
        {mode === "business" ? "Login Employee" : "Login Business"}
      </Link>}
    </div>
  </div>;
}

function Workspace({ session, mode, branding, navigation }: {
  session: Session; mode: PortalMode; branding: HTMLSpanElement | null; navigation: HTMLDivElement | null;
}) {
  const [loaded, setLoaded] = useState(false);
  const [hasMembership, setHasMembership] = useState(false);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [pending, setPending] = useState<Pending[]>([]);
  const [selected, setSelected] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const token = session.access_token;
  const load = useCallback(async (preferredCompany?: string) => {
    const [result, invitations, memberships] = await Promise.all([
      supabase!.from("companies").select("id,name,netsuite_account").order("name"),
      action<Pending[]>(token, "my_company_invitations"),
      supabase!.from("company_members").select("company_id,company_roles(access_level)")
        .eq("user_id", session.user.id).eq("active", true)
        .returns<{ company_id: string; company_roles: { access_level: Role["access_level"] } }[]>(),
    ]);
    if (result.error || memberships.error) throw new Error((result.error || memberships.error)!.message);
    const visible = result.data.filter((company) => memberships.data.some((membership) =>
      membership.company_id === company.id &&
      (mode === "employee" ? membership.company_roles.access_level === "employee" : membership.company_roles.access_level !== "employee")));
    setCompanies(visible);
    setHasMembership(memberships.data.length > 0);
    setPending(invitations);
    setSelected((previous) => {
      const candidate = preferredCompany || previous;
      return visible.some(({ id }) => id === candidate) ? candidate : visible[0]?.id || "";
    });
    setLoaded(true);
  }, [mode, session.user.id, token]);

  useEffect(() => { void load().catch((reason) => setError(message(reason))); }, [load]);

  async function run(operation: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      const company = await operation();
      await load(typeof company === "string" ? company : undefined);
    } catch (reason) {
      setError(message(reason));
    } finally {
      setBusy(false);
    }
  }

  const company = companies.find(({ id }) => id === selected);
  if (!loaded) return <p role={error ? "alert" : "status"}>{error || "Cargando acceso…"}</p>;

  if (mode === "registration") return <div className="login">
    <h1>Registrar empresa</h1>
    {error && <p role="alert">{error}</p>}
    {hasMembership || pending.length > 0 ? <p>
      {pending.length > 0 ? <Link href="/employee">Aceptar invitación en Login Employee</Link>
        : <Link href={company ? "/business" : "/employee"}>Ir a mi panel</Link>}
    </p> : <form className="stack" onSubmit={(event) => {
      event.preventDefault();
      const name = String(new FormData(event.currentTarget).get("name"));
      void run(async () => {
        await action<string>(token, "create_company", { company_name: name });
        window.location.assign("/business");
      });
    }}>
      <label>Nombre de la empresa<input name="name" required minLength={2} maxLength={120} /></label>
      <button disabled={busy}>Registrar empresa</button>
    </form>}
  </div>;

  return <>
    {branding && company && createPortal(<>
      <span className="portal-divider" aria-hidden="true"> | </span>
      {mode === "business" && companies.length > 1
        ? <select aria-label="Empresa activa" value={selected} onChange={(event) => setSelected(event.target.value)}>
          {companies.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}
        </select>
        : <span>{company.name}</span>}
    </>, branding)}
    {error && <p role="alert">{error}</p>}
    {mode === "employee" && pending.length > 0 && <Section title="Tus invitaciones">
      {pending.map((item) => <div className="row" key={item.company_id}>
        <span>{item.company_name}</span>
        <button disabled={busy} onClick={() => void run(async () => {
          await action(token, "accept_company_invitation", { target_company: item.company_id });
          return item.company_id;
        })}>Aceptar</button>
      </div>)}
    </Section>}
    {!company && <Section title={mode === "business" ? "Acceso Business" : "Acceso Employee"}>
      {mode === "business" && !hasMembership && pending.length === 0
        ? <Link href="/business/register">Registrar mi primera empresa</Link>
        : <p>{mode === "business" ? "Esta cuenta no administra ninguna empresa." : "Esta cuenta no tiene un rol de empleado activo."}
          {" "}<Link href={mode === "business" ? "/employee" : "/business"}>
            {mode === "business" ? "Ir a Login Employee" : "Ir a Login Business"}
          </Link></p>}
    </Section>}
    {company && mode === "employee" && <div className="employee-workspace" key={company.id}>
      <div className="employee-workspace-main"><Team company={company} session={session} navigation={navigation} /></div>
      <aside className="employee-workspace-notifications" aria-label="Bandeja de notificaciones">
        <Notifications company={company.id} />
      </aside>
    </div>}
    {company && mode !== "employee" && <Team key={company.id} company={company} session={session} navigation={navigation} />}
  </>;
}

function Team({ company, session, navigation }: {
  company: Company; session: Session; navigation: HTMLDivElement | null;
}) {
  const [panel, setPanel] = useState<BusinessPanel>("dashboard");
  const [employeeBilling, setEmployeeBilling] = useState(true);
  const [data, setData] = useState<{ roles: Role[]; locations: CustomerLocation[]; salesReps: SalesRep[]; members: Member[]; invitations: Invitation[]; departments: { id: string; name: string }[] }>();
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const id = company.id;

  const load = useCallback(async () => {
    const [roles, locations, salesReps, members, invitations, departments] = await Promise.all([
      supabase!.from("company_roles").select("id,name,access_level").eq("company_id", id).order("name"),
      supabase!.rpc("company_customer_locations", { target_company: id }),
      supabase!.rpc("company_sales_reps", { target_company: id }),
      supabase!.from("company_members").select("user_id,email,role_id,department_id,customer_location,sales_rep,active").eq("company_id", id).order("email"),
      supabase!.from("company_invitations").select("email,role_id,expires_at,customer_location,sales_rep").eq("company_id", id).order("email"),
      supabase!.from("departments").select("id,name").eq("company_id", id),
    ]);
    const failure = roles.error || locations.error || salesReps.error || members.error || invitations.error || departments.error;
    if (failure) throw new Error(failure.message);
    setData({ roles: roles.data ?? [], locations: locations.data ?? [], salesReps: salesReps.data ?? [], members: members.data ?? [], invitations: invitations.data ?? [], departments: departments.data ?? [] });
  }, [id]);

  useEffect(() => { void load().catch((reason) => setError(message(reason))); }, [load]);

  async function change(command: string, values: object, result: string, form?: HTMLFormElement) {
    setError("");
    setStatus("");
    setBusy(true);
    try {
      const response = await action<{ email_submitted?: boolean } | null>(session.access_token, command, { ...values, target_company: id });
      form?.reset();
      setStatus(command === "invite_employee_with_assignment"
        ? response?.email_submitted
          ? "Invitación registrada y correo enviado al servicio de entrega."
          : "Invitación registrada. No se pudo enviar el correo. Puedes compartir el enlace de EVA o reintentar."
        : result);
      await load();
    } catch (reason) {
      setError(message(reason));
    } finally {
      setBusy(false);
    }
  }

  function formAction(event: FormEvent<HTMLFormElement>, command: string, values: (input: FormData) => object, result: string, reset = true) {
    event.preventDefault();
    const form = event.currentTarget;
    void change(command, values(new FormData(form)), result, reset ? form : undefined);
  }

  if (!data) return <p role={error ? "alert" : "status"}>{error || "Cargando equipo…"}</p>;
  const { roles, locations, salesReps, members, invitations } = data;
  const findRole = (roleId?: string) => roles.find((role) => role.id === roleId);
  const current = members.find((member) => member.user_id === session.user.id);
  const currentRole = findRole(current?.role_id);
  const access = currentRole?.access_level;
  const mode = assignmentType(currentRole?.name);
  const assigned = mode === "sales" ? current?.sales_rep : current?.customer_location;
  const assignmentLabel = mode === "sales" ? "Sales Rep" : "Customer Location";
  if (access !== "owner" && access !== "admin") {
    if (access !== "employee") return <p>Sin acceso activo.</p>;
    const department = data.departments.find(({ id }) => id === current?.department_id);
    const billingRole = [currentRole?.name, department?.name].some((name) => {
      const label = displayRoleName(name).normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
      return label === "facturacion" || label === "billing";
    });
    return <>
      {navigation && createPortal(<nav className="business-navigation" aria-label="Panel del empleado">
        {billingRole && <button className="secondary" aria-current={employeeBilling ? "page" : undefined}
          onClick={() => setEmployeeBilling(true)}><Icon name="invoice" />Facturación</button>}
        <button className="secondary" aria-current={!billingRole || !employeeBilling ? "page" : undefined}
          onClick={() => setEmployeeBilling(false)}><Icon name="calendar" />Clientes y agenda</button>
      </nav>, navigation)}
      {billingRole && <div hidden={!employeeBilling}>
        <Billing company={company} user={session.user.id} token={session.access_token} territory={current?.customer_location} active={employeeBilling} />
      </div>}
      {(!billingRole || !employeeBilling) && <CustomerCatalog company={company} token={session.access_token} user={session.user.id}
      mode={mode === "driver" || !assigned ? "shared" : mode === "sales" ? "sales" : "employee"}
      profile={<details className="card employee-profile">
        <summary>Perfil del empleado</summary>
        <p>{session.user.email}</p>
        <p><strong>{displayRoleName(currentRole?.name)}</strong></p>
        {mode !== "driver" && <p>{assignmentLabel}: <strong>{assigned || "Sin asignar"}</strong></p>}
      </details>} />}
    </>;
  }

  const assignable = roles.filter((role) => role.access_level === "employee" || (role.access_level === "admin" && access === "owner"));
  const assignmentValues = (input: FormData) => ({
    target_role: String(input.get("role")),
    target_location: String(input.get("location") || ""),
    target_sales_rep: String(input.get("sales_rep") || ""),
  });

  return <>
    {navigation && createPortal(<nav className="business-navigation" aria-label="Control de empresa">
      <button className="secondary" aria-current={panel === "dashboard" ? "page" : undefined} onClick={() => setPanel("dashboard")}><Icon name="grid" />Dashboard</button>
      <button className="secondary" aria-current={panel === "customers" ? "page" : undefined} onClick={() => setPanel("customers")}><Icon name="people" />Clientes</button>
      <button className="secondary" aria-current={panel === "team" ? "page" : undefined} onClick={() => setPanel("team")}><Icon name="people" />Equipo</button>
      <button className="secondary" aria-current={panel === "route-catalog" ? "page" : undefined} onClick={() => setPanel("route-catalog")}><Icon name="route" />Catálogo de rutas</button>
    </nav>, navigation)}
    {panel === "dashboard" && <BusinessDashboard company={company.id} onNavigate={setPanel} />}
    {panel === "customers" && <CustomerCatalog company={company} token={session.access_token} user={session.user.id} mode="business" onImport={load} />}
    {panel === "route-catalog" && <RouteCatalogAdmin key={company.id} companyId={company.id} />}
    {panel === "team" && <>
    {error && <p role="alert">{error}</p>}
    {status && <p role="status">{status}</p>}
    <Section title="Empleados">
      <div className="list">
        {members.map((member) => {
          const role = findRole(member.role_id);
          const editable = assignable.some((item) => item.id === member.role_id);
          return <div className="member" key={member.user_id}>
            <strong>{member.email}</strong>
            {editable ? <form className="row" key={`${member.role_id}-${member.customer_location}-${member.sales_rep}-${member.active}`}
              onSubmit={(event) => formAction(event, "update_employee_with_assignment", (input) => ({
                ...assignmentValues(input), employee: member.user_id, employee_active: input.get("active") === "yes",
              }), "Empleado actualizado.", false)}>
              <AssignmentFields roles={assignable} locations={locations} salesReps={salesReps} member={member} />
              <label>Acceso<select name="active" defaultValue={member.active ? "yes" : "no"}>
                <option value="yes">Activo</option><option value="no">Desactivado</option>
              </select></label>
              <button className="secondary" disabled={busy}><Icon name="done" />Guardar</button>
            </form> : <span className="muted">{role?.name} · {member.customer_location || "Sin ubicación asignada"}</span>}
          </div>;
        })}
      </div>
    </Section>
    <Section title="Invitar empleado">
      <p className="muted">La persona invitada debe entrar con ese correo para aceptar.</p>

      <form className="row" onSubmit={(event) => formAction(event, "invite_employee_with_assignment", (input) => ({
        ...assignmentValues(input), employee_email: input.get("email"),
      }), "Invitación registrada. Disponible durante siete días.")}>
        <label>Correo<input name="email" type="email" maxLength={254} required /></label>
        <AssignmentFields roles={assignable} locations={locations} salesReps={salesReps} />
        <button disabled={busy}><Icon name="plus" />Crear invitación</button>
      </form>
      {invitations.map((item) => <div className="row invite" key={item.email}>
        <span>{item.email} · {displayRoleName(findRole(item.role_id)?.name)} · {assignmentText(findRole(item.role_id)?.name, item)} · {new Date(item.expires_at) > new Date() ? "Pendiente" : "Vencida"}</span>
        {assignable.some((role) => role.id === item.role_id) && <>
          <button className="secondary" disabled={busy} onClick={() => void change("invite_employee_with_assignment", {
            employee_email: item.email, target_role: item.role_id,
            target_location: item.customer_location || "", target_sales_rep: item.sales_rep || "",
          }, "")}>Reenviar correo</button>
          <button className="link" disabled={busy}
            onClick={() => void change("cancel_employee_invitation", { employee_email: item.email }, "Invitación cancelada.")}>Cancelar</button>
        </>}
      </div>)}
    </Section>
    <Section title="Roles">
        <ul>{roles.map((role) => <li key={role.id}>{role.name}</li>)}</ul>
        <form className="row" onSubmit={(event) => formAction(event, "add_company_role", (input) => ({
          role_name: input.get("name"),
        }), "Rol creado.")}>
          <label>Nombre del rol<input name="name" minLength={2} maxLength={80} required /></label>
          <button disabled={busy}><Icon name="plus" />Agregar rol</button>
        </form>
      </Section>
    </>}
  </>;
}

function BusinessDashboard({ company, onNavigate }: {
  company: string; onNavigate: (panel: BusinessPanel) => void;
}) {
  const [stats, setStats] = useState<BusinessStats>();
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      const result = await supabase!.rpc("business_dashboard", { target_company: company }).abortSignal(controller.signal);
      if (controller.signal.aborted) return;
      if (result.error || !result.data) setError(result.error?.message || "Sin acceso al dashboard.");
      else setStats(result.data);
    })();
    return () => controller.abort();
  }, [company]);

  if (error) return <p role="alert">{error}</p>;
  if (!stats) return <p role="status">Cargando indicadores…</p>;

  const metrics = [
    { label: "Clientes", value: stats.customers, target: "customers" },
    { label: "Empleados activos", value: stats.employees, target: "team" },
    { label: "Vendedores activos", value: stats.sales, target: "team" },
    { label: "Conductores activos", value: stats.drivers, target: "team" },
  ] as const;
  return <>
    <section aria-label="Indicadores de la empresa" className="business-metrics">
      {metrics.map(({ label, value, target }) => <button className="card business-metric" key={label}
        onClick={() => onNavigate(target)}>
        <span>{label}</span><strong>{value.toLocaleString("es")}</strong>
      </button>)}
    </section>
    <div className="columns business-sections">
      <Section title="Estado del equipo">
        <dl className="business-totals">
          <div><dt>Invitaciones pendientes</dt><dd>{stats.pending}</dd></div>
          <div><dt>Cuentas inactivas</dt><dd>{stats.inactive}</dd></div>
          <div><dt>Vendedores sin representante asignado</dt><dd>{stats.sales_unassigned}</dd></div>
        </dl>
        <button className="secondary" onClick={() => onNavigate("team")}><Icon name="people" />Administrar equipo</button>
      </Section>
      <Section title="Actualización de clientes">
        {stats.last_import ? <p><strong>{stats.last_import.name}</strong><br />
          <time dateTime={stats.last_import.date}>{new Date(stats.last_import.date).toLocaleString("es")}</time></p>
          : <p className="muted">Sin importaciones registradas.</p>}
        <button className="secondary" onClick={() => onNavigate("customers")}><Icon name="people" />Administrar clientes</button>
      </Section>
    </div>
  </>;
}

function displayRoleName(name?: string) {
  const label = name?.trim() || "";
  // Older catalog records can contain UTF-8 for ó interpreted as Latin-1.
  return /^facturaciÃ³n$/i.test(label) ? "Facturación" : label;
}

function assignmentType(role?: string) {
  const name = role?.trim().toLowerCase() || "";
  if (["ventas", "vendedor", "vendedores", "sales rep", "sales representative"].includes(name)) return "sales";
  if (["conductor", "conductores", "driver", "drivers"].includes(name)) return "driver";
  return "location";
}

function assignmentText(role: string | undefined, item: Invitation) {
  switch (assignmentType(role)) {
    case "sales": return item.sales_rep || "Sales Rep sin asignar";
    case "driver": return "Sin asignación de clientes";
    default: return item.customer_location || "Sin ubicación asignada";
  }
}

function AssignmentFields({ roles, locations, salesReps, member }: {
  roles: Role[]; locations: CustomerLocation[]; salesReps: SalesRep[]; member?: Member;
}) {
  const [roleId, setRoleId] = useState(member?.role_id || "");
  const kind = assignmentType(roles.find((role) => role.id === roleId)?.name);
  const isSales = kind === "sales";
  const value = isSales ? member?.sales_rep : member?.customer_location;
  const options = isSales ? salesReps.map(({ sales_rep }) => sales_rep) : locations.map(({ location }) => location);
  const label = isSales ? "Sales Rep" : "Customer Location";

  return <>
    <label>Rol<select name="role" value={roleId} onChange={(event) => setRoleId(event.target.value)} required>
      <option value="" disabled>Seleccionar</option>
      {roles.map((role) => <option key={role.id} value={role.id}>{displayRoleName(role.name)}</option>)}
    </select></label>
    {roleId && kind !== "driver" && <label>{label}
      <select key={kind} name={isSales ? "sales_rep" : "location"} defaultValue={value || ""} required={!member}>
        <option value="" disabled>{options.length ? "Seleccionar" : "Importa clientes para cargar opciones"}</option>
        {value && !options.includes(value) && <option value={value}>{value}</option>}
        {options.map((option) => <option key={option} value={option}>{option}</option>)}
      </select>
    </label>}
  </>;
}
