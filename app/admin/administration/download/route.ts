import { createReadStream,statSync } from "node:fs";
import { Readable } from "node:stream";
import { readAdminSession } from "@/app/admin/session";
import { inventorySpreadsheet } from "@/lib/inventory-spreadsheet";
import { authorizedBackupPath,employees } from "@/lib/workspace-administration";
import { adminAuditRows,reconciliationIssues } from "@/lib/workspace-admin-read";
import { administrativeAudit } from "@/lib/workspace-policy.mjs";
import { displayTimestamp } from "@/lib/date-format";

export async function GET(request:Request) {
  const actor=await readAdminSession();
  if(actor?.role!=="Owner / Super Admin")return new Response(null,{status:403});
  const query=new URL(request.url).searchParams;
  const id=query.get("backup");
  if(id) {
    const path=authorizedBackupPath(id);
    if(!path)return new Response(null,{status:404});
    let size:number;
    try {size=statSync(path).size;} catch {return new Response(null,{status:404});}
    administrativeAudit(actor.id,"Security","Download database backup",id,null,null);
    return new Response(Readable.toWeb(createReadStream(path)) as ReadableStream<Uint8Array>,{headers:{
      "Content-Type":"application/vnd.sqlite3","Content-Disposition":`attachment; filename="ipro-backup-${id}.sqlite"`,
      "Cache-Control":"private, no-store","Content-Length":String(size),
    }});
  }
  const type=query.get("type");
  const rows=type==="audit"?[
    ["Date & Time","Employee","Module","Action","Reference","Previous Value","Updated Value","Reason"],
    ...adminAuditRows().map((row)=>[displayTimestamp(row.time*1000),row.employee,row.module,row.action,row.reference,row.previous,row.updated,row.reason]),
  ]:type==="employees"?[
    ["Employee ID","Name","Contact Number","Email","Role","Primary Location","Status","Last Login"],
    ...employees().map((row)=>[row.id,row.name,row.mobile,row.email,row.role,row.location_id,row.enabled?"Active":"Inactive",row.last_login?displayTimestamp(row.last_login*1000):""]),
  ]:type==="reconciliation"?[
    ["Issue","Record","Details","Source"],...reconciliationIssues().map((row)=>[row.type,row.record,row.detail,row.href]),
  ]:undefined;
  if(!rows)return new Response(null,{status:404});
  return new Response(new Uint8Array(inventorySpreadsheet(rows)),{headers:{
    "Content-Type":"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "Content-Disposition":`attachment; filename="ipro-${type}.xlsx"`,"Cache-Control":"private, no-store",
  }});
}
