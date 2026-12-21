import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import { toCanvas } from "bwip-js/browser";

export type PrintableLine = {
  code?: string | null; description?: string | null; item?: string | null; catalogName?: string | null; ordered?: number | null; shipped?: number | null;
  quantity?: number | null; unit?: string | null; upc?: string | null; suggested?: number | null;
  unitPrice?: number | null; amount?: number | null; inventory?: string | null; options?: string | null;
};

export type PrintableDocument = {
  kind: "invoice" | "credit"; number: string; company?: string | null; companyAddress?: string | null;
  logo?: string | null; date?: string | null; customer?: string | null; billTo?: string | null; shipTo?: string | null;
  terms?: string | null; due?: string | null; phone?: string | null; route?: string | null; weight?: string | null;
  seller?: string | null; order?: string | null; location?: string | null; po?: string | null; project?: string | null;
  subsidiary?: string | null; shippingMethod?: string | null; shippedFrom?: string | null;
  amount?: number | null; subtotal?: number | null; tax?: number | null; discount?: number | null;
  commercialTotal?: number | null;
  conditions?: string[]; lines: PrintableLine[];
  currentCompanyProfile?: {fields:Record<string,string>;logo:string|null};
};

const margin = 36;
const width = 540;
const plain = (value?: string | number | null) => value == null ? "—" : String(value);
const decimal = (value?: number | null) => value == null ? "—" : value.toFixed(2);
const cents = (value?: number | null) => decimal(value == null ? undefined : value / 100);
const catalogDescription = (line: PrintableLine) =>
  line.catalogName && (!line.item || line.item === line.code) && line.catalogName !== line.code
    ? line.catalogName : null;
const documentDescription = (line: PrintableLine) =>
  line.item && line.item !== line.code ? line.item : catalogDescription(line) || "—";

function heading(pdf: jsPDF, doc: PrintableDocument, credit: boolean) {
  pdf.setTextColor(26);
  if (doc.logo?.startsWith("data:image/png;base64,")) {
    const {width,height} = pdf.getImageProperties(doc.logo);
    const ratio = Math.min(68/width,48/height);
    pdf.addImage(doc.logo,"PNG",margin,28,width*ratio,height*ratio,undefined,"FAST");
  }
  pdf.setFont("helvetica",credit ? "bold" : "normal").setFontSize(credit ? 16 : 26);
  if (credit) pdf.text("Credit Memo",365,52);
  else pdf.text("Invoice",576,58,{align:"right"});
  pdf.setFont("helvetica","normal").setFontSize(10);
  const identityX = doc.logo ? 116 : margin;
  pdf.setFont("helvetica","bold").setFontSize(12).text(doc.company || "",identityX,38,{maxWidth:265});
  if(doc.companyAddress) pdf.setFont("helvetica","normal").setFontSize(8).text(doc.companyAddress,identityX,51,{maxWidth:265});
  if (!credit) {
    pdf.setFont("helvetica","bold").setFontSize(11).text("#"+doc.number,576,75,{align:"right"});
    if (doc.date) pdf.setFont("helvetica","normal").setFontSize(9).text(doc.date,576,89,{align:"right"});
  }
  pdf.setDrawColor(110).setLineWidth(.6).line(margin,103,576,103);
}

