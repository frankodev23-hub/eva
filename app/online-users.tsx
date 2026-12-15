"use client";

import { useEffect, useRef, useState } from "react";
import { Activity, Clock3, Power, UsersRound, Wifi } from "lucide-react";
import { supabase } from "./client";
import { presenceState } from "./presence-state.mjs";
import { usePortalText } from "./account-menu";
import { Avatar, AvatarFallback } from "./ui/shadcn/avatar";
import { Badge } from "./ui/shadcn/badge";
import { Card, CardContent, CardHeader, CardTitle } from "./ui/shadcn/card";
import { Input } from "./ui/shadcn/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/shadcn/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./ui/shadcn/table";

const heartbeat = 150_000;
const minimumTouchInterval = 120_000;
const activityEvents = ["pointerdown","scroll","input"] as const;

export function usePresenceReporting(companyId: string, userId: string, enabled: boolean) {
  const tabId = useRef<string|null>(null);
  useEffect(() => {
    const client = supabase;
    if (!enabled || !client) return;
    const tab = tabId.current ?? (tabId.current = crypto.randomUUID());
    const ua = navigator.userAgent;
    const device = /iPad|Tablet|Android(?!.*Mobile)/i.test(ua) ? "tablet" : /Mobi|iPhone/i.test(ua) ? "phone" : "desktop";
    const browser = /Edg/i.test(ua) ? "Edge" : /Firefox|FxiOS/i.test(ua) ? "Firefox"
      : /Chrome|CriOS/i.test(ua) ? "Chrome" : /Safari/i.test(ua) ? "Safari" : "Other";
    let lastInput = Date.now();
    let lastSent = 0;
    let running = false;
    const markActivity = () => { if (!document.hidden) lastInput = Date.now(); };
    const ping = async (force = false, closing = false) => {
      if (!closing && (running || (!force && Date.now() - lastSent < minimumTouchInterval))) return;
      if (!closing) running = true;
      try {
        const { error } = await client.rpc("eva_presence_touch", {
          c: companyId, tab, active_now: Date.now() - lastInput < heartbeat && !document.hidden,
          device_kind: device, browser_name: browser, closing,
        });
        if (!error && !closing) lastSent = Date.now();
      } finally {
        if (!closing) running = false;
      }
    };
    const refresh = () => { void ping(true); };
    const onVisible = () => { if (!document.hidden) { markActivity(); refresh(); } };
    const close = () => { void ping(true, true); };
    const timer = window.setInterval(() => void ping(), heartbeat);
    for (const event of activityEvents) window.addEventListener(event, markActivity, { passive: true });
    window.addEventListener("online", refresh);
    window.addEventListener("pageshow", refresh);
    window.addEventListener("pagehide", close);
    document.addEventListener("visibilitychange", onVisible);
    void ping(true);
    return () => {
      window.clearInterval(timer);
      for (const event of activityEvents) window.removeEventListener(event, markActivity);
      window.removeEventListener("online", refresh);
      window.removeEventListener("pageshow", refresh);
      window.removeEventListener("pagehide", close);
      document.removeEventListener("visibilitychange", onVisible);
      close();
    };
  }, [companyId,userId,enabled]);
}

type Person = {
  id:string; name:string; role:string; location:string|null; lastSignIn:string|null; lastActivity:string|null;
  device:string|null; browser:string|null; sessions:{lastSeen:string;lastActive:string|null}[]; connectedToday:boolean;
};
type Directory = { checkedAt:string; users:Person[] };
const devices = { desktop:"Escritorio", phone:"Móvil", tablet:"Tableta", unknown:"Sin datos" } as Record<string,string>;

function Filter({label,value,onChange,options}:{
  label:string;value:string;onChange:(value:string)=>void;options:[string,string][];
}) {
  return <Select value={value} onValueChange={onChange}>
    <SelectTrigger aria-label={label} className="w-full sm:w-auto"><SelectValue /></SelectTrigger>
    <SelectContent><SelectItem value="all">{label}</SelectItem>
      {options.map(([key,name])=><SelectItem key={key} value={key}>{name}</SelectItem>)}
    </SelectContent>
  </Select>;
}

