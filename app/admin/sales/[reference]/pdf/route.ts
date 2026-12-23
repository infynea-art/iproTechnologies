import { canViewSaleDocument } from "@/lib/workspace-sales.mjs";
import { canViewFullWorkspace,hasWorkspacePermission } from "@/lib/workspace-policy.mjs";
import { operationNumber } from "@/lib/operation-references";
import { findRecordedSale, recordedSales } from "@/lib/recorded-sales";
import { saleDisplayReference } from "@/lib/sales-history";
import { recordedBill } from "../recorded-bill";
import PDFDocument from "pdfkit";
import { readAdminSession } from "@/app/admin/session";
import { billData, saleRecord, type SaleBill } from "../sale-record";

const number = new Intl.NumberFormat("en-IN",{minimumFractionDigits:2,maximumFractionDigits:2});

function renderBill(bill: SaleBill) {
  const doc = new PDFDocument({size:"A4",layout:"portrait",margin:39,info:{Title:`Bill Of Supply ${bill.number}`,Author:bill.business}});
  function paintPage() {
    doc.save().rect(0,0,doc.page.width,doc.page.height).fill("#fff").restore();
  }
  paintPage();
  doc.on("pageAdded",paintPage);
  const chunks: Buffer[] = [];
  const complete = new Promise<Buffer>((resolve,reject) => {
    doc.on("data",(data:Buffer) => chunks.push(data));
    doc.on("end",() => resolve(Buffer.concat(chunks)));
    doc.on("error",reject);
  });
  const left = doc.page.margins.left;
  const width = doc.page.width-left-doc.page.margins.right;
  const pageEnd = () => doc.page.height-doc.page.margins.bottom;
  const normal = () => doc.font("Times-Roman").fontSize(9.5).fillColor("#202020");
  const strong = () => doc.font("Times-Bold").fontSize(9.5).fillColor("#171717");
  function space(height:number) {
    if (doc.y+height > pageEnd()) doc.addPage();
  }
  function money(amount:number,right:number,y:number,emphasis:boolean) {
    const value = number.format(amount/100);
    (emphasis ? strong : normal)();
    const x = right-doc.widthOfString(value)-5.8;
    doc.save().translate(x,y+2).lineWidth(.62).strokeColor("#171717")
      .moveTo(0,.5).lineTo(4.7,.5).moveTo(0,2.2).lineTo(4.7,2.2)
      .moveTo(.1,.5).bezierCurveTo(4.5,.4,4.4,4,.2,4).lineTo(3.7,7.2).stroke().restore();
    doc.text(value,x+5.8,y,{lineBreak:false});
  }
  if (bill.paid) {
    doc.save().rotate(-45,{origin:[25,25]}).rect(-17,17,84,17).fill("#58c970");
    doc.font("Helvetica-Bold").fontSize(10).fillColor("#fff").text("Paid",-8,22,{width:66,align:"center",lineBreak:false});
    doc.restore();
  }
  const startY = 51;
  const midpoint = left+width/2;
  strong().fontSize(10.5).text(bill.business,left,startY,{width:width*.53});
  normal().text([bill.gstin && `GSTIN ${bill.gstin}`,bill.address,bill.email,bill.contact,bill.website,bill.registration].filter(Boolean).join("\n"),{width:width*.53,lineGap:2});
  const businessEnd = doc.y;
  strong().fontSize(28).fillColor("#080808").text("Bill Of Supply",midpoint,startY+3,{width:width/2,align:"right"});
  strong().text(`# ${bill.number}`,midpoint,doc.y+5,{width:width/2,align:"right"});
  if (bill.outstanding !== null) strong().fontSize(8).text("Balance Due",midpoint,doc.y+19,{width:width/2,align:"right"});
  const balanceY = doc.y+4;
  if (bill.outstanding !== null) money(bill.outstanding,left+width,balanceY,true);
  const partyTop = Math.max(businessEnd,balanceY+12)+32;
  normal().fontSize(10).text("Bill To",left,partyTop+9,{width:width*.5});
  strong().fillColor("#306bc5").text([bill.customer,bill.phone].filter(Boolean).join(" "),{width:width*.51});
  if (bill.customerLocation) normal().text(bill.customerLocation,left,doc.y,{width:width*.51});
  const buyerEnd = doc.y;
  for (const [label,value,offset] of [["Bill Date :",bill.date,0],["Terms :",bill.methods,20]] as const) {
    normal().text(label,midpoint,partyTop+offset,{width:width*.28,align:"right"});
    normal().text(value,left+width*.81,partyTop+offset,{width:width*.19,align:"right"});
  }
  doc.y = Math.max(doc.y,buyerEnd)+15;
  const columns = [.065,.59,.08,.115,.15].map((fraction)=>fraction*width);
  const headers = ["#","Item & Description","Qty","Rate","Amount"];
  const positions = columns.map((_,index) => left+columns.slice(0,index).reduce((sum,value)=>sum+value,0));
  function tableHeading() {
    const y = doc.y;
    doc.rect(left,y,width,22).fill("#383838");
    headers.forEach((text,index) => strong().fillColor("#fff").text(text,positions[index]+6,y+7,{width:columns[index]-12,align:index>1?"right":"left",lineBreak:false}));
    doc.y = y+22;
  }
  tableHeading();
  bill.lines.forEach((item,index) => {
    const details = item.description.join(" | ");
    const descriptionWidth = columns[1]-12;
    const titleHeight = strong().heightOfString(item.name,{width:descriptionWidth});
    const detailHeight = details ? normal().fontSize(8.4).heightOfString(details,{width:descriptionWidth,lineGap:2}) : 0;
    const height = Math.max(33,titleHeight+detailHeight+16);
    if (doc.y+height > pageEnd()) {
      doc.addPage();
      tableHeading();
    }
    const y = doc.y;
    normal().text(String(index+1),positions[0]+6,y+7,{width:columns[0]-12,lineBreak:false});
    strong().text(item.name,positions[1]+6,y+7,{width:descriptionWidth});
    if (details) normal().fontSize(8.4).text(details,{width:descriptionWidth,lineGap:2});
    const amount = item.amount === undefined && item.quantity !== null && item.unit_price !== null ? item.quantity*item.unit_price : item.amount;
    [item.quantity === null ? "" : number.format(item.quantity),item.unit_price === null ? "" : number.format(item.unit_price/100),
      amount == null ? "" : number.format(amount/100)].forEach((value,column) => {
      const i=column+2;
      normal().text(value,positions[i]+6,y+7,{width:columns[i]-12,align:"right",lineBreak:false});
      if (i===2 && value) normal().fontSize(8).text("pcs",positions[i]+6,y+18,{width:columns[i]-12,align:"right",lineBreak:false});
    });
    doc.y=y+height;
  });
  space(bill.totals.length*22+32);
  doc.moveTo(left,doc.y).lineTo(left+width,doc.y).lineWidth(.45).strokeColor("#999").stroke();
  const totalsTop = doc.y;
  if (bill.quantity !== null) normal().text(`Items in Total ${number.format(bill.quantity)}`,left+2,totalsTop+8,{width:width*.49,lineBreak:false});
  doc.y = totalsTop;
  bill.totals.forEach(({label,amount,strong:emphasis}) => {
    const y=doc.y;
    if (emphasis) doc.rect(midpoint,y,width/2,22).fill("#f2f1f1");
    (emphasis ? strong() : normal()).text(label,midpoint,y+7,{width:width*.31,align:"right",lineBreak:false});
    money(amount,left+width-6,y+7,Boolean(emphasis));
    doc.y=y+22;
  });
  if (bill.words) {
    const wordsY=doc.y+10;
    normal().text("Total In Words:",midpoint,wordsY,{width:width*.24,align:"right"});
    doc.font("Times-BoldItalic").fontSize(9.5).text(bill.words,left+width*.76,wordsY,{width:width*.24,lineGap:2});
    doc.y+=29;
  }
  for (const section of bill.sections) {
    const height = normal().fontSize(8.7).heightOfString(section.text,{width,lineGap:2.7});
    space(Math.min(height+(section.title ? 27 : 12),75));
    if (section.title) normal().fontSize(10).text(section.title,left,doc.y,{width});
    if (section.title) doc.moveDown(.45);
    normal().fontSize(8.7).text(section.text.replaceAll("₹","INR "),left,doc.y,{width,lineGap:2.7});
    doc.y+=section.title ? 15 : 12;
  }
  if (bill.signature) {
    space(26);
    doc.y+=7;
    const signatureY=doc.y;
    normal().fontSize(10).text(bill.signature,left,signatureY,{lineBreak:false});
    const start=left+doc.widthOfString(bill.signature)+5;
    doc.moveTo(start,signatureY+9).lineTo(start+150,signatureY+9).lineWidth(.6).strokeColor("#222").stroke();
  }
  doc.end();
  return complete;
}

export async function GET(_:Request,{params}:RouteContext<"/admin/sales/[reference]/pdf">) {
  const owner = await readAdminSession();
  if (!owner||!hasWorkspacePermission(owner,"Sales","Export")) return new Response(null,{status:401});
  const {reference} = await params;
  const record = /^\d+$/.test(reference) ? saleRecord(Number(reference)) : undefined;
  const sales = reference.startsWith("record-")&&canViewFullWorkspace(owner) ? recordedSales() : [];
  const saved = sales[findRecordedSale(sales,reference)];
  const name = saleDisplayReference(saved?.href ?? `/admin/sales/${reference}`);
  const bill = record && canViewSaleDocument(owner,record.sale) && !record.voided && !record.imported ? {...billData(record,owner.business),number:name || operationNumber("Sale",record.id)} :
    saved ? recordedBill(saved,owner.business,name) : undefined;
  if (!bill) return new Response(null,{status:404});
  const data = await renderBill(bill);
  const filename = bill.number.replace(/[^A-Za-z0-9-]/g,"");
  return new Response(new Uint8Array(data),{
    headers:{"Content-Type":"application/pdf","Content-Disposition":`attachment; filename="${filename}.pdf"`,"Cache-Control":"private, no-store"},
  });
}