function invoice(pdf: jsPDF, doc: PrintableDocument) {
  pdf.setFont("helvetica","bold").setFontSize(9);
  pdf.text("Bill To",margin,127);
  pdf.text("Ship To",183,127);
  pdf.setFont("helvetica","normal").setFontSize(8);
  const bill = pdf.splitTextToSize(doc.billTo || doc.customer || "—",139);
  const ship = pdf.splitTextToSize(doc.shipTo || "—",139);
  pdf.text(bill,margin,140);
  pdf.text(ship,183,140);
  pdf.setFillColor(226,226,226).rect(330,115,246,77,"F");
  pdf.setFont("helvetica","bold").setFontSize(11).text("TOTAL $",337,130);
  pdf.setFont("helvetica","normal").setFontSize(26).text(cents(doc.amount),569,164,{align:"right"});
  pdf.setFontSize(9).text("Due date: "+plain(doc.due),569,185,{align:"right"});
  let start = Math.max(205,148+Math.max(bill.length,ship.length)*10);
  const notice = doc.currentCompanyProfile?.fields.invoiceNotice;
  if(notice){
    pdf.setFont("helvetica","bold").setFontSize(8);
    const lines=pdf.splitTextToSize(notice,width);
    pdf.text(lines,306,start+5,{align:"center"});
    start+=lines.length*10+10;
  }
  autoTable(pdf,{startY:start,margin:{left:margin,right:margin},theme:"plain",
    head:[["Terms","Customer Phone","Route","Total Weight","Sales Rep","Order Number","Warehouse Location"]],
    body:[[doc.terms,doc.phone,doc.route,doc.weight,doc.seller,doc.order,doc.location].map(plain)],
    headStyles:{fillColor:226,textColor:25},styles:{fontSize:8,cellPadding:3}});
  autoTable(pdf,{ startY:(pdf as jsPDF & {lastAutoTable:{finalY:number}}).lastAutoTable.finalY+10,
    margin:{ top:116,bottom:65,left:margin,right:margin },showHead:"everyPage",rowPageBreak:"avoid",theme:"plain",
    head:[["Order","Ship","U/M","UPC Code","Item Code","Description","Suggest","Price","Amount"]],
    body:doc.lines.map(line=>[plain(line.ordered),plain(line.shipped),plain(line.unit==="Pieces"?"PCS":line.unit),plain(line.upc),plain(line.code),
      documentDescription(line),
      decimal(line.suggested),decimal(line.unitPrice),decimal(line.amount)]),
    headStyles:{fillColor:226,textColor:25},styles:{fontSize:8,cellPadding:2.5,overflow:"linebreak"},
    columnStyles:{0:{cellWidth:32,halign:"right"},1:{cellWidth:29,halign:"right"},2:{cellWidth:31,halign:"center"},3:{cellWidth:73},4:{cellWidth:47},
      6:{cellWidth:42,halign:"right"},7:{cellWidth:42,halign:"right"},8:{cellWidth:51,halign:"right"}}});
  let end=(pdf as jsPDF & {lastAutoTable:{finalY:number}}).lastAutoTable.finalY+14;
  pdf.setFontSize(9);
  const conditions = (doc.conditions || []).flatMap(line=>pdf.splitTextToSize(line,width) as string[]);
  const totalsHeight=15*[doc.subtotal,doc.tax,doc.discount].filter(value=>value!=null).length;
  if(end+totalsHeight+81+conditions.length*12>723){pdf.addPage();end=123;}
  pdf.setFontSize(9).setFont("helvetica","normal");
  for(const [label,value] of [["Subtotal",doc.subtotal],["Tax Total",doc.tax],["Discount",doc.discount]] as const){
    if(value==null) continue;
    pdf.text(label,475,end,{align:"right"});pdf.text(cents(value),572,end,{align:"right"});end+=15;
  }
  pdf.setFillColor(226,226,226).rect(margin,end-10,width,20,"F");
  pdf.setFont("helvetica","bold").text("Total",475,end+3,{align:"right"});
  pdf.text(cents(doc.amount),572,end+3,{align:"right"});
  pdf.setFont("helvetica","normal").setFontSize(9);
  pdf.text("Received by: ____________________",margin,end+29);
  pdf.text("PymtMet: ____________________",323,end+29);
  pdf.text("CollectBy: ____________________",margin,end+49);
  pdf.text("Date: ____________________",323,end+49);
  if(conditions.length) pdf.text(conditions,margin,end+72,{lineHeightFactor:1.25});
}

