"use client";

import {createClient} from "@supabase/supabase-js";
import {useEffect, useRef, useState, type FormEvent} from "react";
import {supabase} from "../client";
import {demoMode} from "../demo-read";

export default function Password() {
  const started = useRef(false);
  const client = useRef<typeof supabase>(null);
  const [state,setState] = useState<"checking"|"invalid"|"ready"|"saving"|"done">("checking");
  const [error,setError] = useState("");
  useEffect(()=>{
    if (started.current) return;
    started.current = true;
    const params = new URLSearchParams(location.hash.slice(1));
    const profile = location.search === "?profile=1" && !location.hash;
    history.replaceState(null,"","/password");
    async function validate() {
      if (!supabase || demoMode) return false;
      if (profile) {
        client.current = supabase;
      } else {
        const access_token = params.get("access_token");
        const refresh_token = params.get("refresh_token");
        if (!access_token || !refresh_token || params.get("type") !== "recovery") return false;
        const isolated = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!,process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,{
          auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false,storageKey:"eva-password"}
        });
        if ((await isolated.auth.setSession({access_token,refresh_token})).error) return false;
        client.current = isolated;
      }
      return !!(await client.current.auth.getUser()).data.user;
    }
    void validate().then(ok=>setState(ok?"ready":"invalid")).catch(()=>setState("invalid"));
  },[]);
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (state!=="ready" || !client.current) return;
    const form = new FormData(event.currentTarget);
    const password = String(form.get("password"));
    if (password.length<8) return setError("Usa al menos ocho caracteres.");
    if (password!==form.get("confirmation")) return setError("Las contraseñas no coinciden.");
    setError("");
    setState("saving");
    try {
      const {error} = await client.current.auth.updateUser({password});
      if (error) {
        setError("Revisa la nueva contraseña o solicita otro enlace si tu sesión venció.");
        setState("ready");
        return;
      }
      setState("done");
      await client.current.auth.signOut({scope:"local"}).catch(()=>{});
    } catch { setError("No se pudo confirmar el cambio. Revisa la conexión."); setState("ready"); }
  }
  return <main className="login eva-signin">
    <h1>Cambiar contraseña</h1>
    {state==="checking" && <p>Validando sesión…</p>}
    {state==="invalid" && <p role="alert">Enlace inválido, vencido o ya utilizado. Solicita uno nuevo desde el inicio de sesión.</p>}
    {state==="done" && <p role="status">Contraseña actualizada. Inicia sesión con la nueva contraseña.</p>}
    {(state==="ready" || state==="saving") && <form className="stack" onSubmit={submit}>
      <label>Nueva contraseña<input name="password" type="password" autoComplete="new-password" minLength={8} required /></label>
      <label>Confirmar contraseña<input name="confirmation" type="password" autoComplete="new-password" minLength={8} required /></label>
      {error && <p role="alert">{error}</p>}
      <button disabled={state==="saving"}>Guardar contraseña</button>
    </form>}
    <a href="/business">Iniciar sesión</a>
  </main>;
}
