import { cleanLaptopRemarks } from "./laptop-remarks.mjs";
import { operationDate } from "./date-format";
import { recordRemarks } from "./record-display";
import { staffDb } from "./staff-db.mjs";
import { transferLocation, transferTable } from "./stock-transfers.mjs";

type Row = {batch:string;sheet:string;row:number;normalized:string};
type Fields = Record<string,string>;
const splitIds = (value:string) => [...new Set((value || "").split(/[,;\n]/).map(id => id.trim().replace(/^(\d+)\.0+$/,"$1")).filter(Boolean))];
const quantity = (value:string) => /^\d+$/.test(value || "") ? Number(value) : null;

export function recordedMoves() {
  if (!transferTable("workspace_import_rows") || !transferTable("workspace_import_batches")) return [];
  const db = staffDb();
  const rows = (db.prepare(`
    SELECT r.batch_id AS batch,r.sheet,r.source_row AS row,r.normalized
    FROM workspace_import_rows r JOIN workspace_import_batches b ON b.id=r.batch_id
    WHERE b.approved_at IS NOT NULL AND (r.sheet IN ('Move','Service Move') OR (r.sheet IN ('INOUT','INOUT - Other') AND r.kind='history'))
    ORDER BY r.batch_id,r.source_row
  `).all() as Row[]).map(row => ({...row,fields:Object.fromEntries(Object.entries(JSON.parse(row.normalized))
    .map(([key,value]) => [key,String(value ?? "").trim()])) as Fields}));
  const transactions = rows.filter(row => /^(stock move|service stock move|service move)$/i.test(row.fields["IN / OUT"] || row.fields.Action || "") &&
    !/void|cancel|revers/i.test(row.fields.Status || ""));
  const byReference = new Map(transactions.map(row => [row.batch+":"+row.fields.Reference,row]));
  const existing = transferTable("workspace_transfers") ? new Set((db.prepare("SELECT id FROM workspace_transfers").all() as {id:number}[]).map(row => row.id)) : new Set<number>();
  const groups = new Map<string,typeof rows>();
  for (const row of rows.filter(row => row.sheet === "Move" || row.sheet === "Service Move")) {
    const key = row.batch+":"+(row.fields["Move Ref"] || row.fields["Service Move Ref"] || row.row);
    const lines = groups.get(key) ?? [];
    lines.push(row);
    groups.set(key,lines);
  }
  for (const row of transactions) {
    const key = row.batch+":"+(row.fields.Reference || row.row);
    if (!groups.has(key)) groups.set(key,[row]);
  }
  return [...groups].flatMap(([key,lines]) => {
    const first = lines[0];
    if (lines.some(line => existing.has(Number(line.fields["Workspace Move No. (after posting)"])))) return [];
    const transaction = byReference.get(key);
    const detail = first.fields;
    const data = transaction?.fields ?? detail;
    const stockIds = splitIds(data["Token NO."] || data["Token No."] || data["Product ID"]);
    const items = lines.flatMap(({fields},index) => {
      const originalIds = splitIds(fields["Token / Product ID"] || fields["Laptop Token"]);
      const ids = lines.length === 1 && stockIds.length ? stockIds : originalIds;
      const category = fields.Category || data.Category || "";
      return (ids.length ? ids : [""]).map((reference,position) => {
        const laptop = category.toLowerCase() === "laptop" || Boolean(data["Token NO."] || data["Token No."] || fields["Laptop Token"]);
        return {line:`${index}:${position}`,reference,category,kind:laptop ? "laptop" : "quantity",
          fields:lines.length===1 ? {...data,...fields} : fields,
          name:fields["Model / Product"] || [fields.Brand || data.Brand,fields.Model || data.Model].filter(Boolean).join(" "),
          quantity:ids.length > 1 ? laptop ? 1 : null : quantity(fields["Quantity Sent"] || data.Quantity) ?? (laptop && reference ? 1 : null),
          faulty:/^faulty$/i.test(fields["Stock Type"] || "")};
      });
    }).filter(item => item.reference || item.name || item.category);
    const source = data["From Location"] || detail.From || detail["From / Current Location"] || "";
    const destination = data["To Location"] || detail.To || detail["To (cross-location only)"] || "";
    const purpose=data["IN / OUT"] || data.Action || (first.sheet === "Service Move" ? destination && destination !== source ? "Service Stock Move" : "Service Move" : "Stock Move");
    const laptopMove=items.some(item=>item.kind==="laptop")||/^service/i.test(purpose);
    const remarks=recordRemarks(data.Remarks || detail["Remarks / Discrepancy"] || detail.Remarks);
    const issues=recordRemarks(detail["Reported Issue(s)"]);
    return [{key:`record-${encodeURIComponent(first.batch)}-${first.row}-${first.sheet === "Service Move" ? "service" : first.sheet === "Move" ? "move" : first.sheet === "INOUT" ? "laptops" : "products"}`,
      reference:detail["Move Ref"] || detail["Service Move Ref"] || data.Reference || `MOVE-${first.row}`,date:operationDate(data.Date || detail["Dispatch Date"] || detail["Move Date"]),
      source:transferLocation(source) || source,destination:transferLocation(destination) || destination,
      purpose,items,notes:laptopMove?cleanLaptopRemarks(remarks,true):remarks,
      issues:laptopMove?cleanLaptopRemarks(issues,!/^service/i.test(purpose)):issues,
      sentThrough:detail["Sent Through"],carrier:detail["Carrier Name"],receivedDate:detail["Received Date"] || "",
      receivedBy:detail["Received By"],edit:transaction && {batch:transaction.batch,sheet:transaction.sheet,row:transaction.row}}];
  });
}

export type RecordedMove = ReturnType<typeof recordedMoves>[number];
