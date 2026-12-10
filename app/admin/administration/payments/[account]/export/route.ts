import { canAccessLedger } from "@/lib/payment-ledger-access";
import { accountLedgerRows } from "@/lib/account-ledger";
import PDFDocument from "pdfkit";
import { readAdminSession } from "@/app/admin/session";
import { displayDate } from "@/lib/date-format";
import { inventorySpreadsheet } from "@/lib/inventory-spreadsheet";
import { accountStatement,financeEntries,statementPeriod } from "@/lib/workspace-finance";
import { salePaymentAccounts } from "@/lib/workspace-sales.mjs";
import { accountLabel } from "../../statement-utils";

function renderPDF(title:string,period:string,rows:(number|string)[][]) {
  const doc=new PDFDocument({size:"A4",layout:"landscape",margin:34});
  const chunks:Buffer[]=[];
  const complete=new Promise<Buffer>((resolve,reject)=>{
    doc.on("data",(chunk:Buffer)=>chunks.push(chunk));
    doc.on("end",()=>resolve(Buffer.concat(chunks)));
    doc.on("error",reject);
  });
  const widths=[38,70,110,252,80,80,100];
  const start=34,available=widths.reduce((total,width)=>total+width,0);
  const cash=new Intl.NumberFormat("en-IN",{minimumFractionDigits:2,maximumFractionDigits:2});
  const paint=(row:(number|string)[],y:number,head=false)=>{
    doc.font(head?"Helvetica-Bold":"Helvetica").fontSize(9);
    const values=row.map((value,index)=>typeof value==="number"&&index>=4?cash.format(value):String(value));
    const height=Math.max(24,...values.map((value,index)=>doc.heightOfString(value,{width:widths[index]-10})+10));
    if(head)doc.rect(start,y,available,height).fill("#eaf0f7");
    doc.fillColor("#1b2e46");
    let x=start;
    for(const [index,value] of values.entries()) {
      doc.text(value,x+5,y+5,{width:widths[index]-10,align:index>=4?"right":"left"});
      x+=widths[index];
    }
    doc.moveTo(start,y+height).lineTo(start+available,y+height).strokeColor("#d9e0e8").stroke();
    return y+height;
  };
  doc.font("Helvetica-Bold").fontSize(19).text(title);
  doc.font("Helvetica").fontSize(10).text(period+" · INR").moveDown();
  let y=paint(rows[0],doc.y,true);
  for(const row of rows.slice(1)) {
    const height=Math.max(24,...row.map((text,index)=>doc.heightOfString(String(text),{width:widths[index]-10})+10));
    if(y+height>doc.page.height-34) {
      doc.addPage();
      y=paint(rows[0],34,true);
    }
    y=paint(row,y);
  }
  doc.end();
  return complete;
}

export async function GET(request:Request,{params}:RouteContext<"/admin/administration/payments/[account]/export">) {
  const owner=await readAdminSession();
  if(!owner)return new Response(null,{status:403});
  const {account:identifier}=await params;
  if(!/^-?\d+$/.test(identifier))return new Response(null,{status:404});
  const account=salePaymentAccounts(true).find(({id})=>id===Number(identifier));
  if(!account||!canAccessLedger(owner,account))return new Response(null,{status:404});
  const q=new URL(request.url).searchParams;
  const period=statementPeriod(q.get("month")??"",q.get("year")??"",q.get("from")??"",q.get("to")??"");
  const statement=accountStatement(financeEntries(),account.id,period.from,period.to);
  const title=accountLabel(account)+" Statement";
  const span=displayDate(period.from)+" to "+displayDate(period.to);
  const authors=new Map(accountLedgerRows().map((row)=>[row.id,row.author]));
  const rows=[
    ["S.NO","Date","Transaction","Name / Description","Amount IN","Amount OUT","Balance"],
    ["",displayDate(period.from),"Opening Balance","","","",statement.opening/100],
    ...statement.rows.map((row)=>[row.index,displayDate(row.date),row.label,
      [row.party,row.description,row.reference,authors.get(row.key)].filter(Boolean).join(" · "),row.inAmount/100,row.outAmount/100,row.balance/100]),
    ["","","Statement Totals","",statement.incoming/100,statement.outgoing/100,statement.balance/100],
  ];
  const pdf=q.get("format")==="pdf";
  const filename=`account-${account.id}-${period.from}-${period.to}.${pdf?"pdf":"xlsx"}`;
  const data=pdf?await renderPDF(title,span,rows):inventorySpreadsheet([[title],[span],[],...rows]);
  return new Response(new Uint8Array(data),{headers:{
    "Content-Type":pdf?"application/pdf":"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "Content-Disposition":`attachment; filename="${filename}"`,"Cache-Control":"private, no-store",
  }});
}
