"use client";

import {useEffect,useState,type FormEvent,type CSSProperties} from "react";
import {paletteTokens,palettes} from "../account-preferences";
import styles from "./demo.module.css";

type Access={ticket:string;role:string};
const clients=[
 {name:"Tienda Horizonte · Demo",route:"D-01",terms:"COD",commercial:52,pay:82,sales:2040,due:140},
 {name:"Mercado Trébol · Demo",route:"D-02",terms:"Net 15",commercial:78,pay:91,sales:3100,due:0},
 {name:"Almacén Luz · Demo",route:"D-03",terms:"Net 7",commercial:61,pay:73,sales:1260,due:80}
];
const spaces:Record<string,string[]>={
 Administrador:["Inicio","Equipo","Clientes","Ventas","Cobranzas","Facturación","Despachos","Entregas","Créditos","Reportes"],
 Vendedor:["Clientes","Ventas","Rutas","Créditos","Reportes"],Subvendedor:["Clientes","Ventas","Rutas","Créditos","Reportes"],
 "Cuentas por cobrar":["Cobranzas","Clientes","Reportes"],"Ventas General":["Ventas","Clientes","Reportes"],
 "Facturación":["Facturación","Despachos","Clientes","Reportes"],Despachos:["Despachos","Rutas","Entregas"],
 Conductor:["Rutas","Entregas","Clientes"],"Créditos y Retornos":["Créditos","Clientes","Reportes"],
 Secretaría:["Clientes","Rutas","Reportes"],Operaciones:["Rutas","Despachos","Entregas"],Empleado:["Clientes","Reportes"]
};
// No persisted Auth state, production bearer, client-side role assertion or integration client.
async function request(name:"eva_demo_session"|"eva_demo_enter",input:object){
 const api=process.env.NEXT_PUBLIC_SUPABASE_URL,key=process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
 if(!api||!key)throw Error();
 const response=await fetch(api+"/rest/v1/rpc/"+name,{method:"POST",credentials:"omit",cache:"no-store",
   headers:{apikey:key,"Content-Type":"application/json"},body:JSON.stringify(input),signal:AbortSignal.timeout(10000)});
 if(!response.ok)throw Error();
 return response.json();
}
export default function DemoPage(){
 const [access,setAccess]=useState<Access>(),[revision,reset]=useState(0),[error,fail]=useState(false),[busy,wait]=useState(false);
 const [palette,choose]=useState("executive");
 const {primary,foreground}=paletteTokens(palette,false);
 useEffect(()=>{
  if(!access)return;
  let active=true;
  async function verify(){
   const role=await request("eva_demo_session",{ticket:access!.ticket}).catch(()=>null);
   if(active&&role!==access!.role){setAccess(undefined);fail(true)}
  }
  const timer=setInterval(verify,30000);
  window.addEventListener("focus",verify);
  return ()=>{active=false;clearInterval(timer);window.removeEventListener("focus",verify)};
 },[access]);
 async function login(e:FormEvent<HTMLFormElement>){
  e.preventDefault();const form=e.currentTarget,values=new FormData(form);form.reset();wait(true);fail(false);
  try{
   const result=await request("eva_demo_enter",Object.fromEntries(values));
   if(!result?.ticket||!Object.hasOwn(spaces,result.role))throw Error();
   setAccess(result);
  }catch{fail(true)}finally{wait(false)}
 }
 return <main className={styles.shell} style={{"--action":primary,"--on-action":foreground,"--focus":primary} as CSSProperties}>
  <header><strong>EVA <span>Modo Demo</span></strong>
  <select value={palette} aria-label="Color" onChange={e=>choose(e.target.value)}>{Object.keys(palettes).map(p=><option key={p}>{p}</option>)}</select>
  {access&&<><button onClick={()=>reset(x=>x+1)}>Restablecer</button>
   <button onClick={()=>{void request("eva_demo_session",{ticket:access.ticket,logout:true}).catch(()=>{});setAccess(undefined);reset(0)}}>Salir</button></>}</header>
  <p>Estás utilizando un entorno de demostración. Tus operaciones no modifican la información real.</p>
  {access?<Workspace key={revision} role={access.role}/>:<form onSubmit={login}>
   <h1>Acceso de invitados</h1>
   <label>Correo<input type="email" name="mail" autoComplete="username" required/></label>
   <label>Contraseña<input type="password" name="secret" autoComplete="current-password" required/></label>
   <button disabled={busy}>Entrar a Demo</button>
   {error&&<p role="alert">Acceso no disponible. Revisa tus datos o consulta al administrador.</p>}
  </form>}
 </main>
}
function Workspace({role}:{role:string}){
 const tabs=spaces[role];
 const [tab,change]=useState(tabs[0]),[filter,search]=useState(""),[history,save]=useState<string[]>([]);
 const [product,setProduct]=useState(""),[lines,add]=useState<string[]>([]),[notice,notify]=useState("");
 const data=clients.slice(0,role==="Subvendedor"?1:role==="Vendedor"?2:3);
 const rows=data.filter(x=>(x.name+" "+x.route).toLowerCase().includes(filter.toLowerCase()));
 const route=["Facturación","Despachos","Rutas"].includes(tab),credit=tab==="Créditos";
 function submit(e:FormEvent<HTMLFormElement>){
  e.preventDefault();const form=e.currentTarget,fields=new FormData(form);
  const line=[...fields.values()].filter(Boolean).join(" · ");
  if((e.nativeEvent as SubmitEvent).submitter?.getAttribute("name")==="add"){
   add([...lines,line]);setProduct("");notify("Producto agregado a la simulación.");return;
  }
  save([tab+" · "+[...lines,line].filter(Boolean).join(" / "),...history]);
  add([]);setProduct("");form.reset();notify("Operación simulada. No se guardaron cambios en producción.");
 }
 function download(){
  const csv=["Cliente,Ruta,Venta Demo,Pendiente Demo",...rows.map(r=>[r.name,r.route,r.sales,r.due].join(","))];
  const link=document.createElement("a");link.href=URL.createObjectURL(new Blob(["\uFEFF"+csv.join("\n")],{type:"text/csv"}));
  link.download="EVA-Demo.csv";link.click();setTimeout(()=>URL.revokeObjectURL(link.href),500);
 }
 return <>
  <nav aria-label="Secciones de demostración">{tabs.map(t=><button key={t} aria-pressed={tab===t} onClick={()=>{change(t);notify("");add([]);setProduct("")}}>{t}</button>)}</nav>
  <h1>{tab} · {role}</h1>
  <input type="search" aria-label="Filtrar" placeholder="Buscar cliente o ruta" value={filter} onChange={e=>search(e.target.value)}/>
  {tab==="Inicio"&&<p>{rows.length} clientes · Ventas ${rows.reduce((s,r)=>s+r.sales,0)} · Por cobrar ${rows.reduce((s,r)=>s+r.due,0)}</p>}
  <section>{rows.map(x=><article key={x.route}><strong>{x.name}</strong><p>{x.route} · {x.terms}</p>
    {["Clientes","Inicio","Ventas","Reportes"].includes(tab)&&<>Commercial {x.commercial} · Pagos {x.pay}<p>Ventas ${x.sales}</p></>}
    {["Reportes","Cobranzas"].includes(tab)&&<p>Saldo ${x.due}</p>}
  </article>)}</section>
  {["Ventas","Reportes","Cobranzas"].includes(tab)&&<button onClick={download}>Exportar datos Demo</button>}
  <form key={tab} onSubmit={submit}>
   {tab==="Equipo"?<><label>Alias ficticio<input name="alias" required/></label><label>Rol<select name="rol">{Object.keys(spaces).map(x=><option key={x}>{x}</option>)}</select></label></>:
    <label>Cliente<select name="cliente">{data.map(x=><option key={x.route}>{x.name}</option>)}</select></label>}
   {route&&<><label>Ruta<select name="ruta">{data.map(x=><option key={x.route}>{x.route}</option>)}</select></label>
    {tab!=="Rutas"&&<><label>Conductor<select name="conductor"><option>Conductor A</option><option>Conductor B</option></select></label>
    <label>Vehículo<select name="vehiculo"><option>Unidad D-01</option><option>Unidad D-02</option></select></label>
    <label>Vendedor<select name="vendedor"><option>Vendedor A</option><option>Vendedor B</option></select></label></>}</>}
   {(credit||tab==="Facturación")&&<>
    <label>Producto · lector de código<input name="producto" placeholder="Escanear o escribir código" list="demo-sku" value={product} onChange={e=>setProduct(e.target.value)} required={!lines.length}/></label>
    <datalist id="demo-sku"><option value="D100">Arroz Demo</option><option value="D200">Café Demo</option></datalist>
    <label>Cantidad<input type="number" name="cantidad" min="1" defaultValue="1" required/></label>
    <label>Lote<select name="lote"><option>L-10</option><option>L-20</option></select></label>
    <label>Vencimiento<input type="date" name="vence" required={!!product||!lines.length}/></label>
    <button name="add" disabled={!product.trim()}>Agregar producto</button>
    {lines.map((l,i)=><p key={i}>{l}</p>)}</>}
   {tab==="Entregas"&&<label>Resultado<select name="resultado"><option>Entregada</option><option>Parcial</option><option>Incidencia</option></select></label>}
   <label>Comentario ficticio<input maxLength={300} name="comentario" placeholder="No introduzcas datos reales"/></label>
   <button>Simular {credit?"crédito":route?"preparación":tab==="Entregas"?"entrega":tab==="Equipo"?"asignación":"comentario"}</button>
  </form>
  <p role="status">{notice}</p>
  {history.length>0&&<article><strong>Actividad de esta sesión</strong>{history.map((l,i)=><p key={i}>{l}</p>)}</article>}
 </>;
}