"use client";

import { AccountMenu, PortalLanguage, usePortalText } from "./account-menu";
import { readPendingInvitations, type InvitationResult } from "./pending-invitations";
import { FollowupDialog } from "./followup";
import { ThemeButton } from "./theme-button";
import { Icon } from "./eva-icon";
import { WorkbenchChart } from "./workbench-chart";

import type { Session } from "@supabase/supabase-js";
import Link from "next/link";
import { EvaBrand } from "./eva-brand";
import { createPortal } from "react-dom";
import { action, message, supabase } from "./client";
import { CustomerCatalog } from "./customer-catalog";
import { Billing } from "./billing";
import { LocationSettings } from "./location-settings";
import { DriverWorkspace, SellerDeliveries } from "./driver-workspace";
import { LogisticsCenter } from "./logistics-center";
import { useDriverLinkDirectory, type DriverResource } from "./driver-account-links";
import { InternalTab } from "./internal-tab";
import { confirmOperation, showOperationNotice } from "./operation-feedback";
import { SyncPublicationIndicator } from "./sync-publication-indicator";
import { ManualSyncSettings } from "./manual-sync-settings";
import { MasterSync } from "./master-sync";
import { TransactionLookup } from "./transaction-lookup";
import { GlobalSearch } from "./global-search";
import { Loading } from "./dashboard-ui";
import { SalesDashboard } from "./sales-dashboard";
import { SalesVisitBoard } from "./sales-visit-board";
import { ReceivablesDashboard } from "./receivables-dashboard";
import { CreditWorkspace } from "./credit-workspace";
import teamStyles from "./team-editor.module.css";
import { RouteCatalogAdmin } from "./route-catalog";
import { NotificationBell, Notifications } from "./notifications";
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";

type Company = { id: string; name: string; netsuite_account: string | null };
type PortalMode = "business" | "registration";
type Role = { id: string; name: string; access_level: "owner" | "admin" | "employee" };
type CustomerLocation = { location: string };
type SalesRep = { sales_rep: string };
const operationalLabels = { billing: "Facturación", credits_returns: "Créditos y Retornos", collections: "Cuentas por Cobrar" };
type OperationalRole = keyof typeof operationalLabels;
type Member = { operational_roles: OperationalRole[]; additional_role_ids: string[]; additional_locations: string[]; user_id: string; email: string; role_id: string; department_id: string | null; customer_location: string | null; sales_rep: string | null; active: boolean };
type Invitation = { driver_label: string | null; operational_roles: OperationalRole[]; additional_role_ids: string[]; additional_locations: string[]; email: string; role_id: string; expires_at: string; customer_location: string | null; sales_rep: string | null };
type BusinessPanel = "drivers" | "sellers" | "billing" | "credits" | "notifications" | "sales" | "receivables" | "dashboard" | "customers" | "team" | "route-catalog" | "config";
type BusinessStats = {
  customers: number; employees: number; sales: number; drivers: number; sales_unassigned: number;
  inactive: number; pending: number; last_import: { name: string; date: string } | null;
};

function Section({ title, children, className = "" }: { title: string; children: ReactNode; className?: string }) {
  const icons = { Empleados: "people", "Invitar empleado": "plus", Roles: "settings", "Tus invitaciones": "bell", "Acceso Business": "grid" } as const;
  const icon = icons[title as keyof typeof icons];
  return <section className={`card ${className}`}><h2 className="eva-section-heading">{icon && <Icon name={icon} />}{title}</h2>{children}</section>;
}

export function Portal({ mode }: { mode: PortalMode }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const main = useRef<HTMLElement>(null);
  const [language, setLanguage] = useState<"es" | "en">("es");
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const [branding, setBranding] = useState<HTMLSpanElement | null>(null);
  const [navigation, setNavigation] = useState<HTMLDivElement | null>(null);
  const [syncSlot, setSyncSlot] = useState<HTMLDivElement | null>(null);
  const [searchSlot, setSearchSlot] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!supabase) return;
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, current) => {
      setSession(current);
      if (!current) setMenuOpen(false);
      setReady(true);
    });
    return () => subscription.unsubscribe();
  }, []);
  useEffect(() => {
    if (!navigation) return;
    function closeAfterSelection(event: MouseEvent) {
      if (event.target instanceof Element && event.target.closest(".business-navigation button") &&
          window.matchMedia("(max-width: 760px)").matches) {
        setMenuOpen(false);
        main.current?.focus();
      }
    }
    navigation.addEventListener("click", closeAfterSelection);
    return () => navigation.removeEventListener("click", closeAfterSelection);
  }, [navigation]);
  return <PortalLanguage.Provider value={language}>
    <div className="eva-workspace-shell" data-authenticated={!!session}>
    <a className="eva-skip-link" href="#eva-main">{language === "en" ? "Skip to content" : "Ir al contenido"}</a>
    <header className="portal-header eva-topbar" data-authenticated={!!session}>
      <div className="portal-brand"><EvaBrand /><span ref={setBranding} /></div>
      {session && <button ref={menuButton} type="button" className="secondary eva-menu-toggle" aria-label={language === "es" ? "Menú" : "Menu"}
        aria-controls="eva-portal-menu" aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}>
        <Icon name={menuOpen ? "close" : "menu"} />
      </button>}
      <div id="eva-portal-menu" className="eva-portal-menu" data-session={!!session} data-open={menuOpen}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || event.defaultPrevented || !menuOpen) return;
          setMenuOpen(false);
          menuButton.current?.focus();
        }}>
      <div className="eva-search-slot" ref={setSearchSlot} />
      <div className="portal-navigation" ref={setNavigation} />
      <div className="session"><div className="eva-header-actions" ref={setSyncSlot} />
        {session ? <AccountMenu key={session.user.id} userId={session.user.id} email={session.user.email ?? ""} profile={session.user.user_metadata} setLanguage={setLanguage} /> : <ThemeButton />}
      </div></div></header>
    <main id="eva-main" ref={main} tabIndex={-1} className="eva-portal-content">
      {!supabase ? <p role="alert">Configura las variables públicas de Supabase para iniciar EVA.</p>
        : !ready ? <Loading>Cargando sesión…</Loading>
        : session ? <Workspace key={session.user.id} session={session} mode={mode} branding={branding} navigation={navigation} searchSlot={searchSlot} syncSlot={syncSlot} />
        : <Login mode={mode} />}
    </main>
    </div>
  </PortalLanguage.Provider>;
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
        ? await supabase.auth.signUp({ email, password, options: { emailRedirectTo: new URL("/business", window.location.origin).href } })
        : await supabase.auth.signInWithPassword({ email, password });
      if (result.error) throw result.error;
      if (register && !result.data.session) setStatus("Revisa tu correo para confirmar la cuenta y entrar a EVA.");
    } catch (reason) {
      setError(message(reason));
    } finally {
      setBusy(false);
    }
  }

  return <div className="login eva-signin">
    <img src="/eva-icon-192.png" width={48} height={48} alt="" />
    <h1>{mode === "registration" ? "Registrar empresa" : employeeSignup ? "Crear cuenta de empleado" : "Acceso de empresas"}</h1>
    <form onSubmit={submit} className="stack">
      <label>Correo<input name="email" type="email" autoComplete="email" required /></label>
      <label>Contraseña<input name="password" type="password" autoComplete={register ? "new-password" : "current-password"} minLength={register ? 8 : undefined} required /></label>
      <button disabled={busy}>{busy ? "Procesando…" : register ? "Crear cuenta" : "Iniciar sesión"}</button>
    </form>
    {error && <p role="alert">{error}</p>}
    {status && <p role="status">{status}</p>}
    <div className="row portal-links">
      {mode === "business" && <Link href="/business/register">Registrar empresa</Link>}
      {mode === "registration" && <Link href="/business">Business Login</Link>}
      {mode === "business" && <button className="link" onClick={() => { setEmployeeSignup(!employeeSignup); setStatus(""); setError(""); }}>
        {employeeSignup ? "Ya tengo una cuenta" : "Crear cuenta de empleado"}
      </button>}
      {mode === "business" && <Link href="/customer">Customer Login</Link>}
    </div>
  </div>;
}

