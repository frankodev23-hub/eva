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

const face = "NotoSans";
let fonts:Promise<string[]>|undefined;
async function invoiceFonts(pdf:jsPDF) {
  fonts ??= Promise.all(["Regular","Bold"].map(async style=>{
    const response=await fetch("/invoice-fonts/NotoSans-"+style+".ttf");
    if(!response.ok) throw new Error("Fuente de impresión no disponible");
    const bytes=new Uint8Array(await response.arrayBuffer());
    let binary="";
    for(let i=0;i<bytes.length;i+=8192) binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
    return btoa(binary);
  })).catch(error=>{fonts=undefined;throw error});
  (await fonts).forEach((data,index)=>{
    const style=index?"bold":"normal";
    const filename=face+"-"+style+".ttf";
    pdf.addFileToVFS(filename,data);
    pdf.addFont(filename,face,style);
  });
  pdf.setLineHeightFactor(1);
}

function invoiceHeading(pdf:jsPDF,doc:PrintableDocument) {
  pdf.setTextColor(0).setFont(face,"normal");
  if(doc.logo){
    const image=pdf.getImageProperties(doc.logo);
    const ratio=Math.min(75/image.width,72/image.height);
    pdf.addImage(doc.logo,"PNG",41.6,40,image.width*ratio,image.height*ratio,undefined,"FAST");
  }
  const x=doc.logo?127:margin;
  pdf.setFontSize(10).text(doc.company || "",x,44);
  if(doc.companyAddress){
    const address=doc.companyAddress.replace(/\s+/g," ").trim().replace(/\b(\d{3})(\d{3})(\d{4})$/, "($1) $2-$3");
    const lines=pdf.splitTextToSize(address,216);
    if(lines.length>6) pdf.setFontSize(8);
    pdf.text(pdf.splitTextToSize(address,lines.length>6?300:216),x,54);
  }
  pdf.setFontSize(28).text("Invoice",576,58,{align:"right"});
  pdf.setFontSize(16).text("#"+doc.number,576,89,{align:"right"});
  if(doc.date)pdf.setFontSize(10).text(doc.date,576,113,{align:"right"});
}

function invoiceUnit(unit?:string|null) {
  const labels:Record<string,string>={PIECES:"PCS",DISPLAY:"DIS",DOZEN:"DZ",CASE:"CASE"};
  return labels[unit?.trim().toUpperCase()??""]??unit??"";
}

