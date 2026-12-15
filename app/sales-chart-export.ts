import type { AnalysisPoint } from "./sales-analysis";

export type ChartDataset = {
  title:string;
  period?:string;
  filters?:string[];
  metric:string;
  comparison?:string;
  rows:AnalysisPoint[];
  format:(value:number)=>string;
  scale?:number;
  additive?:boolean;
};

export function chartCsv(data:ChartDataset, generated:string) {
  const cell=(value:unknown)=> {
    if (typeof value==="number") return String(value);
    const raw=String(value??"");
    const safe=/^[\s]*[=+\-@]/.test(raw)?"'"+raw:raw;
    return '"'+safe.replaceAll('"','""')+'"';
  };
  const scale=data.scale??1;
  const numeric=(value:number|null|undefined)=>value==null?"":value/scale;
  const rows:unknown[][]=[["Gráfico",data.title],["Período",data.period],["Generado",generated],["Filtros",data.filters?.join(" · ")],[],
    ["Categoría",data.metric,...(data.comparison?[data.comparison]:[])],
    ...data.rows.map(row=>[row.label,numeric(row.value),...(data.comparison?[numeric(row.comparison)]:[])])];
  if(data.additive!==false&&data.rows.some(row=>row.value!==null)) rows.push(["Total disponible",
    numeric(data.rows.reduce((sum,row)=>sum+(row.value??0),0)),
    ...(data.comparison?[data.rows.some(row=>row.comparison!=null)?numeric(data.rows.reduce((sum,row)=>sum+(row.comparison??0),0)):""]:[])]);
  return rows.map(row=>row.map(cell).join(",")).join("\r\n");
}

