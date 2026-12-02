"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { message, supabase } from "../../client";

export default function EmployeeSetup() {
  const [email, setEmail] = useState("");
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!supabase) { setReady(true); return; }
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      setEmail(session?.user.email || "");
      setReady(true);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  async function finish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase || busy || !email) return;
    const values = new FormData(event.currentTarget);
    const password = String(values.get("password") || "");
    if (password !== values.get("confirmation")) {
      setError("Las contraseñas deben coincidir.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result = await supabase.auth.updateUser({ password });
      if (result.error) throw result.error;
      window.location.replace("/business");
    } catch (reason) {
      setError(message(reason));
    } finally {
      setBusy(false);
    }
  }

  return <main><div className="login">
    <h1>Completar registro</h1>
    {error && <p role="alert">{error}</p>}
    {!ready ? <p role="status">Validando enlace…</p> : email ? <>
      <p>{email}</p>
      <form className="stack" onSubmit={finish}>
        <label>Contraseña<input required name="password" type="password" autoComplete="new-password" minLength={8} /></label>
        <label>Confirmar contraseña<input required name="confirmation" type="password" autoComplete="new-password" minLength={8} /></label>
        <button disabled={busy}>{busy ? "Guardando…" : "Guardar contraseña y continuar"}</button>
      </form>
    </> : <p>El enlace no está disponible. Solicita que reenvíen la invitación o <Link href="/business">entra a Business Login</Link>.</p>}
  </div></main>;
}
