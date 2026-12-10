import PDFDocument from "pdfkit";
import { readAdminSession } from "@/app/admin/session";
import { displayDate } from "@/lib/date-format";
import { inventorySpreadsheet } from "@/lib/inventory-spreadsheet";
import { reportQuery,reportCell } from "@/lib/reports/report-data";
import { resolveReport } from "@/lib/reports/saved";
import type { ReportValue } from "@/lib/reports/types";

type ExportCell=string|number;
function renderPDF(title:string,period:string,rows:ExportCell[][]) {
  const columns=rows[0].length;
  const width=Math.max(841,columns*83+56);
  const doc=new PDFDocument({size:[width,595],margin:28});
  const chunks:Buffer[]=[];
  const complete=new Promise<Buffer>((resolve,reject)=>{
    doc.on("data",(chunk:Buffer)=>chunks.push(chunk));
    doc.on("end",()=>resolve(Buffer.concat(chunks)));
    doc.on("error",reject);
  });
  const columnWidth=(width-56)/columns;
  const fontSize=columns>12?8:9;
  const contentWidth=columnWidth-8;
  const rowHeight=(values:ExportCell[])=>Math.min(175,Math.max(23,...values.map((value)=>doc.heightOfString(String(value),{width:contentWidth})+8)));
  function paint(values:ExportCell[],y:number,bold=false) {
    doc.font(bold?"Helvetica-Bold":"Helvetica").fontSize(fontSize);
    const height=rowHeight(values);
    if(bold)doc.rect(28,y,width-56,height).fill("#eaf0f7");
    doc.fillColor("#1b2e46");
    values.forEach((value,index)=>doc.text(String(value),32+index*columnWidth,y+4,{width:contentWidth,height:height-8,ellipsis:true}));
    doc.moveTo(28,y+height).lineTo(width-28,y+height).strokeColor("#d9e0e8").stroke();
    return y+height;
  }
  doc.font("Helvetica-Bold").fontSize(19).text(title);
  if(period)doc.font("Helvetica").fontSize(10).text(period);
  doc.moveDown();
  let y=paint(rows[0],doc.y,true);
  for(const [index,row] of rows.slice(1).entries()) {
    if(y+rowHeight(row)>doc.page.height-28) {
      doc.addPage();
      y=paint(rows[0],28,true);
    }
    y=paint(row,y,index===rows.length-2);
  }
  doc.end();
  return complete;
}

function csvCell(cell:ExportCell) {
  const value=typeof cell==="string"&&/^\s*[=+\-@]/.test(cell)?"'"+cell:String(cell);
  return '"'+value.replace(/"/g,'""')+'"';
}

export async function GET(request:Request) {
  const actor=await readAdminSession();
  if(actor?.role!=="Owner / Super Admin")return new Response(null,{status:403});
  const params=new URL(request.url).searchParams;
  const report=resolveReport(reportQuery(params));
  if(!report)return new Response(null,{status:404});
  const format=params.get("format");
  if(!["excel","csv","pdf"].includes(format??""))return new Response(null,{status:400});
  const period=[report.period.from,report.period.to].filter(Boolean).map(displayDate).join(" to ");
  const columns=report.viewColumns;
  const rows=[
    columns.map(({label,money})=>money?label+" (INR)":label),
    ...report.rows.map((row)=>columns.map((column)=>{
      const value=row[column.key] as ReportValue;
      return typeof value==="number"?(column.money?value/100:value):reportCell(value,column);
    })),
    columns.map((column,index)=>{
      const total=report.totals[column.key];
      return total!==undefined?(column.money?total/100:total):index===0?"Grand Totals":"";
    }),
  ];
  const contentTypes={pdf:"application/pdf",csv:"text/csv; charset=utf-8",excel:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"};
  const key=format as keyof typeof contentTypes;
  const data=key==="pdf"?await renderPDF(report.title,period,rows):key==="csv"
    ?Buffer.from("\uFEFF"+rows.map((row)=>row.map(csvCell).join(",")).join("\r\n"))
    :inventorySpreadsheet([[report.title],[period],[],...rows]);
  const filename=`report-${report.section.id}-${report.id}.${key==="excel"?"xlsx":key}`;
  return new Response(new Uint8Array(data),{headers:{
    "Content-Type":contentTypes[key],"Content-Disposition":`attachment; filename="${filename}"`,"Cache-Control":"private, no-store",
  }});
}