const xml=(value:string)=>value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g,"").replace(/[<>&"']/g,
  character=>({"<":"&lt;",">":"&gt;","&":"&amp;",'"':"&quot;","'":"&apos;"}[character]!));

export async function chartWorkbook(datasets:ChartDataset[],generated:string) {
  return tableWorkbook(datasets.map(data=>{
    const scale=data.scale??1;
    const rows:SpreadsheetRow[]=[["Gráfico",data.title],["Período",data.period],["Generado",generated],["Filtros",data.filters?.join(" · ")],[],
      ["Categoría",data.metric,...(data.comparison?[data.comparison]:[])],
      ...data.rows.map(row=>[row.label,row.value==null?null:row.value/scale,...(data.comparison?[row.comparison==null?null:row.comparison/scale]:[])])];
    if(data.additive!==false&&data.rows.some(row=>row.value!==null))rows.push(["Total disponible",data.rows.reduce((sum,row)=>sum+(row.value??0),0)/scale]);
    return {title:data.title,rows};
  }));
}

type SpreadsheetRow=(string|number|null|undefined)[];
export async function tableWorkbook(datasets:{title:string;rows:SpreadsheetRow[]}[]) {
  const {zipSync,strToU8}=await import("fflate");
  const declaration='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const sheetNS="http://schemas.openxmlformats.org/spreadsheetml/2006/main";
  const packageNS="http://schemas.openxmlformats.org/package/2006";
  const officeNS="http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const files:Record<string,Uint8Array>={};
  const put=(path:string,body:string)=>{files[path]=strToU8(declaration+body);};
  for(const [index,data] of datasets.entries()){
    put(`xl/worksheets/sheet${index+1}.xml`,`<worksheet xmlns="${sheetNS}"><cols><col min="1" max="1" width="36" customWidth="1"/><col min="2" max="4" width="24" customWidth="1"/></cols><sheetData>${data.rows.map((row,r)=>
      `<row r="${r+1}">${row.map((value,c)=>{
        let column="",position=c+1;
        while(position>0){position--;column=String.fromCharCode(65+position%26)+column;position=Math.floor(position/26);}
        const ref=column+(r+1);
        return value==null?"":typeof value==="number"?`<c r="${ref}"><v>${value}</v></c>`:
          `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xml(value)}</t></is></c>`;
      }).join("")}</row>`).join("")}</sheetData></worksheet>`);
  }
  const sheetEntries=datasets.map((data,index)=>{
    const name=data.title.replace(/[\\/\[\]:*?']/g," ").trim().slice(0,26)||"Datos";
    return `<sheet name="${xml(`${index+1} ${name}`)}" sheetId="${index+1}" r:id="rId${index+1}"/>`;
  }).join("");
  put("xl/workbook.xml",`<workbook xmlns="${sheetNS}" xmlns:r="${officeNS}"><sheets>${sheetEntries}</sheets></workbook>`);
  put("xl/_rels/workbook.xml.rels",`<Relationships xmlns="${packageNS}/relationships">${datasets.map((_,index)=>
    `<Relationship Id="rId${index+1}" Type="${officeNS}/worksheet" Target="worksheets/sheet${index+1}.xml"/>`).join("")}</Relationships>`);
  put("_rels/.rels",`<Relationships xmlns="${packageNS}/relationships"><Relationship Id="rId1" Type="${officeNS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  put("[Content_Types].xml",`<Types xmlns="${packageNS}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>
    <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${datasets.map((_,index)=>
      `<Override PartName="/xl/worksheets/sheet${index+1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`);
  return zipSync(files,{level:6});
}

export function downloadChartFile(blob:Blob,name:string) {
  const url=URL.createObjectURL(blob);
  const link=document.createElement("a");
  link.href=url;
  link.download=name;
  link.click();
  setTimeout(()=>URL.revokeObjectURL(url),30_000);
}

export function chartSvg(container:HTMLElement,data:ChartDataset,generated:string) {
  const source=container.querySelector("svg.recharts-surface");
  if (!(source instanceof SVGSVGElement)) throw new Error("No hay un gráfico visible para exportar.");
  const clone=source.cloneNode(true) as SVGSVGElement;
  const originals=[source,...source.querySelectorAll("*")];
  const copies=[clone,...clone.querySelectorAll("*")];
  const styles=["fill","fill-opacity","stroke","stroke-width","stroke-opacity","stop-color","stop-opacity","font-family","font-size","font-weight","opacity"];
  for(const [index,node] of originals.entries()) {
    const computed=getComputedStyle(node);
    const copy=copies[index] as SVGElement;
    for(const property of styles) {
      const value=computed.getPropertyValue(property);
      copy.style.setProperty(property,value.replace(/url\(["']?[^#)]*#([^"')]+)["']?\)/g,"url(#$1)"));
    }
  }
  const box=source.getBoundingClientRect();
  const header=102;
  const height=Math.ceil(box.height)+header;
  const width=Math.ceil(box.width);
  const ns="http://www.w3.org/2000/svg";
  const svg=document.createElementNS(ns,"svg");
  svg.setAttribute("width",String(width));
  svg.setAttribute("height",String(height));
  svg.setAttribute("viewBox",`0 0 ${width} ${height}`);
  const background=document.createElementNS(ns,"rect");
  background.setAttribute("width","100%");
  background.setAttribute("height","100%");
  background.setAttribute("fill",getComputedStyle(container).colorScheme.includes("dark")?"#18181b":"#fff");
  svg.append(background);
  const metadata=document.createElementNS(ns,"desc");
  metadata.textContent=chartCsv(data,generated);
  svg.append(metadata);
  function label(value:string,y:number,size:number) {
    const text=document.createElementNS(ns,"text");
    text.textContent=value;
    text.setAttribute("x","12");
    text.setAttribute("y",String(y));
    text.setAttribute("font-size",String(size));
    text.setAttribute("font-family","Inter, sans-serif");
    text.setAttribute("fill",getComputedStyle(container).color);
    svg.append(text);
  }
  label(data.title,20,15);
  label([data.period,data.metric,data.comparison].filter(Boolean).join(" · "),41,10);
  label(data.filters?.join(" · ")??"",59,10);
  label(generated,77,10);
  clone.querySelectorAll(".recharts-brush,.recharts-tooltip-cursor").forEach(node=>node.remove());
  clone.setAttribute("y",String(header));
  svg.append(clone);
  return new Blob([new XMLSerializer().serializeToString(svg)],{type:"image/svg+xml;charset=utf-8"});
}

export async function chartPng(svg:Blob) {
  const url=URL.createObjectURL(svg);
  try {
    const picture=new Image();
    picture.src=url;
    await picture.decode();
    const canvas=document.createElement("canvas");
    canvas.width=picture.naturalWidth*3;
    canvas.height=picture.naturalHeight*3;
    const context=canvas.getContext("2d");
    if(!context) throw new Error("Canvas no disponible.");
    context.drawImage(picture,0,0,canvas.width,canvas.height);
    return await new Promise<Blob>((resolve,reject)=>canvas.toBlob(value=>value?resolve(value):reject(new Error("PNG no disponible.")),"image/png"));
  } finally { URL.revokeObjectURL(url); }
}

export async function exportChartPresentation(datasets:ChartDataset[],filename:string,image?:Blob) {
  const {default:PptxGenJS}=await import("pptxgenjs");
  const deck=new PptxGenJS();
  deck.layout="LAYOUT_WIDE";
  deck.title="EVA · Ventas General";
  const generated=new Date().toLocaleString();
  for(const [index,data] of datasets.entries()) {
    const slide=deck.addSlide();
    slide.background={color:"FFFFFF"};
    slide.addText(data.title,{x:.55,y:.28,w:12.2,h:.45,fontFace:"Inter",bold:true,fontSize:23,color:"172033"});
    slide.addText([data.period,data.metric,generated].filter(Boolean).join(" · "),{x:.55,y:.86,w:12.2,h:.35,fontSize:11,color:"475569"});
    const filters=data.filters?.join(" · ");
    if(filters) slide.addText(filters,{x:.55,y:1.25,w:12.2,h:.42,fontSize:10,color:"475569",fit:"shrink"});
    if(index===0&&image) {
      const imageData=await new Promise<string>((resolve,reject)=>{
        const reader=new FileReader();
        reader.onload=()=>resolve(String(reader.result));
        reader.onerror=reject;
        reader.readAsDataURL(image);
      });
      const picture=new Image();
      picture.src=imageData;
      await picture.decode();
      const ratio=Math.min(12.2/picture.naturalWidth,4.85/picture.naturalHeight);
      const w=picture.naturalWidth*ratio,h=picture.naturalHeight*ratio;
      slide.addImage({data:imageData,x:.55+(12.2-w)/2,y:1.82,w,h});
    } else {
      const verified=data.rows.filter(row=>row.value!==null);
      const visible=verified.length>35?verified.slice(0,35):verified;
      if(visible.length) {
        const scale=data.scale??1;
        const chartData=[{name:data.metric,labels:visible.map(row=>row.label),values:visible.map(row=>row.value!/scale)}];
        if(data.comparison&&visible.every(row=>row.comparison!=null))chartData.push({
          name:data.comparison,labels:visible.map(row=>row.label),values:visible.map(row=>row.comparison!/scale),
        });
        slide.addChart(deck.ChartType.bar,chartData,{x:.55,y:1.82,w:12.2,h:4.65,barDir:"col",
          showLegend:chartData.length>1,chartColors:["2563EB","7C3AED"],catAxisLabelRotate:visible.length>12?45:0,
          catAxisLabelFontSize:8,valAxisLabelFontSize:9});
        if(visible.length!==data.rows.length||chartData.length===1&&data.comparison)slide.addText(
          "Visualización parcial. Datos de la selección en las notas de la diapositiva.",
          {x:.55,y:6.58,w:12.2,h:.25,fontSize:9,color:"475569"});
      }
    }
    slide.addNotes(chartCsv(data,generated));
  }
  await deck.writeFile({fileName:filename+".pptx",compression:true});
}

export async function exportChartPdf(datasets:ChartDataset[], filename:string, image?:Blob, printWindow?:Window) {
  const [{jsPDF},{default:autoTable}]=await Promise.all([import("jspdf"),import("jspdf-autotable")]);
  const pdf=new jsPDF({orientation:"landscape"});
  const generated=new Date().toLocaleString();
  for (const [index,data] of datasets.entries()) {
    if(index) pdf.addPage();
    pdf.setFontSize(16);
    pdf.text(data.title,14,17);
    pdf.setFontSize(9);
    pdf.text([data.period,generated,data.filters?.join(" · ")].filter(Boolean).join(" | "),14,24,{maxWidth:265});
    let startY=36;
    if(index===0&&image) {
      const bytes=new Uint8Array(await image.arrayBuffer());
      const size=pdf.getImageProperties(bytes);
      const factor=Math.min(258/size.width,85/size.height);
      pdf.addImage(bytes,"PNG",14,32,size.width*factor,size.height*factor);
      startY+=size.height*factor;
    } else {
      const plot=data.rows.filter(row=>row.value!==null).slice(0,12);
      if(plot.length){
        const peak=Math.max(1,...plot.map(row=>Math.abs(row.value!)));
        pdf.setFontSize(8);
        pdf.text(plot.length<data.rows.length?"Vista de valores disponibles (hasta 12). Datos en la tabla.":data.metric,14,35);
        for(const [position,row] of plot.entries()){
          const y=41+position*5;
          const maxWidth=150;
          const width=Math.abs(row.value!)/peak*maxWidth;
          pdf.text(row.label.slice(0,30),14,y+2.7);
          pdf.setFillColor(...(row.value!<0?[190,24,93]:[37,99,235]) as [number,number,number]);
          if(width>0)pdf.rect(74,y,width,3,"F");
          pdf.text(data.format(row.value!),230,y+2.7);
        }
        startY=45+plot.length*5;
      }
    }
    const totals=data.additive!==false&&data.rows.some(row=>row.value!==null)
      ? [["Total disponible",data.format(data.rows.reduce((sum,row)=>sum+(row.value??0),0)),...(data.comparison?[""]:[])]]:undefined;
    autoTable(pdf,{startY,head:[["Categoría",data.metric,...(data.comparison?[data.comparison]:[])]],foot:totals,showFoot:"lastPage",
      body:data.rows.map(row=>[row.label,row.value==null?"—":data.format(row.value),...(data.comparison?[row.comparison==null?"—":data.format(row.comparison)]:[])]),
      theme:"striped",styles:{fontSize:9},headStyles:{fillColor:[39,39,42]}});
  }
  if(printWindow) {
    pdf.autoPrint();
    const url=URL.createObjectURL(pdf.output("blob"));
    printWindow.location.replace(url);
    setTimeout(()=>URL.revokeObjectURL(url),60_000);
  } else pdf.save(filename+".pdf");
}
