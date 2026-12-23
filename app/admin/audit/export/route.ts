import PDFDocument from "pdfkit";
import { readAdminSession } from "../../session";
import { displayDate,displayTimestamp } from "@/lib/date-format";
import { auditCounts,auditNumber,auditPermissions,readPhysicalAudit } from "@/lib/physical-audit";
import { inventorySpreadsheet } from "@/lib/inventory-spreadsheet";

type AuditReport=NonNullable<ReturnType<typeof readPhysicalAudit>>;
const join=(values:string[])=>values.filter(Boolean).join(" · ");
const checklistHead=["Token Number","Brand","Model","Processor","RAM","SSD","RAM Upgradable","Touch","Condition","Issues","Audit Status","Checked By"];
const collator=new Intl.Collator("en-IN",{numeric:true,sensitivity:"base"});
const compare=(a:string,b:string)=>Number(!a)-Number(!b)||collator.compare(a,b);

function checklist(checks:AuditReport["checks"]) {
  return [...checks].sort((a,b)=>compare(a.laptop.condition,b.laptop.condition)||compare(a.laptop.brand,b.laptop.brand)||
    compare(a.laptop.model,b.laptop.model)||collator.compare(a.token,b.token))
    .map(({laptop,status,issues,reviewer_name})=>{
      const model=laptop.series&&!laptop.model.toLowerCase().startsWith(laptop.series.toLowerCase()+" ")
        ?[laptop.series,laptop.model].filter(Boolean).join(" "):laptop.model;
      return {
        background:status==="Yes"?"#e3f5e9":status==="No"?"#fce7e8":undefined,
        cells:[laptop.token,laptop.brand,model,laptop.processor,laptop.ram,laptop.ssd,laptop.ramUpgradable??"",laptop.touch??"",
          laptop.condition,issues.join("\n"),status||"Pending",reviewer_name??""],
      };
    });
}
const correctionHead=["Token","Field","Previous","Updated","Reason","Recorded By","Recorded At"];

function pdf(report:AuditReport,summary:string) {
  const {audit,checks,changes}=report;
  const doc=new PDFDocument({size:"A4",layout:"landscape",margin:32});
  const chunks:Buffer[]=[];
  const complete=new Promise<Buffer>((resolve,reject)=>{
    doc.on("data",(chunk:Buffer)=>chunks.push(chunk));
    doc.on("end",()=>resolve(Buffer.concat(chunks)));
    doc.on("error",reject);
  });
  doc.font("Helvetica-Bold").fontSize(19).fillColor("#172f50").text("iPro Workspace | Physical Audit "+auditNumber(audit.id));
  doc.font("Helvetica").fontSize(10).text(join([displayDate(audit.date),audit.location,audit.author,audit.closed_at?"Completed":"In progress"]));
  doc.text("Checklist captured "+displayTimestamp(audit.created_at*1000));
  doc.text(summary).moveDown(.55);

  function table(head:string[],widths:number[],rows:{cells:string[];background?:string}[]) {
    const width=widths.reduce((total,value)=>total+value,0);
    const left=32;
    const bottom=()=>doc.page.height-32;
    const height=(cells:string[],bold=false)=>{
      doc.font(bold?"Helvetica-Bold":"Helvetica").fontSize(8);
      return Math.max(18,...cells.map((value,index)=>doc.heightOfString(value,{width:widths[index]-10})+9));
    };
    const paint=(cells:string[],y:number,background:string,bold=false)=>{
      const size=height(cells,bold);
      doc.rect(left,y,width,size).fill(background);
      doc.fillColor(bold?"#ffffff":"#233f61");
      let x=left;
      for(const [index,value] of cells.entries()) {
        doc.text(value,x+5,y+4,{width:widths[index]-10,height:size-7});
        x+=widths[index];
      }
      doc.moveTo(left,y+size).lineTo(left+width,y+size).strokeColor("#d9e3ed").stroke();
      return y+size;
    };
    let y=doc.y;
    if(y+height(head,true)+22>bottom()){doc.addPage();y=32;}
    y=paint(head,y,"#285ba6",true);
    for(const row of rows) {
      if(y+height(row.cells)>bottom()) {
        doc.addPage();
        y=paint(head,32,"#285ba6",true);
      }
      y=paint(row.cells,y,row.background??"#ffffff");
    }
    doc.x=left;
    doc.y=y+13;
  }

  table(checklistHead,[42,47,91,72,45,39,57,39,55,168,57,65],checklist(checks));
  if(changes.length) {
    if(doc.y>doc.page.height-85)doc.addPage();
    doc.font("Helvetica-Bold").fillColor("#172f50").fontSize(13).text("Corrections Made During Audit").moveDown(.35);
    table(correctionHead,[70,85,113,113,226,75,95],changes.flatMap((change)=>
      Object.entries(change.after).map(([field,updated])=>({cells:[change.token,field,change.before[field]||"-",updated||"-",
        change.reason,change.actor,displayTimestamp(change.changed_at*1000)]}))));
  }
  doc.end();
  return complete;
}

export async function GET(request:Request) {
  const actor=await readAdminSession();
  if(!actor||!auditPermissions(actor).export)return new Response(null,{status:403});
  const query=new URL(request.url).searchParams;
  const key=query.get("id")??"",format=query.get("format")??"xlsx";
  if(!/^\d+$/.test(key)||!Number.isSafeInteger(Number(key))||!["pdf","xlsx"].includes(format))return new Response(null,{status:400});
  const report=readPhysicalAudit(actor,Number(key));
  if(!report)return new Response(null,{status:404});
  const {audit,checks,changes}=report;
  const counts=auditCounts(checks);
  const summary=`Tokens ${counts.total} | Yes ${counts.yes} | No ${counts.no} | Pending ${counts.pending}`;
  const rows=[
    ["iPro Workspace Physical Audit",auditNumber(audit.id)],
    ["Audit date",displayDate(audit.date),"Location",audit.location,"Started by",audit.author,"Status",audit.closed_at?"Completed":"In progress"],
    [summary],["Checklist captured",displayTimestamp(audit.created_at*1000)],
    checklistHead,
    ...checklist(checks).map(row=>row.cells),
    ...(changes.length?[[],["Corrections Made During Audit"],correctionHead,...changes.flatMap((change)=>
      Object.entries(change.after).map(([field,updated])=>[change.token,field,change.before[field]||"",updated||"",
        change.reason,change.actor,displayTimestamp(change.changed_at*1000)]))]:[]),
  ];
  const bytes=format==="pdf"?await pdf(report,summary):inventorySpreadsheet(rows,{
    name:"Physical Audit",header:5,lastDataRow:checks.length+5,widths:[15,14,27,23,15,13,18,12,15,52,15,21],wrapColumns:[9],
  });
  return new Response(new Uint8Array(bytes),{headers:{
    "Content-Type":format==="pdf"?"application/pdf":"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "Content-Disposition":`attachment; filename="ipro-${auditNumber(audit.id)}-${audit.date}.${format}"`,
    "Cache-Control":"private, no-store",
  }});
}