export function OnlineUsers({companyId}:{companyId:string}) {
  const t=usePortalText();
  const [result,setResult]=useState<{directory?:Directory;received:number;error?:boolean}>();
  const [clock,setClock]=useState(Date.now);
  const [name,setName]=useState("");
  const [role,setRole]=useState("all");
  const [location,setLocation]=useState("all");
  const [status,setStatus]=useState("all");
  useEffect(()=>{
    const client=supabase;
    if(!client)return;
    const controller=new AbortController();
    let queued:number|undefined;
    let running=false;
    async function load() {
      if(running || controller.signal.aborted)return;
      running=true;
      try{
        const {data,error}=await client!.rpc("eva_presence_directory",{c:companyId}).abortSignal(controller.signal);
        if(!controller.signal.aborted)setResult({directory:error?undefined:data,received:Date.now(),error:Boolean(error)});
      } finally {running=false;}
    }
    const schedule=()=>{
      window.clearTimeout(queued);
      queued=window.setTimeout(()=>void load(),800);
    };
    const channel=client.channel("eva-presence:"+companyId,{config:{private:true}})
      .on("broadcast",{event:"changed"},schedule).subscribe(state=>{if(state==="SUBSCRIBED")schedule();});
    const fallback=window.setInterval(()=>void load(),60_000);
    const timer=window.setInterval(()=>setClock(Date.now()),15_000);
    void load();
    return ()=>{
      controller.abort();
      window.clearTimeout(queued);
      window.clearInterval(fallback);
      window.clearInterval(timer);
      void client.removeChannel(channel);
    };
  },[companyId]);
  const directory=result?.directory;
  const now=directory ? Date.parse(directory.checkedAt)+Math.max(0,clock-result.received) : clock;
  const labels={online:t("En línea","Online"),away:t("Ausente","Away"),offline:t("Desconectado","Offline")};
  const users=directory?.users.map(user=>({...user,...presenceState(user.sessions,now)})) ?? [];
  const connected=users.filter(user=>user.state!=="offline");
  const matching=users.filter(user=>user.name.toLocaleLowerCase().includes(name.trim().toLocaleLowerCase())
    && (role==="all" || user.role===role) && (location==="all" || (user.location || "unassigned")===location)
    && (status==="all" || user.state===status));
  const missing=t("Sin registrar","Unavailable");
  const options=(values:string[])=>[...new Set(values)].sort().map(value=>[value,value==="unassigned"?missing:value] as [string,string]);
  const date=(value:string|null)=>value?new Date(value).toLocaleString(t("es","en"),{timeZone:"America/New_York"}):"—";
  const groups=(field:"role"|"location")=>{
    const counts=new Map<string,number>();
    for(const user of connected){
      const key=user[field] || missing;
      counts.set(key,(counts.get(key) ?? 0)+1);
    }
    return [...counts].sort((a,b)=>b[1]-a[1] || a[0].localeCompare(b[0]));
  };
  const metrics=[
    [labels.online,users.filter(user=>user.state==="online").length,Wifi],
    [labels.away,users.filter(user=>user.state==="away").length,Clock3],
    [labels.offline,users.length-connected.length,Power],
    [t("Empleados habilitados","Enabled employees"),users.length,UsersRound],
    [t("Conectados hoy","Connected today"),users.filter(user=>user.connectedToday).length,Activity],
  ] as const;
  return <section aria-labelledby="online-users-title" className="grid min-w-0 gap-3">
    <h1 id="online-users-title" className="m-0 text-xl font-semibold">{t("Usuarios en línea","Online users")}</h1>
    {!result && <p role="status">{t("Consultando presencia…","Loading presence…")}</p>}
    {result?.error && <p role="alert">{t("No se pudo consultar la presencia.","Presence could not be loaded.")}</p>}
    {directory && <>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-5">{metrics.map(([label,value,Icon])=><Card key={label} className="gap-0 py-2 shadow-none">
        <CardContent className="flex items-center gap-2 px-3"><Icon className="size-4 shrink-0 text-muted-foreground"/>
          <div className="grid"><span className="text-xs text-muted-foreground">{label}</span><strong className="tabular-nums">{value}</strong></div>
        </CardContent>
      </Card>)}</div>
      <div className="grid gap-2 sm:grid-cols-2">{(["role","location"] as const).map(field=><Card key={field} className="gap-2 py-3 shadow-none">
        <CardHeader className="px-3"><CardTitle className="text-sm">{field==="role"?t("Conectados por rol","Connected by role"):t("Conectados por locación","Connected by location")}</CardTitle></CardHeader>
        <CardContent className="px-3"><dl className="m-0 grid grid-cols-[1fr_auto] gap-x-2 gap-y-1 text-sm">
          {groups(field).map(([label,value])=><div key={label} className="contents"><dt>{label}</dt><dd className="m-0 tabular-nums">{value}</dd></div>)}
        </dl>{!connected.length && <p className="m-0 text-sm text-muted-foreground">{t("Sin conexiones activas.","No active connections.")}</p>}</CardContent>
      </Card>)}</div>
      <div className="grid gap-2 sm:flex sm:flex-wrap">
        <Input className="sm:w-60" type="search" value={name} onChange={event=>setName(event.target.value)} aria-label={t("Buscar por nombre","Search by name")} placeholder={t("Buscar por nombre","Search by name")} />
        <Filter label={t("Todos los roles","All roles")} value={role} onChange={setRole} options={options(users.map(user=>user.role))}/>
        <Filter label={t("Todas las locaciones","All locations")} value={location} onChange={setLocation} options={options(users.map(user=>user.location||"unassigned"))}/>
        <Filter label={t("Todos los estados","All states")} value={status} onChange={setStatus} options={Object.entries(labels)}/>
      </div>
      {matching.length ? <Table aria-label={t("Presencia de empleados","Employee presence")} containerProps={{className:"rounded-md border"}}>
        <TableHeader><TableRow className="bg-muted">{[t("Empleado","Employee"),t("Estado","Status"),t("Sesiones","Sessions"),
          t("Último inicio de sesión","Last sign-in"),t("Última actividad","Last activity"),t("Dispositivo y navegador","Device and browser")].map((label,index)=>
          <TableHead key={label} className={index>2?"hidden lg:table-cell":undefined}>{label}</TableHead>)}</TableRow></TableHeader>
        <TableBody>{matching.map(user=><TableRow key={user.id}>
          <TableCell className="whitespace-normal"><div className="flex items-start gap-2">
            <Avatar className="size-8"><AvatarFallback>{user.name.split(/\s+/).slice(0,2).map(part=>part[0]).join("").toUpperCase() || "?"}</AvatarFallback></Avatar>
            <div className="min-w-0"><strong className="break-words">{user.name || t("Nombre sin registrar","Name unavailable")}</strong>
              <div className="text-xs text-muted-foreground">{user.role}{user.location && " · "+user.location}</div>
              <div className="grid text-xs text-muted-foreground lg:hidden">
                <span>{t("Inicio","Sign-in")} {date(user.lastSignIn)}</span><span>{t("Actividad","Activity")} {date(user.lastActivity)}</span>
                {user.device && <span>{devices[user.device]} · {user.browser}</span>}
              </div>
            </div></div></TableCell>
          <TableCell><Badge variant="outline" data-tone={user.state==="online"?"success":user.state==="away"?"warning":"neutral"}>{labels[user.state]}</Badge></TableCell>
          <TableCell className="text-center tabular-nums">{user.sessions}</TableCell>
          <TableCell className="hidden lg:table-cell">{date(user.lastSignIn)}</TableCell>
          <TableCell className="hidden lg:table-cell">{date(user.lastActivity)}</TableCell>
          <TableCell className="hidden lg:table-cell">{user.device ? devices[user.device]+" · "+user.browser : "—"}</TableCell>
        </TableRow>)}</TableBody>
      </Table> : <p role="status">{t("Sin usuarios con estos filtros.","No users match these filters.")}</p>}
    </>}
  </section>;
}
