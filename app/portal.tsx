"use client";

import {demoAddress,demoMode,demoProfile,demoWarning,enterDemo,leaveDemo} from "./demo-read";
import {DemoGuests} from "./demo-guests";
import { OpsLoader } from "./ops-loader";
import { AccountMenu, PortalLanguage, usePortalText } from "./account-menu";
import { readPendingInvitations, type InvitationResult } from "./pending-invitations";
import { FollowupDialog } from "./followup";
import { ThemeButton } from "./theme-button";
import { Icon } from "./eva-icon";
import { Route } from "lucide-react";
import { BusinessDashboard } from "./business-dashboard";

import type { Session } from "@supabase/supabase-js";
import Link from "next/link";
import { AppShell, RoleNavigation } from "./executive-shell";
import { SharedModal } from "./shared-modal";
import { DialogClose } from "./ui/shadcn/dialog";
import { Input } from "./ui/shadcn/input";
import { Button } from "./ui/shadcn/button";
import { createPortal } from "react-dom";
import { action, message, supabase } from "./client";
import { CustomerCatalog } from "./customer-catalog";
import { Billing } from "./billing";
import { OnlineUsers, usePresenceReporting } from "./online-users";
import { Activity,Database } from "lucide-react";
import { CompanyDocumentSettings } from "./company-document-settings";
import { LocationSettings } from "./location-settings";
import { DriverWorkspace, SellerDeliveries } from "./driver-workspace";
import { LogisticsCenter } from "./logistics-center";
import { useDriverLinkDirectory, type DriverResource } from "./driver-account-links";
import { InternalTab } from "./internal-tab";
import { MultiSelectOptions } from "./multi-select-options";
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
type BusinessPanel = "drivers" | "sellers" | "billing" | "credits" | "notifications" | "sales" | "sales-visits" | "receivables" | "dashboard" | "customers" | "team" | "presence" | "route-catalog" | "config";
function Section({ title, children, className = "" }: { title: string; children: ReactNode; className?: string }) {
  const icons = { Empleados: "people", "Invitar empleado": "plus", Roles: "settings", "Tus invitaciones": "bell", "Acceso Business": "grid" } as const;
  const icon = icons[title as keyof typeof icons];
  return <section className={`card ${className}`}><h2 className="eva-section-heading">{icon && <Icon name={icon} />}{title}</h2>{children}</section>;
}

export function Portal({ mode }: { mode: PortalMode }) {
  const [blocked,setBlocked]=useState(false);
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
    if(demoMode){
      let active=true;
      const warn=()=>setBlocked(true);
      function intercept(event:MouseEvent){
        const target=event.target instanceof Element?event.target.closest("button,a,input[type=submit]"):null;
        if(!target)return;
        const label=target.getAttribute("aria-label")||target.textContent?.trim()||"";
        const external=target instanceof HTMLAnchorElement&&target.origin!==location.origin&&!(target.protocol==="https:"&&target.hostname==="www.google.com"&&target.pathname.startsWith("/maps/"))&&target.protocol!=="blob:";
        if(external||/^(guardar|enviar|confirmar|eliminar|iniciar ruta|reasignar|importar|sincronizar|publicar|restablecer contraseña|revocar|desactivar)( |$)/i.test(label)){
          event.preventDefault();event.stopImmediatePropagation();warn();
        }
      }
      document.addEventListener("click",intercept,true);
      const check=()=>demoProfile().then(p=>{
        if(!active)return;
        setSession(current=>current??({access_token:"",user:{id:p.id,email:p.email,user_metadata:{}}} as Session));
        setReady(true);
      }).catch(()=>{if(active)void leaveDemo()});
      void check();
      const interval=setInterval(check,30000);
      window.addEventListener("focus",check);
      window.addEventListener("eva-demo-denied",warn);
      return ()=>{document.removeEventListener('click',intercept,true);active=false;clearInterval(interval);window.removeEventListener("focus",check);window.removeEventListener("eva-demo-denied",warn)};
    }
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, current) => {
      setSession(current);
      setReady(true);
    });
    return () => subscription.unsubscribe();
  }, []);
  return <PortalLanguage.Provider value={language}>
    {blocked&&<div role="alert" className="fixed inset-x-2 top-3 z-[9999] mx-auto max-w-md rounded-md border bg-background p-3 text-foreground shadow-lg">{demoWarning} <button onClick={()=>setBlocked(false)}>Cerrar</button></div>}
    <AppShell authenticated={Boolean(session)} contentRef={main}
      brand={<span ref={setBranding}/>}
      navigation={<div ref={setNavigation}/>}
      search={<div className="eva-search-slot" ref={setSearchSlot}/>}
      account={<><div className="eva-header-actions" ref={setSyncSlot}/>
        {demoMode&&session?<button type="button" onClick={()=>void leaveDemo()}>Demo · Salir</button>:session ? <AccountMenu key={session.user.id} userId={session.user.id} email={session.user.email ?? ""}
          profile={session.user.user_metadata} setLanguage={setLanguage}/> : <ThemeButton portal/>}</>}>
      {!supabase ? <p role="alert">Configura las variables públicas de Supabase para iniciar EVA.</p>
        : !ready ? <Loading>Cargando sesión…</Loading>
        : session ? <Workspace key={session.user.id} session={session} mode={mode} branding={branding} navigation={navigation} searchSlot={searchSlot} syncSlot={syncSlot} />
        : <Login mode={mode} />}
    </AppShell>
  </PortalLanguage.Provider>;
}