function Workspace({ session, mode, branding, navigation, searchSlot, syncSlot }: {
  session: Session; mode: PortalMode; branding: HTMLSpanElement | null; navigation: HTMLDivElement | null; searchSlot: HTMLDivElement | null; syncSlot: HTMLDivElement | null;
}) {
  const t = usePortalText();
  const [loaded, setLoaded] = useState(false);
  const [hasMembership, setHasMembership] = useState(false);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [invitationsResult, setInvitationsResult] = useState<InvitationResult>();
  const [invitationsRevision, setInvitationsRevision] = useState(0);
  const [selected, setSelected] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const token = session.access_token;
  const load = useCallback(async (preferredCompany?: string) => {
    const signal = AbortSignal.timeout(15_000);
    const [result, memberships] = await Promise.all([
      supabase!.from("companies").select("id,name,netsuite_account").order("name").abortSignal(signal),
      supabase!.from("company_members").select("company_id,company_roles(access_level)")
        .eq("user_id", session.user.id).eq("active", true).abortSignal(signal)
        .returns<{ company_id: string; company_roles: { access_level: Role["access_level"] } }[]>(),
    ]);
    if (result.error || memberships.error) throw new Error((result.error || memberships.error)!.message);
    const visible = result.data.filter((company) =>
      memberships.data.some((membership) => membership.company_id === company.id));
    setCompanies(visible);
    setHasMembership(memberships.data.length > 0);
    setSelected((previous) => {
      const candidate = preferredCompany || previous;
      return visible.some(({ id }) => id === candidate) ? candidate : visible[0]?.id || "";
    });
    setLoaded(true);
  }, [session.user.id]);

  useEffect(() => { void load().catch((reason) => setError(message(reason))); }, [load]);

  useEffect(() => {
    const controller = new AbortController();
    setInvitationsResult(undefined);
    void readPendingInvitations(
      (signal) => supabase!.rpc("my_company_invitations").abortSignal(signal),
      controller.signal,
    ).then((result) => {
      if (!controller.signal.aborted) setInvitationsResult(result);
    }).catch(() => {
      if (!controller.signal.aborted) setInvitationsResult({ status: "failed" });
    });
    return () => controller.abort();
  }, [invitationsRevision]);

  async function run(operation: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      const company = await operation();
      await load(typeof company === "string" ? company : undefined);
      setInvitationsRevision((value) => value + 1);
    } catch (reason) {
      setError(message(reason));
    } finally {
      setBusy(false);
    }
  }

  const company = companies.find(({ id }) => id === selected);
  if (!loaded) return error ? <div role="alert">{error} <button type="button" onClick={() => {
    setError(""); void load().catch((reason) => setError(message(reason)));
  }}>Reintentar</button></div> : <p role="status">Cargando acceso…</p>;

  const invitationStatus = invitationsResult?.status;
  const invitationNotice = !hasMembership && invitationStatus && invitationStatus !== "ready" ? <div role="status">
    {invitationStatus === "unauthorized"
      ? t("Vuelve a iniciar sesión para consultar tus invitaciones.", "Sign in again to check your invitations.")
      : t("No pudimos consultar tus invitaciones en este momento.", "We couldn't check your invitations right now.")}
    {invitationStatus === "unavailable" && <button type="button" className="secondary"
      onClick={() => setInvitationsRevision((value) => value + 1)}>{t("Reintentar invitaciones", "Try invitations again")}</button>}
  </div> : null;
  if (!hasMembership && !invitationsResult) return invitationNotice ?? <p role="status">{t("Consultando invitaciones…", "Checking invitations…")}</p>;
  const invitations = invitationsResult?.status === "ready" ? invitationsResult.rows : [];

  if (mode === "registration") return <div className="login">
    <h1>Registrar empresa</h1>
    {error && <p role="alert">{error}</p>}
    {invitationNotice}
    {hasMembership || invitations.length > 0 ? <p>
      {invitations.length > 0 ? <Link href="/business">Aceptar invitación en Business Login</Link>
        : <Link href="/business">Ir a mi panel</Link>}
    </p> : invitationStatus === "ready" && <form className="stack" onSubmit={(event) => {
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
    {invitationNotice}
    {invitations.length > 0 && <Section title={t("Tus invitaciones", "Your invitations")}>
      {invitations.map((item) => <div className="row" key={item.company_id}>
        <span>{item.company_name}</span>
        <Link href="/employee/setup">{t("Activar cuenta", "Activate account")}</Link>
      </div>)}
    </Section>}
    {!company && <Section title="Acceso Business">
      {!hasMembership && invitations.length === 0
        ? invitationStatus === "ready" && <Link href="/business/register">{t("Registrar mi primera empresa", "Register my first company")}</Link>
        : <p>{t("Esta cuenta aún no tiene acceso activo a una empresa.", "This account does not have active access to a company yet.")}</p>}
    </Section>}
    {company && <Team key={company.id} company={company} session={session} navigation={navigation} syncSlot={syncSlot} searchSlot={searchSlot} />}
  </>;
}

function Team({ company, session, navigation, syncSlot, searchSlot }: {
  company: Company; session: Session; navigation: HTMLDivElement | null; syncSlot: HTMLDivElement | null; searchSlot: HTMLDivElement | null;
}) {
  const t = usePortalText();
  const [chat, setChat] = useState(false);
  const [syncRevision, setSyncRevision] = useState(0);
  const [panel, setPanel] = useState<BusinessPanel>("dashboard");
  const [invitationRevision, setInvitationRevision] = useState(0);
  const [settingsPane, setSettingsPane] = useState<"general" | "netsuite" | "locations" | "security" | "notifications" | "appearance" | "integrations" | "system">("general");
  const [editingMember, setEditingMember] = useState<string>();
  const [teamSearch, setTeamSearch] = useState("");
  const [teamStatus, setTeamStatus] = useState("all");
  const [employeePanel, setEmployeePanel] = useState<"billing" | "credits" | "customers" | "receivables" | "agenda" | "notifications" | "visits" | "deliveries" | "dispatch" | "seller-route" | "seller-deliveries" | "netsuite-settings">();
  const [manualNetSuiteAllowed, setManualNetSuiteAllowed] = useState(false);
  const [accessData, setAccessData] = useState<{ current: Member | null; roles: Role[]; departments: { id: string; name: string }[] }>();
  const [data, setData] = useState<{ locations: CustomerLocation[]; salesReps: SalesRep[]; members: Member[]; invitations: Invitation[]; driverLinks: { user_id: string; route_label: string }[] }>();
  const [accessError, setAccessError] = useState("");
  const [adminError, setAdminError] = useState("");
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const id = company.id;
  const userId = session.user.id;
  const adminAccess = accessData?.roles.find(({ id }) => id === accessData.current?.role_id)?.access_level;
  const needsTeam = (adminAccess === "owner" || adminAccess === "admin") &&
    (panel === "team" || panel === "config" || panel === "drivers");

  const loadAccess = useCallback(async (cancellation?: AbortSignal) => {
    const deadline = AbortSignal.timeout(15_000);
    const signal = cancellation ? AbortSignal.any([cancellation, deadline]) : deadline;
    const [roles, member, departments] = await Promise.all([
      supabase!.from("company_roles").select("id,name,access_level").eq("company_id", id).order("name").abortSignal(signal),
      supabase!.from("company_members").select("user_id,email,role_id,department_id,customer_location,sales_rep,active,operational_roles,additional_role_ids,additional_locations").eq("company_id", id).eq("user_id", userId).eq("active", true).abortSignal(signal).maybeSingle(),
      supabase!.from("departments").select("id,name").eq("company_id", id).abortSignal(signal),
    ]);
    if (cancellation?.aborted) return;
    const failure = roles.error || member.error || departments.error;
    if (failure) throw new Error(failure.message);
    setAccessData({ roles: roles.data ?? [], current: member.data, departments: departments.data ?? [] });
  }, [id, userId]);

  const loadTeam = useCallback(async (cancellation?: AbortSignal) => {
    const deadline = AbortSignal.timeout(15_000);
    const signal = cancellation ? AbortSignal.any([cancellation, deadline]) : deadline;
    const [locations, salesReps, members, invitations, driverLinks] = await Promise.all([
      supabase!.rpc("company_customer_locations", { target_company: id }).abortSignal(signal),
      supabase!.rpc("company_sales_reps", { target_company: id }).abortSignal(signal),
      supabase!.from("company_members").select("user_id,email,role_id,department_id,customer_location,sales_rep,active,operational_roles,additional_role_ids,additional_locations").eq("company_id", id).order("email").abortSignal(signal),
      supabase!.from("company_invitations").select("email,role_id,expires_at,driver_label,customer_location,sales_rep,operational_roles,additional_role_ids,additional_locations").eq("company_id", id).order("email").abortSignal(signal),
      supabase!.from("driver_route_assignments").select("user_id,route_label").eq("company_id", id).abortSignal(signal),
    ]);
    if (cancellation?.aborted) return;
    const failure = locations.error || salesReps.error || members.error || invitations.error || driverLinks.error;
    if (failure) throw new Error(failure.message);
    setData({ locations: locations.data ?? [], salesReps: salesReps.data ?? [], members: members.data ?? [],
      invitations: invitations.data ?? [], driverLinks: driverLinks.data ?? [] });
  }, [id]);

  useEffect(() => {
    const controller = new AbortController();
    void loadAccess(controller.signal).catch((reason) => { if (!controller.signal.aborted) setAccessError(message(reason)); });
    return () => controller.abort();
  }, [loadAccess]);

  useEffect(() => {
    if (!needsTeam || data) return;
    const controller = new AbortController();
    void loadTeam(controller.signal).catch((reason) => { if (!controller.signal.aborted) setAdminError(message(reason)); });
    return () => controller.abort();
  }, [data, loadTeam, needsTeam]);

  useEffect(() => {
    if (company.netsuite_account !== "5616726" || adminAccess !== "employee") return;
    const controller = new AbortController();
    async function refresh() {
      const { data, error } = await supabase!.rpc("eva_netsuite_manual_reports", { target_company: id }).abortSignal(controller.signal);
      if (!controller.signal.aborted) setManualNetSuiteAllowed(!error && Array.isArray(data) && data.length > 0);
    }
    void refresh();
    window.addEventListener("focus", refresh);
    return () => {
      controller.abort();
      window.removeEventListener("focus", refresh);
    };
  }, [adminAccess, company.netsuite_account, id]);

  const load = async () => {
    await Promise.all([loadAccess(), loadTeam()]);
  };

  async function change(command: string, values: object, result: string, form?: HTMLFormElement) {
    setError("");
    setStatus("");
    setBusy(true);
    try {
      const response = await action<{ email_submitted?: boolean } | null>(session.access_token, command, { ...values, target_company: id });
      form?.reset();
      if (form && command === "invite_employee_with_assignment") setInvitationRevision((value) => value + 1);
      setStatus(command === "invite_employee_with_assignment"
        ? response?.email_submitted
          ? "Invitación registrada y correo enviado al servicio de entrega."
          : "Invitación registrada. No se pudo enviar el correo. Puedes compartir el enlace de EVA o reintentar."
        : result);
      await load();
      if (command === "update_employee_with_assignment") setEditingMember(undefined);
    } catch (reason) {
      const detail = message(reason);
      const assigning = command === "invite_employee_with_assignment" || command === "update_employee_with_assignment";
      setError(assigning && detail === "Revisa los datos ingresados."
        ? "El servidor rechazó la asignación. Verifica que el backend publicado admita roles adicionales en /health."
        : detail);
    } finally {
      setBusy(false);
    }
  }

  function formAction(event: FormEvent<HTMLFormElement>, command: string, values: (input: FormData) => object, result: string, reset = true) {
    event.preventDefault();
    const form = event.currentTarget;
    void change(command, values(new FormData(form)), result, reset ? form : undefined);
  }

  if (!accessData) return accessError ? <div role="alert">{accessError} <button type="button" onClick={() => {
    setAccessError(""); void loadAccess().catch((reason) => setAccessError(message(reason)));
  }}>Reintentar</button></div> : <p role="status">Cargando acceso a la empresa…</p>;
  const { roles, current, departments } = accessData;
  const { locations = [], salesReps = [], members = [], invitations = [], driverLinks = [] } = data ?? {};
  const findRole = (roleId?: string) => roles.find((role) => role.id === roleId);
  const currentRole = findRole(current?.role_id);
  const access = currentRole?.access_level;
  const mode = assignmentType(currentRole?.name);
  const assignedRoles = [currentRole, ...(current?.additional_role_ids ?? []).map(findRole)];
  const isCreditName = (name?: string) => /^(creditos y retornos|credits and returns)$/.test(
    (name ?? "").trim().toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "").replace(/\s+/g, " "));
  const creditRole = Boolean(current?.operational_roles.includes("credits_returns") || assignedRoles.some((role) => isCreditName(role?.name)));
  const salesRole = assignedRoles.some((role) => assignmentType(role?.name) === "sales");
  const driverRole = assignedRoles.some((role) => assignmentType(role?.name) === "driver");
  const salesManagement = assignedRoles.some((role) => assignmentType(role?.name) === "sales-management");
  const sellerWorkspace = !salesManagement && salesRole;
  const department = departments.find(({ id }) => id === current?.department_id);
  const roleLabels = [...assignedRoles.map((role) => role?.name), department?.name].map((name) =>
    displayRoleName(name).normalize("NFD").replace(/\p{Diacritic}/gu, "").trim().toLowerCase());
  const billingRole = Boolean(current?.operational_roles.includes("billing") ||
    roleLabels.some((label) => label === "facturacion" || label === "billing"));
  const collectionRole = company.netsuite_account === "5616726" && Boolean(
    current?.operational_roles.includes("collections") || roleLabels.includes("cuentas por cobrar"));
  const dispatchRole = roleLabels.some((label) => ["despacho", "despachos", "dispatch"].includes(label));
  const routeOnly = driverRole && !billingRole && !collectionRole && !creditRole && !salesRole && !salesManagement && !dispatchRole;
  const employeeLocations = [current?.customer_location, ...(current?.additional_locations ?? [])]
    .filter((location): location is string => Boolean(location));
  const receivablesOperator = { company, user: session.user.id, token: session.access_token };
  const drivers = members.filter((member) =>
    [member.role_id, ...member.additional_role_ids].some((roleId) => assignmentType(findRole(roleId)?.name) === "driver"));
  const adminSearch = access === "owner" || access === "admin";
  const documentContext = adminSearch
    ? panel === "billing" ? "billing" : panel === "receivables" ? "collections" : "sales"
    : employeePanel === "billing" && billingRole ? "billing"
      : employeePanel === "receivables" && collectionRole ? "collections"
      : sellerWorkspace ? "sales" : collectionRole ? "collections" : billingRole ? "billing" : "general";
  const search = searchSlot && createPortal(
    <GlobalSearch key={id + ":" + documentContext} company={company} context={documentContext}
      sellerOnly={sellerWorkspace && documentContext === "sales"} allowNetSuite={adminSearch || documentContext === "billing"} />,
    searchSlot,
  );
  const chatEntry = <><button type="button" className="eva-floating-chat" onClick={() => setChat(true)}><Icon name="message" />{t("Hablar con EVA", "Talk to EVA")}</button>
    {chat && <FollowupDialog chat company={id} token={session.access_token} user={session.user.id}
      canManage={access === "owner" || access === "admin"} onClose={() => setChat(false)} onChange={() => setSyncRevision((value) => value + 1)} />}</>;
  const assigned = mode === "sales" ? current?.sales_rep : current?.customer_location;
  const isAdmin = access === "owner" || access === "admin";
  const syncIndicator = company.netsuite_account === "5616726" && <SyncPublicationIndicator key={id} companyId={id} />;
  const master = syncSlot && current?.active && createPortal(<>
    {syncIndicator}
    <NotificationBell company={id} onOpen={() => isAdmin ? setPanel("notifications") : setEmployeePanel("notifications")} />
  </>, syncSlot);
  if (access !== "owner" && access !== "admin") {
    if (access !== "employee" || !current?.active) return <p>Sin acceso activo.</p>;
    const employeeNetSuite = manualNetSuiteAllowed && <Section title={t("Configuración de NetSuite", "NetSuite settings")}>
      <MasterSync companyId={id} token={session.access_token} admin={false} cad
        reload={() => setSyncRevision((version) => version + 1)} />
    </Section>;
    if (sellerWorkspace || salesManagement) {
      const personal = sellerWorkspace;
      const showCustomers = personal && employeePanel === "customers";
      const showAgenda = personal && employeePanel === "agenda";
      const showNotices = personal && employeePanel === "notifications";
      const showRoute = personal && employeePanel === "seller-route";
      const showDeliveries = personal && employeePanel === "seller-deliveries";
      const showBilling = billingRole && employeePanel === "billing";
      const showCredits = creditRole && employeePanel === "credits";
      const showCollections = collectionRole && employeePanel === "receivables";
      const showDriver = driverRole && employeePanel === "deliveries";
      const showDispatch = dispatchRole && employeePanel === "dispatch";
      const showNetSuite = manualNetSuiteAllowed && employeePanel === "netsuite-settings";
      const sellerMenu = <nav className="business-navigation eva-seller-navigation" aria-label="Panel del vendedor">
        <button className="secondary" aria-current={!showCustomers && !showAgenda && !showNotices && !showRoute && !showDeliveries && !showBilling && !showCredits && !showCollections && !showDriver && !showDispatch && !showNetSuite ? "page" : undefined}
          onClick={() => setEmployeePanel("visits")}><Icon name="sales" />{personal ? t("Mis ventas", "My sales") : t("Ventas General", "Company sales")}</button>
        {personal && <><button className="secondary" aria-current={showCustomers ? "page" : undefined}
          onClick={() => setEmployeePanel("customers")}><Icon name="people" />{t("Mis clientes", "My customers")}</button>
        <button className="secondary" aria-current={showAgenda ? "page" : undefined}
          onClick={() => setEmployeePanel("agenda")}><Icon name="calendar" />{t("Mis recordatorios", "My reminders")}</button>
        <button className="secondary" aria-current={showDeliveries ? "page" : undefined}
          onClick={() => setEmployeePanel("seller-deliveries")}><Icon name="truck" />{t("Entregas", "Deliveries")}</button>
        <button className="secondary" aria-current={showRoute ? "page" : undefined}
          onClick={() => setEmployeePanel("seller-route")}><Icon name="route" />{t("Mi rutero", "My route planner")}</button></>}
        {billingRole && <button className="secondary" aria-current={showBilling ? "page" : undefined}
          onClick={() => setEmployeePanel("billing")}><Icon name="invoice" />{t("Facturación", "Billing")}</button>}
        {creditRole && <button className="secondary" aria-current={showCredits ? "page" : undefined}
          onClick={() => setEmployeePanel("credits")}><Icon name="invoice" />{t("Créditos y Retornos", "Credits and returns")}</button>}
        {collectionRole && <button className="secondary" aria-current={showCollections ? "page" : undefined}
          onClick={() => setEmployeePanel("receivables")}><Icon name="invoice" />{t("Cobranzas", "Receivables")}</button>}
        {driverRole && <button className="secondary" aria-current={showDriver ? "page" : undefined}
          onClick={() => setEmployeePanel("deliveries")}><Icon name="truck" />{t("Mis entregas", "My deliveries")}</button>}
        {dispatchRole && <button className="secondary" aria-current={showDispatch ? "page" : undefined}
          onClick={() => setEmployeePanel("dispatch")}><Icon name="route" />{t("Despachos", "Dispatch")}</button>}
        {manualNetSuiteAllowed && <button className="secondary" aria-current={showNetSuite ? "page" : undefined}
          onClick={() => setEmployeePanel("netsuite-settings")}><Icon name="settings" />{t("Configuración", "Settings")}</button>}
      </nav>;
      return <>
        {search}
        {syncSlot && createPortal(<>{syncIndicator}{personal && <NotificationBell company={id} onOpen={() => setEmployeePanel("notifications")} />}</>, syncSlot)}
        {navigation && createPortal(sellerMenu, navigation)}
        <div className={personal ? "eva-field-workspace" : undefined}>
          <div className="eva-field-content">
            {showNetSuite ? employeeNetSuite :
              showBilling ? <Billing company={company} user={session.user.id} token={session.access_token} territory={current.customer_location} active /> :
              showCredits ? <CreditWorkspace companyId={id} token={session.access_token} userLocation={current.customer_location} /> :
              showCollections ? <ReceivablesDashboard key={id} companyId={id} revision={syncRevision} scoped assignedLocations={employeeLocations} operator={receivablesOperator} /> :
              showDriver ? <DriverWorkspace companyId={id} account={company.netsuite_account} /> :
              showDispatch ? <LogisticsCenter companyId={id} locations={employeeLocations} management={false} /> :
              showNotices ? <Notifications company={id} /> : showRoute ?
              <SalesVisitBoard companyId={id} account={company.netsuite_account} personal canEdit showSummary /> : showDeliveries ?
              <SellerDeliveries companyId={id} /> : (showCustomers || showAgenda) ?
              <CustomerCatalog company={company} token={session.access_token} user={session.user.id}
                mode="sales" view={showAgenda ? "agenda" : "clients"} catalogRevision={syncRevision} /> :
              <SalesDashboard companyId={id} cad={company.netsuite_account === "5616726"}
                account={company.netsuite_account} personal={personal} assignedLocations={employeeLocations} canEditVisits={personal} revision={syncRevision} />}
          </div>
        </div>
      </>;
    }
    const initialPanel = creditRole ? "credits" : collectionRole ? "receivables" : billingRole ? "billing" : dispatchRole ? "dispatch" : salesRole ? "visits" : driverRole ? "deliveries" : "customers";
    const requestedPanel = employeePanel ?? initialPanel;
    const activePanel = requestedPanel === "credits" && creditRole ? "credits"
      : requestedPanel === "billing" && billingRole ? "billing"
      : requestedPanel === "receivables" && collectionRole ? "receivables"
      : requestedPanel === "deliveries" && driverRole ? "deliveries"
      : requestedPanel === "dispatch" && dispatchRole ? "dispatch"
      : requestedPanel === "visits" && salesRole ? "visits"
      : requestedPanel === "netsuite-settings" && manualNetSuiteAllowed ? "netsuite-settings"
      : requestedPanel === "notifications" ? "notifications"
      : routeOnly ? "deliveries" : requestedPanel === "agenda" ? "agenda" : "customers";
    return <>
      {master}
      {(!driverRole || billingRole || collectionRole || creditRole || salesRole) && search}
      {!routeOnly && chatEntry}
      {navigation && createPortal(<nav className="business-navigation" aria-label="Panel del empleado">
        {billingRole && <button className="secondary" aria-current={activePanel === "billing" ? "page" : undefined}
          onClick={() => setEmployeePanel("billing")}><Icon name="invoice" />{t("Facturación", "Billing")}</button>}
        {creditRole && <button className="secondary" aria-current={activePanel === "credits" ? "page" : undefined}
          onClick={() => setEmployeePanel("credits")}><Icon name="invoice" />{t("Créditos y Retornos", "Credits and returns")}</button>}
        {collectionRole && <button className="secondary" aria-current={activePanel === "receivables" ? "page" : undefined}
          onClick={() => setEmployeePanel("receivables")}><Icon name="invoice" />{t("Cobranzas", "Receivables")}</button>}
        {driverRole && <button className="secondary" aria-current={activePanel === "deliveries" ? "page" : undefined}
          onClick={() => setEmployeePanel("deliveries")}><Icon name="truck" />{t("Mis entregas", "My deliveries")}</button>}
        {dispatchRole && <button className="secondary" aria-current={activePanel === "dispatch" ? "page" : undefined}
          onClick={() => setEmployeePanel("dispatch")}><Icon name="route" />{t("Despachos", "Dispatch")}</button>}
        {manualNetSuiteAllowed && <button className="secondary" aria-current={activePanel === "netsuite-settings" ? "page" : undefined}
          onClick={() => setEmployeePanel("netsuite-settings")}><Icon name="settings" />{t("Configuración", "Settings")}</button>}
        {salesRole && <button className="secondary" aria-current={activePanel === "visits" ? "page" : undefined}
          onClick={() => setEmployeePanel("visits")}><Icon name="sales" />{t("Ventas", "Sales")}</button>}
        {!routeOnly && <><button className="secondary" aria-current={activePanel === "customers" ? "page" : undefined}
          onClick={() => setEmployeePanel("customers")}><Icon name="people" />{t("Clientes", "Customers")}</button>
        <button className="secondary" aria-current={activePanel === "agenda" ? "page" : undefined}
          onClick={() => setEmployeePanel("agenda")}><Icon name="calendar" />{t("Agenda", "Calendar")}</button></>}
        <button className="secondary" aria-current={activePanel === "notifications" ? "page" : undefined}
          onClick={() => setEmployeePanel("notifications")}><Icon name="bell" />{t("Avisos", "Notifications")}</button>
      </nav>, navigation)}
      {billingRole && <div hidden={activePanel !== "billing"}>
        <Billing company={company} user={session.user.id} token={session.access_token} territory={current?.customer_location} active={activePanel === "billing"} />
      </div>}
      {creditRole && <div hidden={activePanel !== "credits"}><CreditWorkspace key={id} companyId={id} token={session.access_token}
        userLocation={current?.customer_location} /></div>}
      {collectionRole && activePanel === "receivables" && <ReceivablesDashboard key={id} revision={syncRevision} companyId={id} scoped assignedLocations={employeeLocations} operator={receivablesOperator} />}
      {activePanel === "deliveries" && <DriverWorkspace key={id} companyId={id} account={company.netsuite_account} />}
      {activePanel === "dispatch" && <LogisticsCenter key={id} companyId={id} locations={employeeLocations} management={false} />}
      {activePanel === "netsuite-settings" && employeeNetSuite}
      {activePanel === "visits" && <SalesDashboard companyId={id} cad={company.netsuite_account === "5616726"} revision={syncRevision} />}
      {activePanel === "notifications" && <Notifications company={id} />}
      {(activePanel === "customers" || activePanel === "agenda") && <CustomerCatalog key={id} catalogRevision={syncRevision} view={activePanel === "agenda" ? "agenda" : "clients"} company={company} token={session.access_token} user={session.user.id}
      mode={!assigned ? "shared" : "employee"}
      />}
    </>;
  }

  const assignable = roles.filter((role) => role.access_level === "employee" || (role.access_level === "admin" && access === "owner"));
  const assignmentValues = (input: FormData) => ({
    target_role: String(input.get("role")),
    extra_roles: input.getAll("operational_roles").map(String),
    additional_role_ids: input.getAll("additional_role_ids").map(String),
    additional_locations: input.getAll("additional_locations").map(String),
    target_location: String(input.get("location") || ""),
    target_sales_rep: String(input.get("sales_rep") || ""),
  });

  const hasNetSuiteSettings = company.netsuite_account === "5616726";
  const settingsSections = [
    ["general", t("General", "General")], ["netsuite", "NetSuite"], ["locations", t("Locaciones", "Locations")],
    ["security", t("Seguridad", "Security")], ["notifications", t("Notificaciones", "Notifications")],
    ["appearance", t("Personalización", "Personalization")], ["integrations", t("Integraciones", "Integrations")],
    ["system", t("Sistema", "System")],
  ] as const;
  const visibleMembers = members.filter((member) =>
    member.email.toLowerCase().includes(teamSearch.trim().toLowerCase()) &&
    (teamStatus === "all" || member.active === (teamStatus === "active")));
  const editedMember = visibleMembers.find((member) => member.user_id === editingMember &&
    assignable.some((role) => role.id === member.role_id));

  return <>
    {master}
    {search}
      {chatEntry}
    {navigation && createPortal(<nav className="business-navigation" aria-label="Control de empresa">
      <button className="secondary" aria-current={panel === "dashboard" ? "page" : undefined} onClick={() => setPanel("dashboard")}><Icon name="grid" />{t("Inicio", "Home")}</button>
      <button className="secondary" aria-current={panel === "customers" ? "page" : undefined} onClick={() => setPanel("customers")}><Icon name="people" />{t("Clientes", "Customers")}</button>
      {company.netsuite_account === "5616726" && <button className="secondary" aria-current={panel === "receivables" ? "page" : undefined}
        onClick={() => setPanel("receivables")}><Icon name="invoice" />{t("Cobranzas", "Receivables")}</button>}
      <button className="secondary" aria-current={panel === "sales" ? "page" : undefined}
        onClick={() => setPanel("sales")}><Icon name="sales" />{t("Ventas General", "Company sales")}</button>
      <button className="secondary" aria-current={panel === "drivers" ? "page" : undefined} onClick={() => setPanel("drivers")}><Icon name="truck" />{t("Conductores", "Drivers")}</button>
      <button className="secondary" aria-current={panel === "sellers" ? "page" : undefined} onClick={() => setPanel("sellers")}><Icon name="people" />{t("Vendedores", "Sales reps")}</button>
      <button className="secondary" aria-current={panel === "billing" ? "page" : undefined} onClick={() => setPanel("billing")}><Icon name="invoice" />{t("Facturación", "Billing")}</button>
      {company.netsuite_account === "5616726" && <button className="secondary" aria-current={panel === "credits" ? "page" : undefined} onClick={() => setPanel("credits")}><Icon name="invoice" />{t("Créditos y Retornos", "Credits and returns")}</button>}
      <button className="secondary" aria-current={panel === "notifications" ? "page" : undefined} onClick={() => setPanel("notifications")}><Icon name="bell" />{t("Avisos", "Notifications")}</button>
      <button className="secondary" aria-current={panel === "team" ? "page" : undefined} onClick={() => setPanel("team")}><Icon name="people" />{t("Equipo", "Team")}</button>
      <button className="secondary" aria-current={panel === "route-catalog" ? "page" : undefined} onClick={() => setPanel("route-catalog")}><Icon name="route" />{t("Catálogo de rutas", "Routes")}</button>
      <button className="secondary" aria-current={panel === "config" ? "page" : undefined}
        onClick={() => setPanel("config")}><Icon name="settings" />{t("Config", "Settings")}</button>
    </nav>, navigation)}
    {panel === "receivables" && company.netsuite_account === "5616726" && <ReceivablesDashboard key={id} revision={syncRevision} companyId={id} operator={receivablesOperator} />}
    {needsTeam && !data && (adminError ? <div role="alert">{adminError} <button type="button" onClick={() => {
      setAdminError(""); void loadTeam().catch((reason) => setAdminError(message(reason)));
    }}>Reintentar</button></div> : <p role="status">Cargando datos de esta sección…</p>)}
    {panel === "drivers" && data && <LogisticsCenter key={id} companyId={id} locations={locations.map(({ location }) => location)}
      onManageEmployees={() => setPanel("team")} />}
    {panel === "sellers" && <SalesVisitBoard companyId={id} canEdit showSummary />}
    {panel === "billing" && <Billing company={company} user={session.user.id} token={session.access_token} active />}
    {panel === "credits" && <CreditWorkspace key={id} companyId={id} token={session.access_token}
        userLocation={current?.customer_location} />}
    {panel === "notifications" && <Notifications company={id} />}
    {panel === "sales" && <SalesDashboard key={id} revision={syncRevision} management companyId={id} cad={company.netsuite_account === "5616726"} />}
    {panel === "dashboard" && <BusinessDashboard key={syncRevision} company={company.id} onNavigate={setPanel} />}
    {panel === "customers" && <CustomerCatalog key={id} catalogRevision={syncRevision} company={company} token={session.access_token} user={session.user.id} mode="business" />}
    <div hidden={panel !== "config" || settingsPane !== "netsuite"}>
      <MasterSync key={id} companyId={id} token={session.access_token} admin={isAdmin} cad={hasNetSuiteSettings}
        manualVisible={panel === "config" && settingsPane === "netsuite" && hasNetSuiteSettings}
        reload={() => setSyncRevision((version) => version + 1)} />
    </div>
    {panel === "config" && data && <>
      <header className="eva-page-heading"><h1>{t("Configuración", "Settings")}</h1></header>
      <div className="eva-button-group" role="group" aria-label={t("Secciones de configuración", "Settings sections")}>
        {settingsSections.map(([value, label]) => <InternalTab key={value} active={settingsPane === value}
          onClick={() => setSettingsPane(value)}>{label}</InternalTab>)}
      </div>
      {settingsPane === "general" && <Section title={t("Empresa", "Company")}><p>{company.name}</p></Section>}
      {settingsPane === "netsuite" && (hasNetSuiteSettings ? <div>
        <div className="eva-settings-grid">
          <ManualSyncSettings companyId={id} roles={[
            ...Object.entries(operationalLabels).map(([id, label]) => ({ id, label })),
            ...roles.filter((role) => role.access_level === "employee").map(({ id, name }) => ({ id, label: `${displayRoleName(name)} (rol)` })),
          ]} />
          <TransactionLookup key={`${id}:invoice`} companyId={id} kind="invoice" />
          <TransactionLookup key={`${id}:credit`} companyId={id} kind="credit" />
          <TransactionLookup key={`${id}:other`} companyId={id} kind="other" />
        </div>
      </div> : <p>{t("Esta empresa no tiene una cuenta de NetSuite configurada.", "This company has no configured NetSuite account.")}</p>)}
      {settingsPane === "locations" && <LocationSettings companyId={id} locations={locations.map(({ location }) => location)} />}
      {settingsPane === "security" && <Section title={t("Roles y permisos", "Roles and permissions")}>
        <button type="button" className="secondary" onClick={() => setPanel("team")}>{t("Administrar equipo", "Manage team")}</button>
      </Section>}
      {settingsPane === "notifications" && <Notifications company={id} />}
      {settingsPane === "appearance" && <Section title={t("Preferencias individuales", "Account preferences")}>
        <button type="button" className="secondary" onClick={() => window.dispatchEvent(new Event("eva-open-preferences"))}>
          {t("Abrir preferencias", "Open preferences")}
        </button>
      </Section>}
      {settingsPane === "integrations" && <Section title={t("Integraciones", "Integrations")}>
        <p>{t("La integración de NetSuite se administra en su propio apartado.", "Manage NetSuite in its own section.")}</p>
        <button type="button" className="secondary" onClick={() => setSettingsPane("netsuite")}>NetSuite</button>
      </Section>}
      {settingsPane === "system" && <Section title={t("Sistema", "System")}><p>EVA 2.0.0</p>{syncIndicator}</Section>}
    </>}
    {panel === "route-catalog" && <RouteCatalogAdmin key={company.id} companyId={company.id} />}
    {panel === "team" && data && <>
    <header className="eva-page-heading"><h1>{t("Equipo", "Team")}</h1></header>
    {error && <p className="eva-feedback" role="alert">{error}</p>}
    {status && <p className="eva-feedback" role="status">{status}</p>}
    <div className="eva-workbench-pair eva-workbench-directory">
    <Section title="Empleados" className={teamStyles.directory}>
      <div className={teamStyles.filters}>
        <label>{t("Buscar empleado", "Find an employee")}
          <input type="search" placeholder={t("Correo del empleado", "Employee email")} value={teamSearch}
            onChange={(event) => setTeamSearch(event.target.value)} />
        </label>
        <label>{t("Estado", "Status")}
          <select value={teamStatus} onChange={(event) => setTeamStatus(event.target.value)}>
            <option value="all">{t("Todos", "All")}</option>
            <option value="active">{t("Activos", "Active")}</option>
            <option value="inactive">{t("Desactivados", "Inactive")}</option>
          </select>
        </label>
      </div>
      <div className="table-scroll"><table className="team-table eva-mobile-records">
        <thead><tr><th scope="col">Empleado</th><th scope="col">Roles</th><th scope="col">Asignación</th><th scope="col">Estado</th><th scope="col">Acción</th></tr></thead>
        <tbody>
        {visibleMembers.map((member) => {
          const role = findRole(member.role_id);
          const editable = assignable.some((item) => item.id === member.role_id);
          const driverLabel = driverLinks.find((link) => link.user_id === member.user_id)?.route_label;
          const hasDriver = drivers.some(({ user_id }) => user_id === member.user_id);
          const labels = [...new Set([displayRoleName(role?.name), ...member.operational_roles.map((key) => operationalLabels[key]), ...member.additional_role_ids.map((roleId) => displayRoleName(findRole(roleId)?.name)).filter(Boolean)])];
          return <tr key={member.user_id}>
              <th scope="row">{member.email}</th>
              <td data-label="Roles"><div className="team-role-tags">{labels.map((label) => <span key={label}>{label}</span>)}</div></td>
              <td data-label="Asignación">{hasDriver && <span className="eva-assignment"><Icon name="truck" />{driverLabel || "Sin conductor vinculado"}</span>}
                {assignmentType(role?.name) !== "driver" && <span>{assignmentText(role?.name, member)}</span>}</td>
              <td data-label="Estado"><span className="eva-assignment"><Icon name={member.active ? "done" : "close"} />{member.active ? "Activo" : "Desactivado"}</span></td>
              <td data-label="Acción">{editable && <button type="button" className="secondary" aria-haspopup="dialog"
                onClick={() => setEditingMember(member.user_id)}><Icon name="edit" />Editar</button>}</td>
            </tr>;
        })}
      </tbody></table></div>
      {!visibleMembers.length && <p role="status" className="muted">{t("No se encontraron empleados.", "No employees found.")}</p>}
      {editedMember && <EmployeeEditor key={editedMember.user_id} companyId={id} member={editedMember} roles={assignable}
        locations={locations} salesReps={salesReps} assignmentValues={assignmentValues}
        onClose={() => setEditingMember(undefined)} onSaved={() => {
          setEditingMember(undefined);
          showOperationNotice(t("Empleado actualizado.", "Employee updated."));
          void load().catch(() => setError(t("El empleado se guardó. No se pudo actualizar la tabla.", "The employee was saved. The table could not be refreshed.")));
        }} />}
    </Section>
    <div className="eva-workbench-stack">
    <Section title="Invitar empleado">
      <p className="muted">La persona invitada debe entrar con ese correo para aceptar.</p>

      <form className={teamStyles.form} key={invitationRevision} onSubmit={(event) => formAction(event, "invite_employee_with_assignment", (input) => ({
        ...assignmentValues(input), employee_email: input.get("email"),
      }), "Invitación registrada. Disponible durante siete días.")}>
        <label>Correo<input name="email" type="email" autoComplete="off" maxLength={254} required /></label>
        <AssignmentFields roles={assignable} locations={locations} salesReps={salesReps} />
        <button disabled={busy}><Icon name="plus" />Crear invitación</button>
      </form>
      {invitations.map((item) => <div className={teamStyles.invitation} key={item.email}>
        <span>{item.email} · {[...new Set([displayRoleName(findRole(item.role_id)?.name), ...item.operational_roles.map((key) => operationalLabels[key]), ...item.additional_role_ids.map((roleId) => displayRoleName(findRole(roleId)?.name)).filter(Boolean)])].join(", ")} · {(item.driver_label || assignmentText(findRole(item.role_id)?.name, item))} · {new Date(item.expires_at) > new Date() ? "Pendiente" : "Vencida"}</span>
        {assignable.some((role) => role.id === item.role_id) && <>
          <button className="secondary" disabled={busy} onClick={() => void change("invite_employee_with_assignment", {
            employee_email: item.email, target_role: item.role_id, extra_roles: item.operational_roles, additional_role_ids: item.additional_role_ids, additional_locations: item.additional_locations,
            target_location: item.customer_location || "", target_sales_rep: item.sales_rep || "",
            ...(item.driver_label ? { target_driver_label: item.driver_label } : {}),
          }, "")}>Reenviar correo</button>
          <button className="link" disabled={busy}
            onClick={() => void change("cancel_employee_invitation", { employee_email: item.email }, "Invitación cancelada.")}>Cancelar</button>
        </>}
      </div>)}
    </Section>
    <Section title="Roles">
        <ul className={teamStyles.roleList}>{roles.map((role) => <li key={role.id}>{displayRoleName(role.name)}</li>)}</ul>
        <form className="row" onSubmit={(event) => formAction(event, "add_company_role", (input) => ({
          role_name: input.get("name"),
        }), "Rol creado.")}>
          <label>Nombre del rol<input name="name" minLength={2} maxLength={80} required /></label>
          <button disabled={busy}><Icon name="plus" />Agregar rol</button>
        </form>
      </Section>
    </div>
    </div>
    </>}
  </>;
}

function BusinessDashboard({ company, onNavigate }: {
  company: string; onNavigate: (panel: BusinessPanel) => void;
}) {
  const t = usePortalText();
  const locale = t("es-US", "en-US");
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
  if (!stats) return <Loading>{t("Cargando indicadores…", "Loading metrics…")}</Loading>;

  const metrics = [
    { label: t("Clientes", "Customers"), icon: "people", value: stats.customers, target: "customers" },
    { label: t("Empleados activos", "Active employees"), icon: "grid", value: stats.employees, target: "team" },
    { label: t("Vendedores activos", "Active sales reps"), icon: "sales", value: stats.sales, target: "sellers" },
    { label: t("Conductores activos", "Active drivers"), icon: "truck", value: stats.drivers, target: "drivers" },
  ] as const;
  return <>
    <div className="eva-dashboard-heading"><h1>{t("Inicio", "Home")}</h1></div>
    <section aria-label={t("Indicadores de la empresa", "Company metrics")} className="business-metrics">
      {metrics.map(({ label, icon, value, target }) => <button className="card business-metric" key={label}
        onClick={() => onNavigate(target)}>
        <span className="metric-icon"><Icon name={icon} /></span><span>{label}</span><strong>{value.toLocaleString(locale)}</strong>
      </button>)}
    </section>
    <div className="eva-workbench-pair business-sections">
      <Section title={t("Pendientes del equipo", "Team to-dos")}>
        <WorkbenchChart title={t("Cuentas y asignaciones", "Accounts and assignments")} items={[
          { label: t("Invitaciones pendientes", "Pending invitations"), value: stats.pending },
          { label: t("Cuentas inactivas", "Inactive accounts"), value: stats.inactive },
          { label: t("Vendedores sin asignar", "Unassigned sales reps"), value: stats.sales_unassigned },
        ]} />
        <button className="secondary" onClick={() => onNavigate("team")}><Icon name="people" />{t("Administrar equipo", "Manage team")}</button>
      </Section>
      <Section title={t("Actualización de clientes", "Customer updates")}>
        {stats.last_import ? <p><strong>{stats.last_import.name}</strong><br />
          <time dateTime={stats.last_import.date}>{new Date(stats.last_import.date).toLocaleString(locale)}</time></p>
          : <p className="muted">{t("Sin importaciones registradas.", "No imports recorded.")}</p>}
        <button className="secondary" onClick={() => onNavigate("customers")}><Icon name="people" />{t("Administrar clientes", "Manage customers")}</button>
      </Section>
    </div>
  </>;
}

function displayRoleName(name?: string) {
  const label = name?.trim() || "";
  // Older catalog records can contain UTF-8 for ó interpreted as Latin-1.
  if (/^facturaci(?:Ã³|ó|o)n$/i.test(label)) return "Facturación";
  if (/^secretar(?:Ã[­í]?|í|i)a$/i.test(label)) return "Secretaría";
  if (/^cuentas por cobrar$/i.test(label)) return "Cuentas por Cobrar";
  return label;
}

function assignmentType(role?: string) {
  const name = role?.trim().toLowerCase() || "";
  if (["ventas general", "sales", "administrador de ventas", "sales manager"].includes(name)) return "sales-management";
  if (["vendedor", "vendedores", "sales rep", "sales representative"].includes(name)) return "sales";
  if (["conductor", "conductores", "driver", "drivers"].includes(name)) return "driver";
  return "location";
}

function assignmentText(role: string | undefined, item: Pick<Invitation, "customer_location" | "additional_locations" | "sales_rep">) {
  switch (assignmentType(role)) {
    case "sales": return item.sales_rep || "Sales Rep sin asignar";
    case "driver": return "Sin conductor vinculado";
    case "sales-management": return "Ventas generales";
    default: return [item.customer_location, ...item.additional_locations].filter(Boolean).join(" · ") || "Sin ubicación asignada";
  }
}

function EmployeeEditor({ companyId, member, roles, locations, salesReps, assignmentValues, onClose, onSaved }: {
  companyId: string; member: Member; roles: Role[]; locations: CustomerLocation[]; salesReps: SalesRep[];
  assignmentValues: (input: FormData) => Record<string, unknown>; onClose: () => void; onSaved: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const t = usePortalText();
  const { directory, error: directoryError } = useDriverLinkDirectory(companyId, true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const current = directory?.accounts.find((account) => account.id === member.user_id);
  useEffect(() => { if (!dialog.current?.open) dialog.current?.showModal(); }, []);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!directory || saving) return;
    const fields = new FormData(event.currentTarget);
    const driver = directory.drivers.find((resource) => resource.id === fields.get("driver_resource"));
    const movesAccount = Boolean(current?.resource && current.resource !== driver?.id);
    const movesDriver = Boolean(driver?.employee && driver.employee !== member.user_id);
    if ((movesAccount || movesDriver) && !await confirmOperation(t("Cambiar vínculo de conductor", "Change driver link"),
      t("El historial se conserva. Despachos debe volver a publicar las rutas vigentes que cambien de cuenta.",
        "History is kept. Dispatch must republish current routes that change accounts."))) return;
    setSaving(true);
    setError("");
    try {
      const { error } = await supabase!.rpc("eva_update_employee_logistics", {
        target_company: companyId, ...assignmentValues(fields), employee: member.user_id,
        employee_active: fields.get("active") === "yes", driver_resource: driver?.id ?? null,
        reassign: movesAccount || movesDriver,
      });
      if (error) setError(error.message);
      else onSaved();
    } catch (failure) { setError(message(failure)); }
    finally { setSaving(false); }
  }
  return <dialog ref={dialog} className="eva-profile-dialog eva-employee-editor" aria-label={t("Editar empleado", "Edit employee")}
    onClose={onClose} onCancel={(event) => { if (saving) event.preventDefault(); }}>
    <header><h2>{t("Editar empleado", "Edit employee")}</h2>
      <button type="button" className="secondary eva-dialog-close" aria-label={t("Cerrar", "Close")} disabled={saving}
        onClick={() => dialog.current?.close()}><Icon name="close" /></button>
    </header>
    <form onSubmit={(event) => void save(event)}>
      <fieldset><legend>{t("Información del empleado", "Employee information")}</legend>
        <p className="eva-employee-contact">{member.email}</p>
      </fieldset>
      <AssignmentFields roles={roles} locations={locations} salesReps={salesReps} member={member}
        driverChoices={directory?.drivers} currentDriver={current?.resource} />
      <fieldset><legend>{t("Estado", "Status")}</legend>
        <label>{t("Acceso a EVA", "EVA access")}<select name="active" defaultValue={member.active ? "yes" : "no"}>
          <option value="yes">{t("Activo", "Active")}</option><option value="no">{t("Desactivado", "Inactive")}</option>
        </select></label>
      </fieldset>
      {(error || directoryError) && <p role="alert">{error || directoryError}</p>}
      <footer><button type="button" className="secondary" disabled={saving} onClick={() => dialog.current?.close()}>{t("Cancelar", "Cancel")}</button>
        <button type="submit" disabled={saving || !directory}>{saving ? t("Guardando…", "Saving…") : t("Guardar", "Save")}</button>
      </footer>
    </form>
  </dialog>;
}

function AssignmentFields({ roles, locations, salesReps, member, driverChoices, currentDriver }: {
  roles: Role[]; locations: CustomerLocation[]; salesReps: SalesRep[]; member?: Member;
  driverChoices?: DriverResource[]; currentDriver?: string | null;
}) {
  const [roleId, setRoleId] = useState(member?.role_id || "");
  const kind = assignmentType(roles.find((role) => role.id === roleId)?.name);
  const isSales = kind === "sales";
  const value = isSales ? member?.sales_rep : member?.customer_location;
  const options = isSales ? salesReps.map(({ sales_rep }) => sales_rep) : locations.map(({ location }) => location);
  const label = isSales ? "Vendedor" : "Locación principal";

  const [extra, setExtra] = useState<OperationalRole[]>(member?.operational_roles ?? []);
  const [primaryLocation, setPrimaryLocation] = useState(member?.customer_location ?? "");
  const [selectedLocations, setSelectedLocations] = useState(member?.additional_locations ?? []);
  const [additional, setAdditional] = useState(member?.additional_role_ids ?? []);
  const [selectedDriver, setSelectedDriver] = useState<string>();
  const mainName = displayRoleName(roles.find((role) => role.id === roleId)?.name);
  const hasKind = (assignment: string) => [roleId, ...additional].some((id) =>
    assignmentType(roles.find((role) => role.id === id)?.name) === assignment);
  const hasDriver = hasKind("driver");
  const hasSeller = hasKind("sales");
  const driver = driverChoices?.find((item) => item.id === (selectedDriver ?? currentDriver));
  const hasDriverLocation = !driver?.location || [primaryLocation, ...selectedLocations].some((loc) =>
    loc.trim().toLocaleLowerCase() === driver.location?.trim().toLocaleLowerCase());

  return <>
    <fieldset><legend>Roles</legend><div className={teamStyles.roleFields}>
      <label>Rol principal
        <select name="role" value={roleId} required onChange={(event) => {
          const next = event.target.value;
          const nextName = displayRoleName(roles.find((role) => role.id === next)?.name);
          setRoleId(next);
          setAdditional((previous) => previous.filter((role) => role !== next));
          setExtra((previous) => previous.filter((role) => operationalLabels[role] !== nextName));
        }}>
          <option value="" disabled>Selecciona un rol</option>
          {roles.map((role) => <option key={role.id} value={role.id}>{displayRoleName(role.name)}</option>)}
        </select>
      </label>
      <fieldset className={teamStyles.permissions}>
        <legend>Roles adicionales</legend>
        <div className={teamStyles.options}>
          {roles.filter((role) => role.access_level === "employee" &&
            !Object.values(operationalLabels).some((label) => label === displayRoleName(role.name))).map((role) => {
            const isMain = roleId === role.id;
            return <label key={role.id}>
              <input type="checkbox" name="additional_role_ids" value={role.id} disabled={isMain}
                checked={isMain || additional.includes(role.id)}
                onChange={(event) => {
                  const enabled = event.target.checked;
                  setAdditional((previous) => enabled ? [...previous, role.id] : previous.filter((value) => value !== role.id));
                }} />
              {displayRoleName(role.name)}{isMain && <small>Principal</small>}
            </label>;
          })}
          {(Object.keys(operationalLabels) as OperationalRole[]).map((role) => {
            const isMain = operationalLabels[role] === mainName;
            return <label key={role}>
              <input type="checkbox" name="operational_roles" value={role} disabled={isMain}
                checked={isMain || extra.includes(role)}
                onChange={(event) => {
                  const enabled = event.target.checked;
                  setExtra((previous) => enabled ? [...previous, role] : previous.filter((value) => value !== role));
                }} />
              {operationalLabels[role]}{isMain && <small>Principal</small>}
            </label>;
          })}
        </div>
      </fieldset>
    </div></fieldset>
    {member ? <>
      <fieldset><legend>Locaciones</legend>
        {(kind === "location" || hasDriver) && <label>Locación principal
          <select name="location" value={primaryLocation} onChange={(event) => {
            setPrimaryLocation(event.target.value);
            setSelectedLocations((previous) => previous.filter((item) => item !== event.target.value));
          }}>
            <option value="">Sin locación asignada</option>
            {[...new Set([primaryLocation, ...locations.map(({ location }) => location)])].filter(Boolean).map((loc) => <option key={loc}>{loc}</option>)}
          </select>
        </label>}
        <fieldset className={teamStyles.permissions}><legend>Locaciones adicionales</legend>
          <div className={teamStyles.options}>
            {[...new Set([...locations.map(({ location }) => location), ...selectedLocations])].sort().map((loc) =>
              <label key={loc}><input type="checkbox" name="additional_locations" value={loc}
                disabled={loc === primaryLocation && (kind === "location" || hasDriver)}
                checked={selectedLocations.includes(loc) || (loc === primaryLocation && (kind === "location" || hasDriver))}
                onChange={(event) => {
                  const checked = event.target.checked;
                  setSelectedLocations((previous) => checked ? [...previous, loc] : previous.filter((item) => item !== loc));
                }} />{loc}</label>)}
          </div>
        </fieldset>
      </fieldset>
      {(hasDriver || hasSeller) && <fieldset><legend>Vinculaciones operativas</legend>
        {hasSeller && <label>Vendedor<select name="sales_rep" defaultValue={member.sales_rep ?? ""}>
          <option value="">Seleccionar</option>
          {[...new Set([member.sales_rep, ...salesReps.map(({ sales_rep }) => sales_rep)])].filter(Boolean)
            .map((rep) => <option key={rep}>{rep}</option>)}
        </select></label>}
        {hasDriver && <label>Conductor del catálogo<select name="driver_resource" value={selectedDriver ?? currentDriver ?? ""}
          disabled={!driverChoices} onChange={(event) => setSelectedDriver(event.target.value)}>
          <option value="">Sin vinculación</option>
          {driverChoices?.filter((item) => item.active || item.id === currentDriver).map((item) => <option key={item.id} value={item.id}
            disabled={item.ambiguous}>{item.name} · {item.location || "Sin locación"}{item.employee && item.employee !== member.user_id ? " · Vinculado a otra cuenta" : ""}</option>)}
        </select></label>}
        {hasDriver && driver?.location && !hasDriverLocation && <p role="status">Esta vinculación requiere {driver.location}.
          {" "}<button type="button" className="secondary" onClick={() => {
            setPrimaryLocation(driver.location!);
            setSelectedLocations((previous) => previous.filter((loc) => loc !== driver.location));
          }}>Usar como locación principal</button></p>}
      </fieldset>}
    </> : <>
    {roleId && (kind === "sales" || kind === "location" || kind === "driver") && <label>{label}
      <select key={kind} name={isSales ? "sales_rep" : "location"} defaultValue={value || ""} required={!member}
        onChange={(event) => {
          if (isSales) return;
          const next = event.target.value;
          setPrimaryLocation(next);
          setSelectedLocations((previous) => previous.filter((location) => location !== next));
        }}>
        <option value="" disabled>{options.length ? "Seleccionar" : "Actualiza el catálogo de clientes para cargar opciones"}</option>
        {value && !options.includes(value) && <option value={value}>{value}</option>}
        {options.map((option) => <option key={option} value={option}>{option}</option>)}
      </select>
    </label>}
    {roleId && !isSales && additional.some((id) => assignmentType(roles.find((role) => role.id === id)?.name) === "sales") &&
      <label>Vendedor<select name="sales_rep" required>
        <option value="">Seleccionar</option>{salesReps.map(({ sales_rep }) => <option key={sales_rep}>{sales_rep}</option>)}
      </select></label>}
    {roleId && <fieldset className={teamStyles.permissions}>
      <legend>Locaciones adicionales</legend>
      <div className={teamStyles.options}>
        {[...new Set([...locations.map(({ location }) => location), ...selectedLocations])].sort().map((location) =>
          <label key={location}><input type="checkbox" name="additional_locations" value={location}
            disabled={!isSales && location === primaryLocation}
            checked={!isSales && location === primaryLocation || selectedLocations.includes(location)}
            onChange={(event) => {
              const checked = event.target.checked;
              setSelectedLocations((previous) => checked ? [...previous, location] : previous.filter((item) => item !== location));
            }} />{location}</label>)}
      </div>
    </fieldset>}
    </>}
  </>;
}
