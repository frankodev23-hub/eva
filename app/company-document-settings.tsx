"use client";

import { OpsLoader } from "./ops-loader";
import { useEffect, useState } from "react";
import { ImagePlus, Trash2 } from "lucide-react";
import { supabase } from "./client";
import { usePortalText } from "./account-menu";
import { Button } from "./ui/shadcn/button";
import { Card, CardContent, CardHeader, CardTitle } from "./ui/shadcn/card";
import { Input } from "./ui/shadcn/input";
import { Label } from "./ui/shadcn/label";
import { Textarea } from "./ui/shadcn/textarea";

const fields = [
  ["legalName","Razón social","Legal name"],["tradeName","Nombre comercial","Trade name"],
  ["address","Dirección principal","Primary address"],["address2","Dirección secundaria","Address line 2"],
  ["city","Ciudad","City"],["region","Estado o provincia","State or province"],
  ["postalCode","Código postal","Postal code"],["country","País","Country"],
  ["phone","Teléfono principal","Primary phone"],["phone2","Teléfono secundario","Secondary phone"],
  ["email","Correo electrónico","Email"],["website","Sitio web","Website"],["taxId","Identificación fiscal","Tax ID"],
  ["billingInfo","Información de facturación","Billing information"],
  ["locations","Subsidiaria | Almacén | Dirección de despacho (una fila por sede)","Subsidiary | Warehouse | Dispatch address (one per line)"],
  ["invoiceNotice","Aviso del encabezado de facturas","Invoice header notice"],
  ["invoiceTerms","Condiciones comerciales y legales de facturas","Invoice terms and conditions"],
  ["creditTerms","Condiciones comerciales y legales de créditos","Credit memo terms and conditions"],
  ["additional","Información adicional","Additional information"],["footer","Pie de página","Document footer"],
] as const;

export type CompanyDocumentProfile = {
  fields: Record<string,string>;
  logo: string | null;
  updated_at?: string | null;
};

async function convertLogo(file: File) {
  if (!["image/png","image/jpeg","image/webp"].includes(file.type) || file.size > 2 * 1024 * 1024) throw new Error("Format or size");
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 480 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Image processing unavailable");
    context.drawImage(bitmap,0,0,canvas.width,canvas.height);
    const encoded = canvas.toDataURL("image/png").split(",")[1];
    if (!encoded || encoded.length > 349524) throw new Error("Logo exceeds size limit");
    return encoded;
  } finally {
    bitmap.close();
  }
}

export function CompanyDocumentSettings({companyId}: {companyId:string}) {
  const t = usePortalText();
  const [draft,setDraft] = useState<CompanyDocumentProfile>();
  const [busy,setBusy] = useState(false);
  const [notice,setNotice] = useState<"load"|"save"|"logo"|"saved">();
  useEffect(() => {
    const controller = new AbortController();
    void supabase!.rpc("eva_company_document_profile",{c:companyId}).abortSignal(controller.signal).then(({data,error}) => {
      if (controller.signal.aborted) return;
      if (error || !data) setNotice("load");
      else setDraft(data);
    });
    return () => controller.abort();
  },[companyId]);
  return <Card className="max-w-3xl gap-4 shadow-none">
    <CardHeader><CardTitle>{t("Información de la empresa","Company information")}</CardTitle></CardHeader>
    <CardContent>
      {notice === "load" && <p role="alert">{t("No se pudo consultar la información empresarial.","Company information could not be loaded.")}</p>}
      {!draft && !notice && <OpsLoader variant="table">{t("Cargando información…","Loading company information…")}</OpsLoader>}
      {draft && <form className="grid min-w-0 gap-4" onSubmit={async event => {
        event.preventDefault();
        if (busy) return;
        setBusy(true);setNotice(undefined);
        try {
          const {data,error} = await supabase!.rpc("eva_save_company_document_profile",{
            c:companyId,details:draft.fields,logo_data:draft.logo,expected_version:draft.updated_at ?? null,
          });
          if (error || !data) setNotice("save");
          else {setDraft(data);setNotice("saved");}
        } catch {setNotice("save");}
        finally {setBusy(false);}
      }}>
        <fieldset disabled={busy} className="grid min-w-0 gap-3 sm:grid-cols-2">
          <label><input type="checkbox" checked={draft.fields.printLogo!=="off"} onChange={e=>setDraft({...draft,fields:{...draft.fields,printLogo:e.target.checked?"on":"off"}})}/> {t("Imprimir logo corporativo","Print company logo")}</label>
          {fields.map(([id,es,en]) => <div key={id} className={["additional","footer","invoiceTerms","creditTerms","locations"].includes(id) ? "grid gap-1 sm:col-span-2" : "grid gap-1"}>
            <Label htmlFor={"company-field-"+id}>{t(es,en)}</Label>
            {["additional","footer","invoiceTerms","creditTerms","locations"].includes(id) ? <Textarea id={"company-field-"+id} maxLength={id==="footer"?180:1000} value={draft.fields[id] ?? ""}
              onChange={event=>setDraft({...draft,fields:{...draft.fields,[id]:event.target.value}})}/>
              : <Input id={"company-field-"+id} type={id==="email"?"email":id.startsWith("phone")?"tel":"text"} maxLength={160} value={draft.fields[id] ?? ""}
                onChange={event=>setDraft({...draft,fields:{...draft.fields,[id]:event.target.value}})}/>}
          </div>)}
          <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
            {draft.logo && <img className="size-20 rounded-md border object-contain" src={"data:image/png;base64," + draft.logo} alt={t("Vista previa del logo","Logo preview")}/>}
            <Label className="flex w-full items-center gap-2" htmlFor="company-profile-logo"><ImagePlus className="size-4"/>{t("Logo (PNG, JPEG o WebP, hasta 2 MB)","Logo (PNG, JPEG or WebP, up to 2 MB)")}</Label>
            <Input className="max-w-xs" id="company-profile-logo" type="file" accept="image/png,image/jpeg,image/webp" onChange={async event=>{
              const file=event.currentTarget.files?.[0];event.currentTarget.value="";
              if (!file) return;
              setBusy(true);setNotice(undefined);
              try {
                const logo=await convertLogo(file);
                setDraft(previous=>previous && {...previous,logo});
              } catch {setNotice("logo");}
              finally {setBusy(false);}
            }}/>
            {draft.logo && <Button type="button" variant="outline" onClick={()=>setDraft({...draft,logo:null})}><Trash2/>{t("Retirar logo","Remove logo")}</Button>}
          </div>
        </fieldset>
        <Button type="submit" className="w-fit" disabled={busy}>{t("Guardar información","Save information")}</Button>
        {notice === "logo" && <p role="alert">{t("No se pudo cargar el logo. Comprueba el formato y el tamaño.","Logo upload failed. Check the format and size.")}</p>}
        {notice === "save" && <p role="alert">{t("No se guardaron los cambios. Comprueba los datos y si hubo una edición simultánea.","Changes were not saved. Check the values and whether someone else edited the profile.")}</p>}
        {notice === "saved" && <p role="status">{t("Información guardada.","Company information saved.")}</p>}
      </form>}
    </CardContent>
  </Card>;
}
