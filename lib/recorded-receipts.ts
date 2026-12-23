import { operationDate } from "./date-format";
import { recordRemarks } from "./record-display";
import { staffDb } from "./staff-db.mjs";
import { transferLocation, transferTable } from "./stock-transfers.mjs";

type Fields = Record<string,string>;
type Source = {batch:string;sheet:string;row:number;normalized:string};
const clean = (value:unknown) => String(value ?? "").trim();
const ids = (value:string) => [...new Set((value || "").split(/[,;\n]/).map(id => id.trim().replace(/^(\d+)\.0+$/,"$1")).filter(Boolean))];
const unique = (values:string[]) => [...new Set(values.filter(Boolean))].join(" / ");

export function receiptSourceNotes({from,supplier,remarks}:{from?:string;supplier?:string;remarks?:string}) {
  const location=transferLocation(from ?? "") || from;
  return [...new Set([
    location ? `From ${location}` : "",
    supplier ? `Supplier: ${supplier}` : "",
    ...recordRemarks(remarks).split(" | ").filter(note=>/^(?:from|return(?:ed)? from)\s+\S/i.test(note)),
  ].filter(Boolean))];
}

export function recordedReceipts() {
  if (!transferTable("workspace_import_rows") || !transferTable("workspace_import_batches")) return [];
  const sources = (staffDb().prepare(`
    SELECT r.batch_id AS batch,r.sheet,r.source_row AS row,r.normalized
    FROM workspace_import_rows r JOIN workspace_import_batches b ON b.id=r.batch_id
    WHERE b.approved_at IS NOT NULL AND (r.sheet='Stock IN' OR
      (r.sheet IN ('INOUT','INOUT - Other') AND r.kind='history' AND
       lower(trim(coalesce(json_extract(r.normalized,'$."IN / OUT"'),json_extract(r.normalized,'$.Action')))) IN ('stock in','in')))
    ORDER BY r.batch_id,r.sheet,r.source_row
  `).all() as Source[]).map(({normalized,...key}) => ({...key,fields:Object.fromEntries(
    Object.entries(JSON.parse(normalized)).map(([label,value]) => [label,clean(value)])) as Fields}));
  const groups = new Map<string,{details:typeof sources;activity:typeof sources}>();
  for (const source of sources) {
    const reference = source.fields["Receipt Ref"] || source.fields.Reference;
    const key = JSON.stringify([source.batch,reference || [source.sheet,source.row]]);
    const group = groups.get(key) ?? {details:[],activity:[]};
    if (source.sheet === "Stock IN") group.details.push(source);
    else group.activity.push(source);
    groups.set(key,group);
  }
  return [...groups.values()].flatMap(({details,activity}) => {
    const active = activity.filter(source => !/void|cancel|revers/i.test(source.fields.Status || ""));
    const remaining = new Set(activity);
    const pairs = details.map(detail => {
      const identifier = detail.fields["Token / Stock IN No. (after posting)"] || detail.fields["Product ID (existing)"];
      const match = [...remaining].find(source => identifier && [source.fields["Token NO."],source.fields["Token No."],source.fields["Product ID"]].some(value => ids(value).includes(identifier))) ??
        (details.length === 1 && activity.length === 1 ? activity[0] : undefined);
      if (match) remaining.delete(match);
      return {detail,match};
    });
    const entries = [...pairs.filter(({match}) => !match || active.includes(match)),
      ...[...remaining].filter(source => active.includes(source)).map(match => ({detail:undefined,match}))];
    if (!entries.length) return [];
    const first = details[0] ?? activity[0];
    const lines = entries.map(({detail,match},index) => {
      const fields = detail?.fields ?? match?.fields ?? {};
      const movement = match?.fields ?? {};
      const category = movement.Category || fields.Category || "";
      const laptop = /^laptop$/i.test(category) || Boolean(movement["Token NO."] && !movement["Product ID"]);
      const identifiers = ids(laptop ? movement["Token NO."] || movement["Token No."] || fields["Token / Stock IN No. (after posting)"] :
        movement["Product ID"] || fields["Product ID (existing)"]);
      const rawQuantity = movement.Quantity || fields.Quantity;
      const quantity = /^\d+$/.test(rawQuantity || "") ? Number(rawQuantity) : laptop && identifiers.length ? identifiers.length : null;
      const rawLocation = movement["To Location"] || fields["Receiving Location"] || "";
      const rawDate = movement.Date || fields["Receipt Date"] || "";
      return {index,fields,category,laptop,identifiers,quantity,location:transferLocation(rawLocation) || rawLocation,
        date:operationDate(rawDate), model:[fields.Brand,fields.Model].filter(Boolean).join(" ") || fields["Product Name"] || "",
        author:movement["Updated By"] || fields["Created By"] || "", remarks:recordRemarks(movement.Remarks || fields.Remarks),
        sources:receiptSourceNotes({from:movement["From Location"] || fields["From Location"],supplier:fields.Supplier,
          remarks:[movement.Remarks,fields.Remarks].filter(Boolean).join(" | ")}),
        detailEdit:detail && {batch:detail.batch,sheet:detail.sheet,row:detail.row},
        edit:match && {batch:match.batch,sheet:match.sheet,row:match.row}};
    });
    return [{
      id:`record-${encodeURIComponent(first.batch)}-${first.row}-${first.sheet === "Stock IN" ? "receipt" : first.sheet === "INOUT" ? "laptops" : "products"}`,
      number:first.fields["Receipt Ref"] || first.fields.Reference || `IN-${first.row}`,
      date:lines[0].date,category:unique(lines.map(line=>line.category)),location:unique(lines.map(line=>line.location)),
      model:unique(lines.map(line=>line.model)),author:unique(lines.map(line=>line.author)),
      quantity:lines.every(line=>line.quantity!==null) ? lines.reduce((sum,line)=>sum+(line.quantity??0),0) : null,
      first:null,last:null,product:null,identifiers:[...new Set(lines.flatMap(line=>line.identifiers))],lines,
    }];
  });
}

export type RecordedReceipt = ReturnType<typeof recordedReceipts>[number];
