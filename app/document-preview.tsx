"use client";

import { useEffect, useState } from "react";
import { Download, Mail, MessageCircle, Printer, Share2, Smartphone } from "lucide-react";
import { SharedModal } from "./shared-modal";
import { usePortalText } from "./account-menu";
import { Button } from "./ui/shadcn/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./ui/shadcn/dropdown-menu";
import { ActionTooltip } from "./ui/action-tooltip";

export function DocumentPreview({ number, pdf, onClose }: { number: string; pdf: Blob; onClose: () => void }) {
  const t=usePortalText();
  const [url,setUrl]=useState("");
  const [notice,setNotice]=useState("");
  useEffect(()=>{
    const address=URL.createObjectURL(pdf);
    setUrl(address);
    return ()=>URL.revokeObjectURL(address);
  },[pdf]);
  const filename=number.replace(/[^a-z0-9_-]/gi,"-")+".pdf";
  const file=new File([pdf],filename,{type:"application/pdf"});
  const download=() => {
    const a=document.createElement("a");
    a.href=url; a.download=filename; a.click();
  };
  function share(channel?: string) {
    if (!navigator.share || !navigator.canShare?.({files:[file]})) {
      download();
      setNotice(t("PDF descargado. Adjunta el archivo desde la aplicación que prefieras.","PDF downloaded. Attach the file in your preferred app."));
      return;
    }
    if(channel) setNotice(t(`En el menú del dispositivo, selecciona ${channel}.`,`Choose ${channel} in your device’s share menu.`));
    void navigator.share({files:[file],title:number}).catch((error)=>{
      if(error instanceof DOMException && error.name==="AbortError")return;
      setNotice(t("El dispositivo no pudo compartir el archivo. Puedes descargarlo.","This device could not share the file. You can download it."));
    });
  }
  return <SharedModal title={t("Vista previa","Print preview")+" · "+number} closeLabel={t("Cerrar vista previa","Close preview")} onClose={onClose} mobileSheet className="sm:max-w-4xl">
    <p className="text-sm text-muted-foreground">{t("Reconstrucción de EVA. Los campos sin una fuente verificable aparecen con un guion.","EVA reconstruction. Fields without a verified source are marked with a dash.")}</p>
    <div className="flex flex-wrap gap-2">
      <ActionTooltip label={t("Abrir PDF para imprimir","Open PDF to print")}>
        <Button asChild variant="outline" size="sm"><a href={url || undefined} target="_blank" rel="noreferrer"><Printer/>{t("Imprimir","Print")}</a></Button>
      </ActionTooltip>
      <Button variant="outline" size="sm" disabled={!url} onClick={download}><Download/>{t("Descargar PDF","Download PDF")}</Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild><Button variant="outline" size="sm" disabled={!url}><Share2/>{t("Compartir","Share")}</Button></DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={()=>share(t("Correo","Mail"))}><Mail/>{t("Correo · menú del dispositivo","Mail · device menu")}</DropdownMenuItem>
          <DropdownMenuItem onSelect={()=>share("WhatsApp")}><MessageCircle/>WhatsApp</DropdownMenuItem>
          <DropdownMenuItem onSelect={()=>share(t("Mensajes","Messages"))}><Smartphone/>{t("Mensaje · menú del dispositivo","Message · device menu")}</DropdownMenuItem>
          <DropdownMenuItem onSelect={()=>share()}><Share2/>{t("Menú del dispositivo","Device share menu")}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
    {notice && <p role="status">{notice}</p>}
    {url && <iframe title={t("Vista del PDF","PDF preview")} src={url} className="h-[60dvh] w-full rounded-md border"/>}
  </SharedModal>;
}