function creditMemo(pdf: jsPDF, doc: PrintableDocument) {
  // NetSuite posts credits as negative amounts but prints them in credit direction.
  const direction=doc.amount!=null && doc.amount<0 ? -1 : 1;
  const creditValue=(value?:number|null)=>value==null?null:value*direction;
  pdf.setFontSize(9);
  const fields=[["Date",doc.date],["Credit #",doc.number],["PO #",doc.po],["Project",doc.project],["Subsidiary",doc.subsidiary],["Shipping Method",doc.shippingMethod],["Shipped From",doc.shippedFrom]];
  let y=123;
  fields.forEach(([label,value])=>{
    if(!value) return;
    pdf.setFont("helvetica","bold").text(plain(label),340,y);
    pdf.setFont("helvetica","normal");
    const lines=pdf.splitTextToSize(plain(value),136);
    pdf.text(lines,440,y); y+=lines.length*11+3;
  });
  pdf.setFont("helvetica","bold").text("Bill To",margin,123);
  pdf.setFont("helvetica","normal");
  const address=pdf.splitTextToSize(doc.billTo || doc.customer || "",270);
  pdf.text(address,margin,138);
  autoTable(pdf,{startY:Math.max(y+8,150+address.length*11),margin:{top:116,bottom:70,left:margin,right:margin},theme:"grid",showHead:"everyPage",rowPageBreak:"avoid",
    head:[["Item","Quantity","Units","Inventory Detail","Description","Rate","Options","Amount"]],
    body:doc.lines.map(line=>[plain(line.code),plain(creditValue(line.quantity)),plain(line.unit==="Pieces"?"PCS":line.unit),plain(line.inventory),line.description || documentDescription(line),decimal(line.unitPrice),plain(line.options),decimal(creditValue(line.amount))]),
    styles:{fontSize:7.5,cellPadding:3,lineColor:167,textColor:26},
    headStyles:{fillColor:[102,104,104],textColor:255},
    columnStyles:{0:{cellWidth:75},1:{cellWidth:44,halign:"right"},2:{cellWidth:42},3:{cellWidth:70},5:{cellWidth:43,halign:"right"},6:{cellWidth:56},7:{cellWidth:50,halign:"right"}}});
  let end=(pdf as jsPDF & {lastAutoTable:{finalY:number}}).lastAutoTable.finalY+18;
  pdf.setFontSize(8);
  const conditions=(doc.conditions||[]).flatMap(line=>pdf.splitTextToSize(line,width) as string[]);
  if(end+32+10*conditions.length>721){pdf.addPage();end=132;}
  pdf.setFont("helvetica","bold").setFontSize(10).text("Total",487,end,{align:"right"});
  pdf.setFont("helvetica","normal").text(cents(creditValue(doc.amount)),572,end,{align:"right"});
  if(conditions.length) pdf.setFontSize(8).text(conditions,margin,end+28);
  if(doc.amount == null && doc.commercialTotal != null) {
    pdf.setFontSize(8).text("Commercial line total",487,end+12,{align:"right"});
    pdf.text(decimal(doc.commercialTotal),572,end+12,{align:"right"});
  }
}

export function generateDocumentPdf(doc: PrintableDocument) {
  const profile=doc.currentCompanyProfile;
  if(profile) {
    const {fields,logo}=profile;
    const key=(value?:string|null)=>value?.trim().toLowerCase();
    const sites=(fields.locations||"").split("\n").map(row=>row.split("|").map(v=>v.trim()))
      .filter(([subsidiary,warehouse,address])=>address && warehouse && key(warehouse)===key(doc.location || doc.shippedFrom)
        && (!doc.subsidiary || key(doc.subsidiary)===key(subsidiary)));
    const site=sites.length===1?sites[0]:undefined;
    const legal=doc.kind==="credit"?fields.creditTerms:fields.invoiceTerms;
    doc={...doc,logo:fields.printLogo==="off"?null:doc.logo || (logo?"data:image/png;base64,"+logo.replace(/\s/g,""):null),
      conditions:doc.conditions?.length?doc.conditions:[legal,fields.billingInfo,site?.[2] && "Dispatch: "+site[2]].filter((v):v is string=>!!v)};
  }
  if(profile && !doc.companyAddress) {
    const fields=profile.fields;
    const name=fields.legalName || fields.tradeName || doc.company;
    if(name || profile.logo) doc={...doc,company:name || doc.company,
      companyAddress:[fields.address,fields.address2,[fields.city,fields.region,fields.postalCode,fields.country].filter(Boolean).join(" "),
        [fields.phone,fields.phone2,fields.email,fields.website].filter(Boolean).join(" | "),
        fields.taxId ? "Tax ID: "+fields.taxId : ""].filter(Boolean).join("\n"),
      logo:doc.logo};
  }
  const pdf=new jsPDF({unit:"pt",format:"letter",compress:true});
  pdf.setProperties({title:doc.number,subject:doc.kind==="credit"?"Credit Memo":"Invoice"});
  if(doc.kind==="credit") creditMemo(pdf,doc); else invoice(pdf,doc);
  const barcode=document.createElement("canvas");
  toCanvas(barcode,{bcid:"code128",text:doc.number,scale:3,height:8,includetext:true,textsize:8,paddingwidth:3});
  const pages=pdf.getNumberOfPages();
  for(let page=1;page<=pages;page++){
    pdf.setPage(page);
    heading(pdf,doc,doc.kind==="credit");
    pdf.addImage(barcode.toDataURL("image/png"),"PNG",margin,734,124,124*barcode.height/barcode.width);
    pdf.setFont("helvetica","normal").setFontSize(8).setTextColor(65);
    pdf.text(`${page} of ${pages}`,572,742,{align:"right"});
    const profile=doc.currentCompanyProfile;
    const fields=profile?.fields;
    if(fields?.footer) {
      pdf.setFontSize(7);
      pdf.text(pdf.splitTextToSize(fields.footer,360),572,756,{align:"right"});
    }
  }
  return pdf.output("blob");
}
