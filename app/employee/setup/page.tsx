"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { supabase } from "../../client";

type Invitation = { company_id: string; company_name: string };
type Callback = () => Promise<{ error: unknown }>;
const invalidLink = "El enlace ya no es válido. Pide a Administración que reenvíe tu invitación.";

function readCallback(): Callback | null {
  const auth = supabase?.auth;
  if (!auth) return null;
  const url = new URL(window.location.href);
  const fragment = new URLSearchParams(url.hash.slice(1));
  const get = (name: string) => fragment.get(name) ?? url.searchParams.get(name);
  const type = get("type");
  const token = get("token_hash");
  const access_token = get("access_token");
  const refresh_token = get("refresh_token");
  const code = get("code");
  const invalid = get("error") || get("error_code") || (type && !["invite", "email", "magiclink"].includes(type));
  if (url.hash || url.search) window.history.replaceState(window.history.state, "", url.pathname);
  if (invalid) return async () => ({ error: true });
  if (token && (type === "invite" || type === "email" || type === "magiclink")) {
    return () => auth.verifyOtp({ token_hash: token, type });
  }
  if (access_token && refresh_token && (type === "invite" || type === "magiclink" || type === "email")) {
    return () => auth.setSession({ access_token, refresh_token });
  }
  if (code) return () => auth.exchangeCodeForSession(code);
  return null;
}

export default function EmployeeSetup() {
  const startup = useRef<Promise<void> | undefined>(undefined);
  const callback = useRef<Callback | null>(null);
  const passwordSaved = useRef(false);
  const [email, setEmail] = useState("");
  const [invitation, setInvitation] = useState<Invitation>();
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState("");

  async function validate() {
    setReady(false);
    setError("");
    try {
      if (!supabase) throw new Error(invalidLink);
      if (callback.current) {
        const result = await callback.current();
        if (result.error) throw new Error(invalidLink);
        callback.current = null;
      }
      const user = await supabase.auth.getUser();
      const identity = user.data.user;
      if (user.error || !identity?.email || !identity.email_confirmed_at) throw new Error(invalidLink);
      const pending = await supabase.rpc("my_company_invitations");
      if (pending.error) throw new Error("No se pudo consultar la invitación. Comprueba la conexión y vuelve a intentar.");
      const invitations = pending.data as Invitation[] | null;
      if (invitations?.length !== 1) throw new Error(invalidLink);
      setEmail(identity.email);
      setInvitation(invitations[0]);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : invalidLink);
    } finally {
      setReady(true);
    }
  }

  useEffect(() => {
    if (!startup.current) {
      if (new URLSearchParams(location.hash.slice(1)).get("type")==="recovery") {
        location.replace("/password"+location.hash);
        return;
      }
      callback.current = readCallback();
      startup.current = validate();
    }
  }, []);

  useEffect(() => {
    if (!success) return;
    const redirect = window.setTimeout(() => window.location.replace("/business"), 2000);
    return () => window.clearTimeout(redirect);
  }, [success]);

  async function finish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase || busy || !invitation) return;
    const values = new FormData(event.currentTarget);
    const password = String(values.get("password") ?? "");
    if (!passwordSaved.current && (password.length < 12 || password.length > 72 || password !== values.get("confirmation"))) {
      setError("Usa entre 12 y 72 caracteres. Las dos contraseñas deben coincidir.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const user = await supabase.auth.getUser();
      if (user.error || user.data.user?.email !== email || !user.data.user.email_confirmed_at) throw new Error(invalidLink);
      if (!passwordSaved.current) {
        const pending = await supabase.rpc("my_company_invitations");
        if (pending.error) throw new Error("No se pudo verificar la invitación. Vuelve a intentar.");
        if (!(pending.data as Invitation[] | null)?.some(({company_id}) => company_id === invitation.company_id)) throw new Error(invalidLink);
        const updated = await supabase.auth.updateUser({ password });
        if (updated.error) throw new Error("No se pudo guardar la contraseña. Comprueba la conexión y los requisitos de seguridad.");
        passwordSaved.current = true;
      }
      const activated = await supabase.rpc("accept_company_invitation", { target_company: invitation.company_id });
      if (activated.error) throw new Error("No se pudo completar la activación. Si la invitación sigue vigente, vuelve a intentar.");
      setSuccess(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : invalidLink);
    } finally {
      setBusy(false);
    }
  }

  return <main className="executive-access"><section className="login eva-signin" aria-labelledby="activation-heading">
    <img src="/eva-mark.svg" width={44} height={44} alt="" />
    <h1 id="activation-heading">Activa tu cuenta en EVA</h1>
    {error && <p role="alert">{error}</p>}
    {success ? <>
      <p role="status">Tu cuenta está activa. Ya puedes acceder a los módulos que Administración te asignó.</p>
      <Link href="/business">Abrir mi panel</Link>
    </> : !ready ? <p role="status">Validando la invitación…</p> : invitation ? <>
      <p>{invitation.company_name} · {email}</p>
      <form className="stack" onSubmit={finish}>
        {!passwordSaved.current && <>
          <p id="password-rules">Usa entre 12 y 72 caracteres. Evita reutilizar una contraseña de otro servicio.</p>
          <label>Contraseña<input required name="password" type={show ? "text" : "password"} autoComplete="new-password" minLength={12} maxLength={72} aria-describedby="password-rules" /></label>
          <label>Confirmar contraseña<input required name="confirmation" type={show ? "text" : "password"} autoComplete="new-password" minLength={12} maxLength={72} /></label>
          <button type="button" className="secondary" aria-pressed={show} onClick={() => setShow(!show)}>{show ? "Ocultar contraseñas" : "Mostrar contraseñas"}</button>
        </>}
        <button disabled={busy}>{busy ? "Activando…" : "Activar mi cuenta"}</button>
      </form>
    </> : <>
      <button type="button" onClick={() => void validate()}>Volver a comprobar</button>
      <p><Link href="/business">Ir a Business Login</Link></p>
    </>}
  </section></main>;
}
