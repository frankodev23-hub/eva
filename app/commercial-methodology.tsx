"use client";

import {useState} from "react";
import {Info} from "lucide-react";
import {commercialBand,commercialProposal} from "./customer-financial-intelligence";
import {SharedModal} from "./shared-modal";
import {Badge} from "./ui/shadcn/badge";
import {Button} from "./ui/shadcn/button";
import {Table,TableBody,TableCell,TableHead,TableHeader,TableRow} from "./ui/shadcn/table";

export const commercialFactors=[
  ["volume","Volumen","100 × compras / percentil 90 de la cohorte"],
  ["frequency","Frecuencia","100 × facturas / 24"],
  ["continuity","Continuidad","100 × meses con compras / meses evaluados"],
  ["tenure","Antigüedad","100 × días desde el alta / 730"],
  ["growth","Crecimiento","50 × compras recientes / compras del tramo homólogo"],
  ["share","Participación","100 × compras / (2% de las compras de la cohorte)"],
  ["trend","Tendencia","50 × compras recientes / compras del tramo anterior"],
  ["recency","Recencia","100 − 100 × días desde la última compra / 180"],
] as const;

const tones={
  violet:"text-violet-800 dark:text-violet-200",indigo:"text-indigo-800 dark:text-indigo-200",
  sky:"text-sky-800 dark:text-sky-200",cyan:"text-cyan-800 dark:text-cyan-200",
  slate:"text-slate-700 dark:text-slate-200",zinc:"text-zinc-700 dark:text-zinc-200",
};

export function CommercialBadge({score}:{score:number|null}){
  const band=commercialBand(score);
  return <Badge variant="outline" className={band?tones[band[2]]:undefined}>
    {band?score+" · "+band[1]:"Información insuficiente"}
  </Badge>;
}

export function CommercialMethodology({compact=false}:{compact?:boolean}={}){
  const [open,setOpen]=useState(false);
  return <>
    <Button type="button" size={compact?"icon-sm":"sm"} variant="outline" className="max-sm:size-8 max-sm:p-0" aria-label="Cómo se calcula EVA Commercial" title={compact?"Cómo se calcula EVA Commercial":undefined} onClick={()=>setOpen(true)}><Info aria-hidden="true"/>{!compact&&<span className="hidden sm:inline">¿Cómo se calcula EVA Commercial?</span>}</Button>
    {open&&<SharedModal title="¿Cómo se calcula EVA Commercial?" mobileSheet onClose={()=>setOpen(false)} className="max-h-dvh overflow-y-auto p-4! sm:max-w-2xl sm:p-6! [&_[data-slot=sheet-title]]:pr-9">
      <div className="grid gap-3 text-sm">
        <p className="m-0">EVA Commercial mide la importancia comercial con la política v1.</p>
        <p className="m-0">Ventana de 365 días. Crecimiento y tendencia comparan tramos de 90 días. Cada factor tiene un límite de 0 a 100. El resultado es la media ponderada de los factores disponibles.</p>
        <Table><TableHeader><TableRow><TableHead>Factor</TableHead><TableHead>Peso</TableHead><TableHead>Fórmula</TableHead></TableRow></TableHeader>
          <TableBody>{commercialFactors.map(([id,name,rule])=><TableRow key={id}><TableCell>{name}</TableCell><TableCell>{commercialProposal.weights[id]}%</TableCell><TableCell className="whitespace-normal">{rule}</TableCell></TableRow>)}</TableBody>
        </Table>
        <p className="m-0">Para altas recientes se propone una evaluación de cinco factores con 75% de peso disponible. Requiere al menos 90 días de observación, cinco facturas y tres meses con compras. Solo se utiliza la actividad observada desde el alta.</p>
        <p className="m-0 text-muted-foreground">La clasificación comercial y la evaluación de salud financiera se consultan por separado.</p>
      </div>
    </SharedModal>}
  </>;
}