function Login({ mode }: { mode: PortalMode }) {
  const [recover, setRecover] = useState(false);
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
    if (recover) {
      setError("");
      setStatus("");
      if (Number(localStorage.getItem("eva-reset-after")) > Date.now()) {
        setError("Espera un minuto antes de solicitar otro enlace.");
        return;
      }
      setBusy(true);
      try {
        localStorage.setItem("eva-reset-after", String(Date.now() + 60000));
        const result = await supabase.auth.resetPasswordForEmail(email, {redirectTo: new URL("/employee/setup", location.origin).href});
        if (result.error && (!result.error.status || result.error.status===429 || result.error.status>=500)) {
          setError("Servicio temporalmente no disponible. Inténtalo de nuevo más tarde.");
          return;
        }
        setStatus("Si la cuenta admite recuperación, recibirás un enlace por correo. Revisa también el correo no deseado.");
      } catch {
        setError("No se pudo conectar. Inténtalo de nuevo en un minuto.");
      } finally { setBusy(false); }
      return;
    }
    const password = String(input.get("password"));
    setBusy(true);
    setStatus("");
    setError("");
    try {
      if(demoAddress(email)){await enterDemo(email,password);return}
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
      {!recover && <label>Contraseña<input name="password" type="password" autoComplete={register ? "new-password" : "current-password"} minLength={register ? 8 : undefined} required /></label>}
      <button disabled={busy}>{busy ? "Procesando…" : recover ? "Enviar enlace" : register ? "Crear cuenta" : "Iniciar sesión"}</button>
    </form>
    {!register && <button type="button" className="link" disabled={busy} onClick={() => { setRecover(!recover); setError(""); setStatus(""); }}>{recover ? "Volver al inicio de sesión" : "¿Olvidaste tu contraseña? / Forgot password?"}</button>}
    {error && <p role="alert">{error}</p>}
    {status && <p role="status">{status}</p>}
    <div className="row portal-links">
      {mode === "business" && <Link href="/business/register">Registrar empresa</Link>}
      {mode === "registration" && <Link href="/business">Business Login</Link>}
      {mode === "business" && <button className="link" onClick={() => { setRecover(false); setEmployeeSignup(!employeeSignup); setStatus(""); setError(""); }}>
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
      const fromNotice = new URLSearchParams(window.location.search).get("company");
      const candidate = preferredCompany || previous || fromNotice;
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
  }}>Reintentar</button></div> : <OpsLoader variant="table">Cargando acceso…</OpsLoader>;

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
  const [inviting, setInviting] = useState(false);
  const [settingsPane, setSettingsPane] = useState<"general" | "netsuite" | "locations" | "security" | "notifications" | "appearance" | "integrations" | "system">("general");
  const [editingMember, setEditingMember] = useState<string>();
  const [teamSearch, setTeamSearch] = useState("");
  const [teamStatus, setTeamStatus] = useState("all");
  const [routeInbox,setRouteInbox]=useState(false);
  const [employeePanel, setEmployeePanel] = useState<"drivers" | "billing" | "credits" | "customers" | "receivables" | "agenda" | "notifications" | "visits" | "sales-visits" | "deliveries" | "dispatch" | "seller-route" | "seller-deliveries">();
  useEffect(() => {
    const destination = new URLSearchParams(window.location.search).get("eva");
    if (destination === "route") setEmployeePanel("deliveries");
    if (destination === "notifications") {
      setEmployeePanel("notifications");
      setPanel("notifications");
    }
  }, []);
  const [accessData, setAccessData] = useState<{ current: Member | null; roles: Role[]; departments: { id: string; name: string }[] }>();
  const [data, setData] = useState<{ locations: CustomerLocation[]; salesReps: SalesRep[]; members: Member[]; invitations: Invitation[]; driverLinks: { user_id: string; route_label: string }[] }>();
  const [accessError, setAccessError] = useState("");
  const [adminError, setAdminError] = useState("");
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const id = company.id;
  usePresenceReporting(id,session.user.id,!demoMode&&Boolean(accessData?.current?.active));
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
    let checking = false;
    async function refresh() {
      if (checking || document.hidden) return;
      checking = true;
      try {
        await loadAccess(controller.signal);
        if (!controller.signal.aborted) setAccessError("");
      } catch (reason) {
        if (!controller.signal.aborted) setAccessError(message(reason));
      } finally { checking = false; }
    }
    void refresh();
    const timer = window.setInterval(refresh, 30_000);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [loadAccess]);

  useEffect(() => {
    if (!needsTeam || data) return;
    const controller = new AbortController();
    void loadTeam(controller.signal).catch((reason) => { if (!controller.signal.aborted) setAdminError(message(reason)); });
    return () => controller.abort();
  }, [data, loadTeam, needsTeam]);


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
  }}>Reintentar</button></div> : <OpsLoader variant="table">Cargando acceso a la empresa…</OpsLoader>;
  const { roles, current, departments } = accessData;
  const { locations = [], salesReps = [], members = [], invitations = [], driverLinks = [] } = data ?? {};
  const findRole = (roleId?: string) => roles.find((role) => role.id === roleId);
  const currentRole = findRole(current?.role_id);
  const access = currentRole?.access_level;
  const assignedRoles = [currentRole, ...(current?.additional_role_ids ?? []).map(findRole)];
  const isCreditName = (name?: string) => /^(creditos y retornos|credits and returns)$/.test(
    (name ?? "").trim().toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "").replace(/\s+/g, " "));
  const creditRole = Boolean(current?.operational_roles.includes("credits_returns") || assignedRoles.some((role) => isCreditName(role?.name)));
  const salesRole = assignedRoles.some((role) => assignmentType(role?.name) === "sales");
  const driverRole = assignedRoles.some((role) => assignmentType(role?.name) === "driver");
  const salesManagement = assignedRoles.some((role) => assignmentType(role?.name) === "sales-management");
  const sellerWorkspace = !salesManagement && salesRole;
  const portfolioReader = salesRole || assignedRoles.some(role => isSubsellerRole(role?.name));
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
    .filter((location): location is string => Boolean(location?.trim()));
  const portfolioKey = JSON.stringify([id, current?.user_id, current?.sales_rep, current?.role_id,
    [...(current?.additional_role_ids ?? [])].sort(), [...employeeLocations].sort()]);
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
    <GlobalSearch key={portfolioKey + documentContext} company={company} context={documentContext}
      sellerOnly={portfolioReader} readOnly={routeOnly} allowNetSuite={!portfolioReader && (adminSearch || documentContext === "billing")} />,
    searchSlot,
  );
  const chatEntry = <><button type="button" className="eva-floating-chat" onClick={() => setChat(true)}><Icon name="message" />{t("Hablar con EVA", "Talk to EVA")}</button>
    {chat && <FollowupDialog chat company={id} token={session.access_token} user={session.user.id}
      canManage={access === "owner" || access === "admin"} onClose={() => setChat(false)} onChange={() => setSyncRevision((value) => value + 1)} />}</>;
  const isAdmin = access === "owner" || access === "admin";
  const master = syncSlot && current?.active && createPortal(<>
    <NotificationBell company={id} onRoutes={driverRole&&!isAdmin?()=>{setEmployeePanel("deliveries");setRouteInbox(true)}:undefined} onOpen={() => isAdmin ? setPanel("notifications") : setEmployeePanel("notifications")} />
  </>, syncSlot);
  if (access !== "owner" && access !== "admin") {
    if (access !== "employee" || !current?.active) return <p>Sin acceso activo.</p>;
    if (sellerWorkspace || salesManagement) {
      const personal = sellerWorkspace;
      const showCustomers = employeePanel === "customers";
      const showAgenda = personal && employeePanel === "agenda";
      const showNotices = employeePanel === "notifications";
      const showRoute = personal && employeePanel === "seller-route";
      const showDeliveries = personal && employeePanel === "seller-deliveries";
      const showFleet = billingRole && employeePanel === "drivers";
      const showBilling = billingRole && employeePanel === "billing";
      const showCredits = creditRole && employeePanel === "credits";
      const showCollections = collectionRole && employeePanel === "receivables";
      const showDriver = driverRole && employeePanel === "deliveries";
      const showDispatch = dispatchRole && employeePanel === "dispatch";
      const showCommercialVisits = salesManagement && employeePanel === "sales-visits";
      const sellerMenu = <RoleNavigation label={t("Panel del vendedor","Sales workspace")}>
        <button className="secondary" aria-current={!showCustomers && !showAgenda && !showNotices && !showRoute && !showDeliveries && !showFleet && !showBilling && !showCredits && !showCollections && !showDriver && !showDispatch && !showCommercialVisits ? "page" : undefined}
          onClick={() => setEmployeePanel("visits")}><Icon name="sales" />{personal ? t("Mis ventas", "My sales") : t("Ventas General", "Company sales")}</button>
        {salesManagement && <button className="secondary" aria-current={showCommercialVisits?"page":undefined}
          onClick={()=>setEmployeePanel("sales-visits")}><Route/>{t("Visitas","Visits")}</button>}
        {!routeOnly && <button className="secondary" aria-current={showCustomers ? "page" : undefined}
          onClick={() => setEmployeePanel("customers")}><Icon name="people" />{personal ? t("Mis clientes", "My customers") : t("Clientes","Customers")}</button>}
        {personal && <>
        <button className="secondary" aria-current={showAgenda ? "page" : undefined}
          onClick={() => setEmployeePanel("agenda")}><Icon name="calendar" />{t("Mis recordatorios", "My reminders")}</button>
        <button className="secondary" aria-current={showDeliveries ? "page" : undefined}
          onClick={() => setEmployeePanel("seller-deliveries")}><Icon name="truck" />{t("Entregas de mis clientes", "Customer deliveries")}</button>
        <button className="secondary" aria-current={showRoute ? "page" : undefined}
          onClick={() => setEmployeePanel("seller-route")}><Icon name="route" />{t("Mi rutero", "My route planner")}</button></>}
        {billingRole && <button className="secondary" aria-current={showBilling ? "page" : undefined}
          onClick={() => setEmployeePanel("billing")}><Icon name="invoice" />{t("Facturación", "Billing")}</button>}
        {billingRole && <button className="secondary" aria-current={showFleet ? "page" : undefined}
          onClick={() => setEmployeePanel("drivers")}><Icon name="truck" />{t("Conductores", "Drivers")}</button>}
        {creditRole && <button className="secondary" aria-current={showCredits ? "page" : undefined}
          onClick={() => setEmployeePanel("credits")}><Icon name="invoice" />{t("Créditos y Retornos", "Credits and returns")}</button>}
        {collectionRole && <button className="secondary" aria-current={showCollections ? "page" : undefined}
          onClick={() => setEmployeePanel("receivables")}><Icon name="invoice" />{t("Cobranzas", "Receivables")}</button>}
        {driverRole && <button className="secondary" aria-current={showDriver ? "page" : undefined}
          onClick={() => setEmployeePanel("deliveries")}><Icon name="truck" />{t("Mis entregas", "My deliveries")}</button>}
        {dispatchRole && <button className="secondary" aria-current={showDispatch ? "page" : undefined}
          onClick={() => setEmployeePanel("dispatch")}><Icon name="route" />{t("Despachos", "Dispatch")}</button>}
      </RoleNavigation>;
      return <>
        {search}
        {syncSlot && createPortal(<>{(personal||driverRole) && <NotificationBell company={id} onRoutes={driverRole&&!isAdmin?()=>{setEmployeePanel("deliveries");setRouteInbox(true)}:undefined} onOpen={() => setEmployeePanel("notifications")} />}</>, syncSlot)}
        {navigation && createPortal(sellerMenu, navigation)}
        <div className={personal ? "eva-field-workspace" : undefined}>
          <div className="eva-field-content">
            {
              showFleet ? <LogisticsCenter companyId={id} locations={employeeLocations} management={false} billing /> :
              showBilling ? <Billing company={company} user={session.user.id} token={session.access_token} territory={current.customer_location} active /> :
              showCredits ? <CreditWorkspace companyId={id} token={session.access_token} userLocation={current.customer_location} /> :
              showCollections ? <ReceivablesDashboard key={id} companyId={id} revision={syncRevision} scoped assignedLocations={employeeLocations} operator={receivablesOperator} /> :
              showDriver ? <DriverWorkspace inbox={routeInbox} closeInbox={()=>setRouteInbox(false)} companyId={id} account={company.netsuite_account} /> :
              showDispatch ? <LogisticsCenter companyId={id} locations={employeeLocations} management={false} /> :
              showNotices ? <Notifications key={portfolioKey} company={id} sellerAccount={personal ? company.netsuite_account : undefined} /> :
              personal && (!current.sales_rep?.trim() || !employeeLocations.length)
                ? <section className="card" role="status"><h2>{t("Cartera comercial sin acceso", "Sales portfolio unavailable")}</h2>
                    <p>{!current.sales_rep?.trim()
                      ? t("Pide a Administración que vincule tu cuenta con un vendedor.", "Ask Administration to link your account to a sales rep.")
                      : t("Pide a Administración que te asigne una locación de tu cartera.", "Ask Administration to assign a location from your portfolio.")}</p></section>
                : showRoute ?
              <SalesVisitBoard companyId={id} account={company.netsuite_account} personal canEdit showSummary /> : showDeliveries ?
              <SellerDeliveries key={portfolioKey} companyId={id} account={company.netsuite_account} /> : (showCustomers || showAgenda) ?
              <CustomerCatalog key={portfolioKey} company={company} token={session.access_token} user={session.user.id}
                mode={personal ? "sales" : "employee"} view={showAgenda ? "agenda" : "clients"} catalogRevision={syncRevision} assignedLocations={employeeLocations}
                sellerFilterScope={portfolioKey} /> :
              showCommercialVisits ? <SalesVisitBoard key={portfolioKey} companyId={id} account={company.netsuite_account}
                canEdit={false} showSummary allowedLocations={employeeLocations} /> :
              <SalesDashboard key={portfolioKey} companyId={id} cad={company.netsuite_account === "5616726"}
                viewer={session.user.id} account={company.netsuite_account} personal={personal} scopedGeneral={salesManagement} assignedLocations={employeeLocations} canEditVisits={personal} revision={syncRevision} />}
          </div>
        </div>
      </>;
    }
    const initialPanel = creditRole ? "credits" : collectionRole ? "receivables" : billingRole ? "billing" : dispatchRole ? "dispatch" : salesRole ? "visits" : driverRole ? "deliveries" : "customers";
    const requestedPanel = employeePanel ?? initialPanel;
    const activePanel = requestedPanel === "credits" && creditRole ? "credits"
      : requestedPanel === "drivers" && billingRole ? "drivers"
      : requestedPanel === "billing" && billingRole ? "billing"
      : requestedPanel === "receivables" && collectionRole ? "receivables"
      : requestedPanel === "deliveries" && driverRole ? "deliveries"
      : requestedPanel === "dispatch" && dispatchRole ? "dispatch"
      : requestedPanel === "visits" && salesRole ? "visits"
      : requestedPanel === "notifications" ? "notifications"
      : requestedPanel === "customers" ? "customers" : routeOnly ? "deliveries" : requestedPanel === "agenda" ? "agenda" : "customers";
    return <>
      {master}
      {search}
      {!routeOnly && chatEntry}
      {navigation && createPortal(<RoleNavigation label={t("Panel del empleado","Employee workspace")}>
        {billingRole && <button className="secondary" aria-current={activePanel === "billing" ? "page" : undefined}
          onClick={() => setEmployeePanel("billing")}><Icon name="invoice" />{t("Facturación", "Billing")}</button>}
        {billingRole && <button className="secondary" aria-current={activePanel === "drivers" ? "page" : undefined}
          onClick={() => setEmployeePanel("drivers")}><Icon name="truck" />{t("Conductores", "Drivers")}</button>}
        {creditRole && <button className="secondary" aria-current={activePanel === "credits" ? "page" : undefined}
          onClick={() => setEmployeePanel("credits")}><Icon name="invoice" />{t("Créditos y Retornos", "Credits and returns")}</button>}
        {collectionRole && <button className="secondary" aria-current={activePanel === "receivables" ? "page" : undefined}
          onClick={() => setEmployeePanel("receivables")}><Icon name="invoice" />{t("Cobranzas", "Receivables")}</button>}
        {driverRole && <button className="secondary" aria-current={activePanel === "deliveries" ? "page" : undefined}
          onClick={() => setEmployeePanel("deliveries")}><Icon name="truck" />{t("Mis entregas", "My deliveries")}</button>}
        {dispatchRole && <button className="secondary" aria-current={activePanel === "dispatch" ? "page" : undefined}
          onClick={() => setEmployeePanel("dispatch")}><Icon name="route" />{t("Despachos", "Dispatch")}</button>}
        {salesRole && <button className="secondary" aria-current={activePanel === "visits" ? "page" : undefined}
          onClick={() => setEmployeePanel("visits")}><Icon name="sales" />{t("Ventas", "Sales")}</button>}
        {!routeOnly && <button className="secondary" aria-current={activePanel === "customers" ? "page" : undefined}
          onClick={() => setEmployeePanel("customers")}><Icon name="people" />{t("Clientes", "Customers")}</button>}
        {!routeOnly && <><button className="secondary" aria-current={activePanel === "agenda" ? "page" : undefined}
          onClick={() => setEmployeePanel("agenda")}><Icon name="calendar" />{t("Agenda", "Calendar")}</button></>}
        <button className="secondary" aria-current={activePanel === "notifications" ? "page" : undefined}
          onClick={() => setEmployeePanel("notifications")}><Icon name="bell" />{t("Avisos", "Notifications")}</button>
      </RoleNavigation>, navigation)}
      {billingRole && <div hidden={activePanel !== "billing"}>
        <Billing company={company} user={session.user.id} token={session.access_token} territory={current?.customer_location} active={activePanel === "billing"} />
      </div>}
      {creditRole && <div hidden={activePanel !== "credits"}><CreditWorkspace key={id} companyId={id} token={session.access_token}
        userLocation={current?.customer_location} /></div>}
      {collectionRole && activePanel === "receivables" && <ReceivablesDashboard key={id} revision={syncRevision} companyId={id} scoped assignedLocations={employeeLocations} operator={receivablesOperator} />}
      {activePanel === "deliveries" && <DriverWorkspace inbox={routeInbox} closeInbox={()=>setRouteInbox(false)} key={id} companyId={id} account={company.netsuite_account} />}
      {activePanel === "drivers" && <LogisticsCenter companyId={id} locations={employeeLocations} management={false} billing />}
      {activePanel === "dispatch" && <LogisticsCenter key={id} companyId={id} locations={employeeLocations} management={false} />}
      {activePanel === "visits" && <SalesDashboard companyId={id} cad={company.netsuite_account === "5616726"} revision={syncRevision} />}
      {activePanel === "notifications" && <Notifications company={id} />}
      {(activePanel === "customers" || activePanel === "agenda") && <CustomerCatalog key={portfolioKey} catalogRevision={syncRevision} view={activePanel === "agenda" ? "agenda" : "clients"} company={company} token={session.access_token} user={session.user.id}
      mode="employee" readOnly={routeOnly}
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
    {navigation && createPortal(<RoleNavigation label={t("Control de empresa","Business workspace")}>
      <button className="secondary" aria-current={panel === "dashboard" ? "page" : undefined} onClick={() => setPanel("dashboard")}><Icon name="grid" />{t("Inicio", "Home")}</button>
      <button className="secondary" data-nav-group="commercial" aria-current={panel === "customers" ? "page" : undefined} onClick={() => setPanel("customers")}><Icon name="people" />{t("Clientes", "Customers")}</button>
      {company.netsuite_account === "5616726" && <button className="secondary" data-nav-group="commercial" aria-current={panel === "receivables" ? "page" : undefined}
        onClick={() => setPanel("receivables")}><Icon name="invoice" />{t("Cobranzas", "Receivables")}</button>}
      <button className="secondary" data-nav-group="commercial" aria-current={panel === "sales" ? "page" : undefined}
        onClick={() => setPanel("sales")}><Icon name="sales" />{t("Ventas General", "Company sales")}</button>
      <button className="secondary" data-nav-group="commercial" aria-current={panel==="sales-visits"?"page":undefined}
        onClick={()=>setPanel("sales-visits")}><Route/>{t("Visitas","Visits")}</button>
      <button className="secondary" data-nav-group="operations" aria-current={panel === "drivers" ? "page" : undefined} onClick={() => setPanel("drivers")}><Icon name="truck" />{t("Conductores", "Drivers")}</button>
      <button className="secondary" data-nav-group="commercial" aria-current={panel === "sellers" ? "page" : undefined} onClick={() => setPanel("sellers")}><Icon name="people" />{t("Vendedores", "Sales reps")}</button>
      <button className="secondary" data-nav-group="operations" aria-current={panel === "billing" ? "page" : undefined} onClick={() => setPanel("billing")}><Icon name="invoice" />{t("Facturación", "Billing")}</button>
      {company.netsuite_account === "5616726" && <button className="secondary" data-nav-group="operations" aria-current={panel === "credits" ? "page" : undefined} onClick={() => setPanel("credits")}><Icon name="invoice" />{t("Créditos y Retornos", "Credits and returns")}</button>}
      <button className="secondary" aria-current={panel === "notifications" ? "page" : undefined} onClick={() => setPanel("notifications")}><Icon name="bell" />{t("Avisos", "Notifications")}</button>
      {isAdmin && <button className="secondary" data-nav-group="administration" aria-current={panel === "presence" ? "page" : undefined}
        onClick={() => setPanel("presence")}><Activity/>{t("Usuarios en línea","Online users")}</button>}
      <button className="secondary" data-nav-group="administration" aria-current={panel === "team" ? "page" : undefined} onClick={() => setPanel("team")}><Icon name="people" />{t("Equipo", "Team")}</button>
      <button className="secondary" data-nav-group="operations" aria-current={panel === "route-catalog" ? "page" : undefined} onClick={() => setPanel("route-catalog")}><Icon name="route" />{t("Catálogo de rutas", "Routes")}</button>
      <button className="secondary" data-nav-group="administration" aria-current={panel === "config" ? "page" : undefined}
        onClick={() => setPanel("config")}><Icon name="settings" />{t("Config", "Settings")}</button>
    </RoleNavigation>, navigation)}
    {panel === "receivables" && company.netsuite_account === "5616726" && <ReceivablesDashboard key={id} revision={syncRevision} companyId={id} operator={receivablesOperator} />}
    {needsTeam && !data && (adminError ? <div role="alert">{adminError} <button type="button" onClick={() => {
      setAdminError(""); void loadTeam().catch((reason) => setAdminError(message(reason)));
    }}>Reintentar</button></div> : <OpsLoader variant="table">Cargando datos de esta sección…</OpsLoader>)}
    {panel === "drivers" && data && <LogisticsCenter key={id} companyId={id} locations={locations.map(({ location }) => location)}
      onManageEmployees={() => setPanel("team")} />}
    {panel === "sellers" && <SalesVisitBoard companyId={id} canEdit showSummary
      onManageEmployee={(employee) => { setPanel("team"); setEditingMember(employee); }}
      performance={<SalesDashboard companyId={id} cad={company.netsuite_account === "5616726"} revision={syncRevision} />} />}
    {panel === "billing" && <Billing company={company} user={session.user.id} token={session.access_token} active />}
    {panel === "credits" && <CreditWorkspace key={id} companyId={id} token={session.access_token}
        userLocation={current?.customer_location} />}
    {panel === "notifications" && <Notifications company={id} />}
    {panel === "sales" && <SalesDashboard key={id} revision={syncRevision} management viewer={session.user.id} companyId={id} cad={company.netsuite_account === "5616726"} />}
    {panel === "sales-visits" && <SalesVisitBoard companyId={id} canEdit />}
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
        {isAdmin&&<button type="button" className="secondary" onClick={()=>setPanel("team")}>{t("Equipo","Team")}</button>}
        {isAdmin&&<Button asChild variant="outline" className="eva-import-link"><a href="/business/ev-import"><Database aria-hidden="true" size={16}/>{t("Abrir consola EVA Imports","Open EVA Imports")}</a></Button>}
        {settingsSections.map(([value, label]) => <InternalTab key={value} active={settingsPane === value}
          onClick={() => setSettingsPane(value)}>{label}</InternalTab>)}
      </div>
      {settingsPane === "general" && (isAdmin ? <CompanyDocumentSettings key={id} companyId={id}/> : <Section title={t("Empresa", "Company")}><p>{company.name}</p></Section>)}
      {settingsPane === "netsuite" && (hasNetSuiteSettings ? <div>
        <SyncPublicationIndicator companyId={id} />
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
      {settingsPane === "system" && <Section title={t("Sistema", "System")}><p>EVA 2.0.4</p></Section>}
    </>}
    {panel === "route-catalog" && <RouteCatalogAdmin key={company.id} companyId={company.id} />}
    {isAdmin && panel === "presence" && <OnlineUsers key={id} companyId={id}/> }
    {panel === "team" && data && <>
    <header className="eva-page-heading"><h1>{t("Equipo", "Team")}</h1></header>
    {error && <p className="eva-feedback" role="alert">{error}</p>}
    {status && <p className="eva-feedback" role="status">{status}</p>}
    <div className="eva-workbench-pair eva-workbench-directory">
    <Section title="Empleados" className={teamStyles.directory}>
      {isAdmin&&<DemoGuests company={id} key={id}/>}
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
    <Section title={t("Invitaciones pendientes", "Pending invitations")}>
      <button type="button" aria-haspopup="dialog" disabled={busy} onClick={() => setInviting(true)}>
        <Icon name="plus" />{t("Invitar empleado", "Invite employee")}
      </button>
      {inviting && <InvitationEditor companyId={id} token={session.access_token} roles={assignable}
        locations={locations} salesReps={salesReps} invitations={invitations} members={members}
        assignmentValues={assignmentValues} onClose={() => setInviting(false)} onSaved={(sent) => {
          setInviting(false);
          showOperationNotice(sent ? t("Invitación registrada y correo enviado.", "Invitation saved and email sent.")
            : t("Invitación registrada. El correo se puede reenviar desde la lista.", "Invitation saved. You can resend the email from the list."));
          void load().catch(() => setError(t("La invitación se guardó. No se pudo actualizar la lista.", "The invitation was saved. The list could not be refreshed.")));
        }} />}
      {invitations.length ? <div className="table-scroll"><table><thead><tr>
        <th>{t("Correo", "Email")}</th><th>{t("Roles", "Roles")}</th><th>{t("Locaciones", "Locations")}</th>
        <th>{t("Estado", "Status")}</th><th>{t("Acciones", "Actions")}</th>
      </tr></thead><tbody>
      {invitations.map((item) => <tr key={item.email}>
        <th scope="row">{item.email}</th>
        <td>{[...new Set([displayRoleName(findRole(item.role_id)?.name), ...item.operational_roles.map((key) => operationalLabels[key]),
          ...item.additional_role_ids.map((roleId) => displayRoleName(findRole(roleId)?.name))].filter(Boolean))].join(", ")}</td>
        <td>{[...new Set([item.customer_location, ...item.additional_locations].filter(Boolean))].join(", ") || "—"}</td>
        <td>{new Date(item.expires_at) > new Date() ? t("Pendiente", "Pending") : t("Vencida", "Expired")}</td>
        <td>{assignable.some((role) => role.id === item.role_id) && <div className="eva-button-group">
          <button className="secondary" disabled={busy} onClick={() => void change("invite_employee_with_assignment", {
            employee_email: item.email, target_role: item.role_id, extra_roles: item.operational_roles, additional_role_ids: item.additional_role_ids,
            additional_locations: item.additional_locations, target_location: item.customer_location || "", target_sales_rep: item.sales_rep || "",
            ...(item.driver_label ? { target_driver_label: item.driver_label } : {}),
          }, "")}>{t("Reenviar correo", "Resend email")}</button>
          <button className="link" disabled={busy}
            onClick={() => void change("cancel_employee_invitation", { employee_email: item.email }, t("Invitación cancelada.", "Invitation canceled."))}>
            {t("Cancelar", "Cancel")}
          </button>
        </div>}</td>
      </tr>)}
      </tbody></table></div> : <p className="muted">{t("No hay invitaciones pendientes.", "No pending invitations.")}</p>}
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

function displayRoleName(name?: string) {
  const label = name?.trim() || "";
  // Older catalog records can contain UTF-8 for ó interpreted as Latin-1.
  if (/^facturaci(?:ó|ó|o)n$/i.test(label)) return "Facturación";
  if (/^secretar(?:Ã[­í]?|í|i)a$/i.test(label)) return "Secretaría";
  if (/^cuentas por cobrar$/i.test(label)) return "Cuentas por Cobrar";
  return label;
}

function isSubsellerRole(role?: string) {
  const normalized = (role ?? "").toLowerCase().replace(/[\s_-]+/g, "");
  return ["subvendedor", "subvendedores", "subvendedora", "subvendedoras", "subseller", "subsalesrep", "vendedora", "vendedoras"].includes(normalized);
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
  const t = usePortalText();
  const { directory, error: directoryError } = useDriverLinkDirectory(companyId, true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const current = directory?.accounts.find((account) => account.id === member.user_id);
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
      const values = assignmentValues(fields);
      const { error } = await supabase!.rpc("eva_update_employee_logistics", {
        target_company: companyId, ...values, employee: member.user_id,
        employee_active: fields.get("active") === "yes", driver_resource: driver?.id ?? null,
        reassign: movesAccount || movesDriver,
      });
      if (error) { setError(error.message); return; }
      const saved = await supabase!.from("company_members").select("role_id,additional_role_ids,customer_location,additional_locations,active")
        .eq("company_id",companyId).eq("user_id",member.user_id).single();
      const sameList = (actual: string[], expected: unknown) =>
        Array.isArray(expected) && actual.length === expected.length && expected.every(value=>actual.includes(value));
      if (saved.error || saved.data.role_id !== values.target_role ||
          saved.data.active !== (fields.get("active")==="yes") ||
          !sameList(saved.data.additional_role_ids??[],values.additional_role_ids) ||
          !sameList(saved.data.additional_locations??[],values.additional_locations) ||
          (values.target_location && saved.data.customer_location !== values.target_location)) {
        setError(t("La operación se guardó, pero EVA no pudo confirmar que el perfil coincida con los cambios. Recarga Equipo y revisa los permisos.",
          "The operation was saved, but EVA could not confirm that the profile matches the submitted changes. Reload Team and review access."));
        return;
      }
      onSaved();
    } catch (failure) { setError(message(failure)); }
    finally { setSaving(false); }
  }
  return <SharedModal title={t("Editar empleado", "Edit employee")} className="eva-employee-editor sm:max-w-2xl" busy={saving} guard onClose={onClose}>
    <form onSubmit={(event) => void save(event)}>
      <div className="eva-employee-fields">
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
      </div>
      <footer><DialogClose asChild><Button type="button" variant="outline" disabled={saving}>{t("Cancelar", "Cancel")}</Button></DialogClose>
        <Button type="submit" disabled={saving || !directory}>{saving ? t("Guardando…", "Saving…") : t("Guardar", "Save")}</Button>
      </footer>
    </form>
  </SharedModal>;
}

function InvitationEditor({ companyId, token, roles, locations, salesReps, invitations, members, assignmentValues, onClose, onSaved }: {
  companyId: string; token: string; roles: Role[]; locations: CustomerLocation[]; salesReps: SalesRep[];
  invitations: Invitation[]; members: Member[]; assignmentValues: (input: FormData) => Record<string, unknown>;
  onClose: () => void; onSaved: (sent: boolean) => void;
}) {
  const t = usePortalText();
  const inFlight = useRef(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const { directory } = useDriverLinkDirectory(companyId, true);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;
    const fields = new FormData(event.currentTarget);
    const email = String(fields.get("email") ?? "").trim().toLowerCase();
    if (invitations.some((item) => item.email.trim().toLowerCase() === email) || members.some((item) => item.email.trim().toLowerCase() === email)) {
      setError(t("El correo ya pertenece a un empleado o a una invitación. Revisa la lista antes de continuar.",
        "This email already belongs to an employee or invitation. Check the list before continuing."));
      return;
    }
    inFlight.current = true;
    setSaving(true);
    setError("");
    try {
      const driver = fields.get("target_driver_label");
      const values = assignmentValues(fields);
      const driverLocation = String(fields.get("driver_location") ?? "");
      const response = await action<{ email_submitted?: boolean } | null>(token, "invite_employee_with_assignment", {
        ...values, target_company: companyId, employee_email: email,
        ...(driverLocation ? { additional_locations: [...new Set([...fields.getAll("additional_locations").map(String), driverLocation])] } : {}),
        ...(driver ? { target_driver_label: driver } : {}),
      });
      onSaved(Boolean(response?.email_submitted));
    } catch (failure) { setError(message(failure)); }
    finally { inFlight.current = false; setSaving(false); }
  }

  const title = t("Invitar empleado", "Invite employee");
  return <SharedModal title={title} className="eva-employee-editor ops-invite sm:max-w-2xl" busy={saving} guard onClose={onClose}>
    <form onSubmit={(event) => void save(event)}>
      <div className="eva-employee-fields">
        <label>{t("Correo electrónico", "Email address")}<Input name="email" type="email" maxLength={254} required /></label>
        <AssignmentFields roles={roles} locations={locations} salesReps={salesReps} driverChoices={directory?.drivers} />
        {error && <p role="alert">{error}</p>}
      </div>
      <footer>
        <DialogClose asChild><Button type="button" variant="outline" disabled={saving}>{t("Cancelar", "Cancel")}</Button></DialogClose>
        <Button type="submit" disabled={saving}>{saving ? <span className="ops-spin" role="status" aria-label={t("Enviando…","Sending…")}/> : t("Enviar invitación", "Send invitation")}</Button>
      </footer>
    </form>
  </SharedModal>;
}

function AssignmentFields({ roles, locations, salesReps, member, driverChoices, currentDriver }: {
  roles: Role[]; locations: CustomerLocation[]; salesReps: SalesRep[]; member?: Member;
  driverChoices?: DriverResource[]; currentDriver?: string | null;
}) {
  const t = usePortalText();
  const [roleId, setRoleId] = useState(member?.role_id || "");
  const kind = assignmentType(roles.find((role) => role.id === roleId)?.name);
  const [extra, setExtra] = useState<OperationalRole[]>(member?.operational_roles ?? []);
  const [primaryLocation, setPrimaryLocation] = useState(member?.customer_location ?? "");
  const [selectedLocations, setSelectedLocations] = useState(member?.additional_locations ?? []);
  const [additional, setAdditional] = useState(member?.additional_role_ids ?? []);
  const [selectedDriver, setSelectedDriver] = useState<string>();
  const mainName = displayRoleName(roles.find((role) => role.id === roleId)?.name);
  const hasDriver = hasKind("driver");
  const hasSeller = hasKind("sales") || [roleId, ...additional].some(id => isSubsellerRole(roles.find(role => role.id === id)?.name));
  const mainLocation = kind === "location" || kind === "driver" || hasSeller || Boolean(member && (hasDriver || hasKind("sales-management")));
  const invitedDriverLocation = !member && kind === "driver";
  const driver = driverChoices?.find((item) => item.id === (selectedDriver ?? currentDriver));
  const locationKey = (value: string) => value.trim().toLocaleLowerCase();
  const hasDriverLocation = !driver?.location || [primaryLocation, ...selectedLocations].some((loc) =>
    locationKey(loc) === locationKey(driver.location ?? ""));
  const roleChoices = [
    ...roles.filter((role) => role.id !== roleId && role.access_level === "employee" &&
      !Object.values(operationalLabels).includes(displayRoleName(role.name))).map((role) => ({
        name: "additional_role_ids", value: role.id, label: displayRoleName(role.name),
        selected: additional.includes(role.id), onChange: (enabled: boolean) => setAdditional((previous) => toggle(previous, role.id, enabled)),
      })),
    ...(Object.keys(operationalLabels) as OperationalRole[]).filter((role) => operationalLabels[role] !== mainName)
      .map((role) => ({
        name: "operational_roles", value: role, label: operationalLabels[role], selected: extra.includes(role),
        onChange: (enabled: boolean) => setExtra((previous) => toggle(previous, role, enabled)),
      })),
  ];

  function hasKind(assignment: string) {
    return [roleId, ...additional].some((id) => assignmentType(roles.find((role) => role.id === id)?.name) === assignment);
  }
  function toggle<T extends string,>(values: T[], value: T, enabled: boolean) {
    return enabled ? [...new Set([...values,value])] : values.filter((item) => item !== value);
  }
  function selectPrimary(next: string) {
    setPrimaryLocation(next);
    setSelectedLocations((previous) => previous.filter((loc) => locationKey(loc) !== locationKey(next)));
  }

  return <>
    <label>{t("Rol principal", "Primary role")}
      <select name="role" value={roleId} required onChange={(event) => {
        const next = event.target.value;
        const nextName = displayRoleName(roles.find((role) => role.id === next)?.name);
        setRoleId(next);
        setAdditional((previous) => previous.filter((role) => role !== next));
        setExtra((previous) => previous.filter((role) => operationalLabels[role] !== nextName));
      }}>
        <option value="" disabled>{t("Selecciona un rol", "Select a role")}</option>
        {roles.map((role) => <option key={role.id} value={role.id}>{displayRoleName(role.name)}</option>)}
      </select>
    </label>
    {roleId && <>
      <MultiSelectOptions title={t("Roles adicionales", "Additional roles")} choices={roleChoices}
        primary={t("Rol principal", "Primary role") + " · " + mainName} />
      {mainLocation && <label>{invitedDriverLocation ? t("Locación del conductor", "Driver location") : t("Locación principal", "Primary location")}
        <select name={invitedDriverLocation ? "driver_location" : "location"} value={primaryLocation}
          required={(!member && (kind === "location" || kind === "driver")) || (hasSeller && !selectedLocations.length)}
          onChange={(event) => selectPrimary(event.target.value)}>
          <option value="">{t("Sin locación asignada", "No assigned location")}</option>
          {[...new Set([primaryLocation, ...locations.map(({ location }) => location)])].filter(Boolean)
            .map((loc) => <option key={loc}>{loc}</option>)}
        </select>
      </label>}
      <MultiSelectOptions title={t("Locaciones adicionales", "Additional locations")}
        primary={mainLocation && primaryLocation ? (invitedDriverLocation ? t("Locación del conductor", "Driver location")
          : t("Locación principal", "Primary location")) + " · " + primaryLocation : undefined}
        choices={[...new Set([...locations.map(({ location }) => location), ...selectedLocations])].sort()
          .filter((loc) => !mainLocation || locationKey(loc) !== locationKey(primaryLocation))
          .map((loc) => ({
            name: "additional_locations", value: loc, label: loc, selected: selectedLocations.includes(loc),
            onChange: (enabled: boolean) => setSelectedLocations((previous) => toggle(previous, loc, enabled)),
          }))} />
    </>}
    {(hasDriver || hasSeller) && <fieldset><legend>{t("Vinculaciones operativas", "Operational links")}</legend>
      {hasSeller && <label>{t("Vendedor", "Sales rep")}<select name="sales_rep" defaultValue={member?.sales_rep ?? ""} required>
        <option value="">{t("Seleccionar", "Select")}</option>
        {[...new Set([member?.sales_rep, ...salesReps.map(({ sales_rep }) => sales_rep)])].filter(Boolean)
          .map((rep) => <option key={rep}>{rep}</option>)}
      </select></label>}
      {hasDriver && member && <label>{t("Conductor del catálogo", "Catalog driver")}
        <select name="driver_resource" value={selectedDriver ?? currentDriver ?? ""}
          disabled={!driverChoices} onChange={(event) => setSelectedDriver(event.target.value)}>
          <option value="">{t("Sin vinculación", "No link")}</option>
          {driverChoices?.filter((item) => item.active || item.id === currentDriver).map((item) => <option key={item.id} value={item.id}
            disabled={item.ambiguous}>{item.name} · {item.location || t("Sin locación", "No location")}
              {item.employee && item.employee !== member.user_id ? t(" · Vinculado a otra cuenta", " · Linked to another account") : ""}</option>)}
        </select></label>}
      {hasDriver && !member && <label>{t("Conductor del catálogo", "Catalog driver")}
        <select name="target_driver_label" key={JSON.stringify([primaryLocation, selectedLocations])}>
          <option value="">{t("Sin vinculación", "No link")}</option>
          {driverChoices?.filter((item) => item.active && !item.ambiguous && !item.employee && item.location &&
            [mainLocation ? primaryLocation : "", ...selectedLocations].some((loc) => locationKey(item.location ?? "") === locationKey(loc))).map((item) =>
            <option key={item.id} value={item.label}>{item.name}</option>)}
        </select></label>}
      {hasDriver && driver?.location && !hasDriverLocation && <p role="status">
        {t("Esta vinculación requiere", "This link requires")} {driver.location}.
        {" "}<button type="button" className="secondary" onClick={() => selectPrimary(driver.location!)}>
          {t("Usar como locación principal", "Use as primary location")}</button>
      </p>}
    </fieldset>}
  </>;
}
