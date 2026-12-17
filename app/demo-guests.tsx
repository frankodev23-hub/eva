"use client";
import {useState,type FormEvent} from "react";
import {supabase} from "./client";
import {Button} from "./ui/shadcn/button";

function validatePassword(input:HTMLInputElement){
 const value=input.value;
 input.setCustomValidity(Array.from(value).length<8?"La contraseña debe tener al menos 8 caracteres.":
  new TextEncoder().encode(value).length>72?"La contraseña no puede superar los 72 bytes.":"");
}

const roles=["Vendedor","Subvendedor","Administrador","Facturación","Cuentas por cobrar","Ventas General","Conductor","Despachos","Secretaría","Créditos y Retornos","Operaciones","Empleado"];
type Guest={id:string;email:string;role:string;active:boolean;created:string;last:string|null;expires:string|null;revoked:string|null};
const date=(value:string|null)=>value?new Date(value).toLocaleString("es"):"—";

export function DemoGuests({company}:{company:string}){
 const [rows,setRows]=useState<Guest[]>(),[editing,edit]=useState<Guest>(),[reset,setReset]=useState(false);
 const [busy,setBusy]=useState(false),[status,notice]=useState("");
 async function run(op:string,guest?:Guest,fields?:FormData){
  if(busy||!supabase)return;
  if(op==="revoke"&&!confirm("¿Revocar definitivamente el acceso de "+guest?.email+"?"))return;
  setBusy(true);notice("");
  try{
   const until=fields?.get("expiry");
   const {data,error}=await supabase.rpc("eva_demo_manage",{c:company,op,guest:guest?.id??null,
    mail:fields?.get("mail")??null,simulated:fields?.get("role")??null,secret:fields?.get("secret")??null,
    expiry:until?new Date(String(until)+"T23:59:59Z").toISOString():null});
   if(error)throw error;
   setRows(data);edit(undefined);setReset(false);
   if(op!=="list")notice("Acceso Demo actualizado.");
  }catch{notice("No se pudo completar la solicitud. Verifica el permiso, el correo y la contraseña (8 caracteres como mínimo, 72 bytes como máximo).")}
  finally{setBusy(false)}
 }
 function save(e:FormEvent<HTMLFormElement>){
  e.preventDefault();const form=e.currentTarget,values=new FormData(form);
  if(form.elements.namedItem("secret"))(form.elements.namedItem("secret") as HTMLInputElement).value="";
  void run(reset?"password":editing?"edit":"create",editing,values);
 }
 return <details className="eva-guests" onToggle={e=>{if(e.currentTarget.open&&!rows)void run("list")}}>
  <summary>Usuarios invitados</summary>
  <p>Acceso separado en <a href="/demo" target="_blank" rel="noreferrer">EVA Demo</a>. No se envían invitaciones por correo.</p>
  <p role="status">{status}</p>
  {rows&&<>
   <form key={(editing?.id??"new")+reset} onSubmit={save}>
    <h3>{reset?"Restablecer contraseña · "+editing?.email:editing?"Editar invitado":"Crear invitado"}</h3>
    {!reset&&<><label>Correo<input type="email" autoComplete="off" name="mail" defaultValue={editing?.email} required/></label>
    <label>Rol simulado<select name="role" defaultValue={editing?.role}>{roles.map(r=><option key={r}>{r}</option>)}</select></label>
    <label>Expira al final del día (UTC, opcional)<input type="date" name="expiry" defaultValue={editing?.expires?.slice(0,10)}/></label></>}
    {(!editing||reset)&&<label>Contraseña nueva (mínimo 8 caracteres)<input type="password" name="secret" autoComplete="new-password" required minLength={8} maxLength={72}
      onInput={e=>validatePassword(e.currentTarget)} onInvalid={e=>validatePassword(e.currentTarget)}/></label>}
    <Button disabled={busy} type="submit">{editing?"Guardar":"Crear invitado"}</Button>
    {editing&&<Button type="button" variant="outline" onClick={()=>{edit(undefined);setReset(false)}}>Cancelar</Button>}
   </form>
   {rows.map(g=><article key={g.id}>
    <strong>{g.email} · {g.role}</strong>
    <p>{g.revoked?"Revocado":!g.active?"Desactivado":g.expires&&Date.parse(g.expires)<=Date.now()?"Expirado":"Activo"} · Creación {date(g.created)} · Último acceso {date(g.last)} · Expira {date(g.expires)}</p>
    {!g.revoked&&<div className="flex flex-wrap gap-2">
     <Button type="button" variant="outline" disabled={busy} onClick={()=>{edit(g);setReset(false)}}>Editar</Button>
     <Button type="button" variant="outline" disabled={busy} onClick={()=>{edit(g);setReset(true)}}>Restablecer contraseña</Button>
     <Button type="button" variant="outline" disabled={busy} onClick={()=>void run(g.active?"disable":"enable",g)}>{g.active?"Desactivar":"Activar"}</Button>
     <Button type="button" variant="outline" disabled={busy} onClick={()=>void run("revoke",g)}>Revocar acceso</Button>
    </div>}
   </article>)}
  </>}
 </details>
}