function invoice(pdf: jsPDF, doc: PrintableDocument) {
  pdf.setFont(face,"bold").setFontSize(8).setTextColor(0);
  pdf.text("Bill To",40,126);
  pdf.text("Ship To",188,126);
  pdf.setFont(face,"normal").setFontSize(9);
  const address=(value:string)=>pdf.splitTextToSize(value.replace(/\s+/g," ").trim(),139);
  const bill=address(doc.billTo||doc.customer||"");
  const ship=address(doc.shipTo||"");
  pdf.text(bill,40,141);
  pdf.text(ship,188,141);
  pdf.setFillColor(227,227,227).rect(331,115,245,81,"F");
  pdf.setFont(face,"bold").setFontSize(12).text("TOTAL$",335,128);
  pdf.setFont(face,"normal").setFontSize(28).text(cents(doc.amount),572,172,{align:"right"});
  pdf.setFontSize(9).text("Due date: "+plain(doc.due),572,191,{align:"right"});
  const notice=doc.currentCompanyProfile?.fields.invoiceNotice;
  let start=Math.max(214,151+Math.max(bill.length,ship.length)*9);
  if(notice){
    pdf.setFont(face,"normal").setFontSize(10);
    const lines=pdf.splitTextToSize(notice,width);
    pdf.text(lines,margin,start);
    start+=lines.length*10+2;
  }
  const headStyles={fillColor:227,textColor:0,font:face,fontSize:8,fontStyle:"bold" as const,valign:"middle" as const};
  const styles={font:face,fontSize:9,textColor:0,cellPadding:{top:4.3,bottom:4.3,left:3,right:3}};
  autoTable(pdf,{startY:start,margin:{left:margin,right:margin},theme:"plain",tableWidth:width,
    head:[["Terms","Customer Phone","Route","Total Weight","Sales Rep","Order Number","Warehouse Location"]],
    body:[[doc.terms,doc.phone?.replace(/^\((\d{3})\) (\d{3})-(\d{4})$/,"$1$2$3"),doc.route,doc.weight,doc.seller,doc.order,doc.location].map(v=>v??"")],
    headStyles,styles:{...styles,cellWidth:width/7,cellPadding:3.5}});
  const endTable=()=> (pdf as jsPDF & {lastAutoTable:{finalY:number}}).lastAutoTable.finalY;
  autoTable(pdf,{startY:endTable()+9,margin:{top:115,bottom:70,left:margin,right:margin},showHead:"everyPage",rowPageBreak:"avoid",theme:"plain",
    head:[["Order","Ship","U/M","UPC Code","Item Code","Description","Suggest","Price","Amount"]],
    body:doc.lines.map(l=>[l.ordered??"",l.shipped??"",invoiceUnit(l.unit),l.upc??"",l.code??"",documentDescription(l),
      l.suggested==null?"":decimal(l.suggested),l.unitPrice==null?"":decimal(l.unitPrice),l.amount==null?"":decimal(l.amount)]),
    headStyles:{...headStyles,minCellHeight:32,cellPadding:{top:3,bottom:3,left:2,right:2}},styles,
    columnStyles:{0:{cellWidth:33,halign:"center"},1:{cellWidth:29,halign:"center"},2:{cellWidth:32},
      3:{cellWidth:77},4:{cellWidth:46},5:{cellWidth:172},6:{cellWidth:40,halign:"right"},7:{cellWidth:52,halign:"right"},8:{cellWidth:59,halign:"right"}},
    didParseCell:({section,column,cell})=>{
      if(section==="body" && column.index===3 && cell.text[0]?.length>=14)cell.styles.fontSize=8;
      if(section==="head")cell.styles.halign=column.index>=6?"right":"left";
    }});
  pdf.setFont(face,"normal").setFontSize(10);
  const conditions=(doc.conditions||[]).flatMap(t=>pdf.splitTextToSize(t,width) as string[]);
  let y=endTable()+15;
  if(y+119+10*conditions.length>724){pdf.addPage();y=132;}
  pdf.setFontSize(9);
  for(const [label,value] of [["Subtotal",doc.subtotal],["Tax Total (%)",doc.tax],["Discount",doc.discount]] as const){
    pdf.text(label,476,y,{align:"right"});
    if(value!=null) pdf.text(cents(value),572,y,{align:"right"});
    y+=15;
  }
  pdf.setFillColor(227,227,227).rect(margin,y-10,width,25,"F");
  pdf.setFont(face,"bold").text("Total",476,y+5,{align:"right"});
  pdf.text(cents(doc.amount),572,y+5,{align:"right"});
  const receipt="Received by: ____________________   PymtMet __________   CollectBy __________   Date ________";
  pdf.setFont(face,"normal").setFontSize(11);
  pdf.setFontSize(Math.min(11,11*width/pdf.getTextWidth(receipt))).text(receipt,margin,y+35);
  if(conditions.length)pdf.setFontSize(10).text(conditions,margin,y+56,{lineHeightFactor:1});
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

export async function generateDocumentPdf(doc: PrintableDocument) {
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
  if(doc.kind==="credit") creditMemo(pdf,doc); else {await invoiceFonts(pdf);invoice(pdf,doc);}
  const barcode=document.createElement("canvas");
  toCanvas(barcode,{bcid:"code128",text:doc.number,scale:3,height:8,includetext:true,textsize:8,paddingwidth:3});
  const pages=pdf.getNumberOfPages();
  for(let page=1;page<=pages;page++){
    pdf.setPage(page);
    if(doc.kind==="credit") heading(pdf,doc,true); else invoiceHeading(pdf,doc);
    pdf.addImage(barcode.toDataURL("image/png"),"PNG",margin,734,124,124*barcode.height/barcode.width);
    pdf.setFont(doc.kind==="credit"?"helvetica":face,"normal").setFontSize(8).setTextColor(doc.kind==="credit"?65:0);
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
