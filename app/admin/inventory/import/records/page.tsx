import { StockOperationReceipt } from "@/app/admin/components/stock-operation-receipt";
import { activityTitle,recordDetails,recordHref,recordSection,recordSectionLabel,recordSheet } from "@/lib/record-display";
import { paymentDisplayLookup,recordPayments } from "@/lib/record-payments";
import { workspaceCheckRecord,workspaceRecordLink,dataChecksPath } from "@/lib/data-checks";
import { RecordPaymentList } from "@/app/admin/record-payment-list";
import { WorkspaceTable } from "@/app/admin/workspace-table";
import { displayDate, operationDate } from "@/lib/date-format";
import { Suspense } from "react";
import Link from "next/link";
import { readAdminSession } from "@/app/admin/session";
import { notFound, redirect } from "next/navigation";
import { latestInventoryImport } from "@/lib/inventory-import.mjs";
import { recordedReceipts } from "@/lib/recorded-receipts";
import { recordedMoves } from "@/lib/recorded-moves";
import { recordedSalePath, recordedSales } from "@/lib/recorded-sales";
import { staffDb } from "@/lib/staff-db.mjs";

const standardSheets=["Other PC All","INOUT","INOUT - Other","RAM & SSD INOUT","RAM & SSD History","Price Ref","SYNC ERRORS"];

const recordsPath = "/admin/inventory/import/records";

type Values = Record<string, string | number | null>;

function display(value: Values[string] | undefined, name: string) {
  if (value == null || value === "") return "—";
  if ((name === "Date" || name.endsWith(" Date")) && typeof value === "string") return displayDate(value);
  return value;
}

export default function ImportRecords(props: PageProps<"/admin/inventory/import/records">) {
  return <Suspense fallback={<p className="admin-inventory" role="status">Loading workspace…</p>}>
    <ImportRecordsContent {...props} />
  </Suspense>;
}

async function ImportRecordsContent({ searchParams }: PageProps<"/admin/inventory/import/records">) {
  const user = await readAdminSession();
  if (!user) redirect("/admin/login");
  if (user.role !== "Owner / Super Admin") notFound();
  const params = await searchParams;

  const db = staffDb();
  const latest = latestInventoryImport();
  if (!latest) redirect("/admin/inventory/import");
  const batch = typeof params.batch === "string"
    ? db.prepare("SELECT id, summary, approved_at FROM workspace_import_batches WHERE id = ? AND approved_at IS NOT NULL").get(params.batch)
    : latest;
  if (!batch) notFound();
  const size = 25;
  const batchId = String(batch.id);
  const summary=JSON.parse(String(batch.summary??"{}")) as {sourceSheets?:string[]};
  const availableSheets=[...new Set([...standardSheets,...(summary.sourceSheets??[])])];
  const requested=typeof params.kind==="string"?recordSheet(params.kind):params.sheet;
  const sheet=typeof requested==="string"&&availableSheets.includes(requested)?requested:"Other PC All";
  const category = sheet === "Other PC All" && (params.category === "RAM" || params.category === "SSD") ? params.category : "";
  const scope = category ? "AND json_extract(normalized, '$.Category') = ?" : "";
  const filters = category ? [category] : [];

  const rowNumber = Number(params.row);
  const count = Number(db.prepare(`SELECT count(*) AS count FROM workspace_import_rows WHERE batch_id = ? AND sheet = ? ${scope}`).get(batchId, sheet, ...filters)?.count);
  const last = Math.max(1, Math.ceil(count / size));
  const current = Math.max(1, Math.min(last, Number.parseInt(String(params.page ?? "1"), 10) || 1));
  const records = db.prepare(`
    SELECT source_row, normalized FROM workspace_import_rows WHERE batch_id = ? AND sheet = ? ${scope}
    ORDER BY source_row LIMIT ? OFFSET ?
  `).all(batchId, sheet, ...filters, size, (current - 1) * size) as { source_row: number; normalized: string }[];
  const detail = Number.isSafeInteger(rowNumber) && rowNumber > 0
    ? db.prepare("SELECT normalized FROM workspace_import_rows WHERE batch_id = ? AND sheet = ? AND source_row = ?").get(batchId, sheet, rowNumber)
    : undefined;

  function href(page: number, row?: number) {
    const query = new URLSearchParams({kind:recordSection(sheet),page:String(page)});
    if (category) query.set("category", category);
    if (typeof params.batch === "string") query.set("batch", batchId);
    if (row) query.set("row", String(row));
    return `${recordsPath}?${query}`;
  }

  const summaryTables=new Set(["Start Here","Reference Lists","Source Laptop Transactions","Historical Accounts","Review Log","SYNC ERRORS"]);
  if(summaryTables.has(sheet))redirect(dataChecksPath);
  if(detail) {
    const values=JSON.parse(String(detail.normalized)) as Values;
    const title=activityTitle(String(values["IN / OUT"]||values.Action||values["Move Type"]||
      (values["Sale Ref"]?(sheet==="Sale Payments"?"Payment":"Sale"):recordSectionLabel(sheet))));
    if (title === "Sale" && (sheet === "INOUT" || sheet === "INOUT - Other")) {
      const salePath = recordedSalePath(batchId,sheet,rowNumber);
      if (recordedSales().some(sale => sale.href === salePath)) redirect(salePath);
    }
    if (/^(?:Stock Move|Service Move|Service Stock Move)$/i.test(title) && (sheet === "INOUT" || sheet === "INOUT - Other")) {
      const move = recordedMoves().find(({edit}) => edit?.batch === batchId && edit.sheet === sheet && edit.row === rowNumber);
      if (move) redirect(`/admin/transfers/${move.key}`);
    }
    if (title === "Stock IN" && (sheet === "INOUT" || sheet === "INOUT - Other")) {
      const receipt = recordedReceipts().find(entry => entry.lines.some(({edit}) => edit?.batch === batchId && edit.sheet === sheet && edit.row === rowNumber));
      if (receipt) redirect(`/admin/stock/in/${receipt.id}`);
    }
    const fields=recordDetails(values,sheet);
    const key={batch:batchId,sheet,row:rowNumber};
    const editable=Boolean(workspaceCheckRecord(key));
    const payments=title==="Sale"?recordPayments(paymentDisplayLookup(batchId),batchId,values):[];
    const actions = <>
      {editable&&<Link href={workspaceRecordLink(key)}>Edit details</Link>}
      <Link href={dataChecksPath}>Data Checks</Link>
    </>;
    const detailFields=(given:typeof fields)=><section className="admin-card">
      <dl className="admin-token-details">{given.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{display(value,label)}</dd></div>)}</dl>
      <RecordPaymentList payments={payments}/>
    </section>;
    if (/return|replacement|disposition|move|stock in|stock out/i.test(title)) {
      const code = String(values.Reference || values["Transaction Reference"] || rowNumber);
      const token = String(values["Token NO."] || values["Token No."] || values["Product ID"] || "");
      const quantity = Number(values.Quantity);
      const fieldsForBill = fields.filter(([label])=>!["Date","Token","Product ID","Quantity","Brand","Model","Processor","RAM","SSD"].includes(label));
      const date=operationDate(String(values.Date || ""));
      return <main className="admin-inventory">
        <StockOperationReceipt title={title} number={code} date={date} business={user.business}
          href={href(current,rowNumber)} tab={params.tab} fields={fieldsForBill} history={{href:href(current),label:"Records"}}
          actions={actions} items={token ? [{
            line:1,name:[values.Brand,values.Model].filter(Boolean).join(" ") || token,
            description:[token,...["Processor","RAM","SSD"].map(label=>String(values[label] || ""))].filter(Boolean),
            quantity:values.Quantity && Number.isFinite(quantity) ? quantity : null,unit_price:null,
          }] : []}>
          {detailFields([["Date",date],...fields.filter(([label])=>label!=="Date")])}
        </StockOperationReceipt>
      </main>;
    }
    const overview = <>
      <nav className="admin-pagination"><Link href={title==="Sale"?"/admin/sales":href(current)}>Back to {title==="Sale"?"Sales":"Records"}</Link></nav>
      <h1>{title} Details</h1>
      {detailFields(fields)}
      <nav className="admin-pagination">{actions}</nav>
    </>;
    return <main className="admin-inventory">{overview}</main>;
  }
  const registered=new Set(["Other PC All","INOUT","INOUT - Other","RAM & SSD INOUT","RAM & SSD History","Sale Payments"]);
  const populated=db.prepare("SELECT DISTINCT sheet FROM workspace_import_rows WHERE batch_id=?").all(batchId) as {sheet:string}[];
  const viewSheets=availableSheets.filter((name)=>registered.has(name)&&populated.some((row)=>row.sheet===name));
  const mapped=records.map((record)=>({
    row:record.source_row,details:new Map(recordDetails(JSON.parse(String(record.normalized)) as Values,sheet)),
  }));
  const labels=[...new Set(mapped.flatMap(({details})=>[...details.keys()]))].slice(0,12);

  return (
    <main className="admin-inventory">
      <h1>{category ? `${category} stock` : recordSectionLabel(sheet)}</h1>
      <p>{count} records</p>
      <nav aria-label="Record categories" className="admin-pagination">
        {viewSheets.map((name)=><Link key={name} href={recordHref(batchId,name)} aria-current={sheet===name?"page":undefined}>
          {recordSectionLabel(name)}
        </Link>)}
        <Link href={dataChecksPath}>Data Checks</Link>
      </nav>
      <section className="admin-card">
        {mapped.length?<div className="admin-stock-table">
          <WorkspaceTable columnFilters>
            <thead><tr>{labels.map((name)=><th scope="col" key={name}>{name}</th>)}<th scope="col">Actions</th></tr></thead>
            <tbody>{mapped.map(({row,details})=><tr key={row}>
              {labels.map((name)=><td key={name}>{display(details.get(name),name)}</td>)}
              <td><Link href={href(current,row)}>View details</Link></td>
            </tr>)}</tbody>
          </WorkspaceTable>
        </div>:<p>No records found.</p>}
        <nav className="admin-pagination" aria-label="Record pages">
          {current > 1 && <Link href={href(current - 1)}>Previous</Link>}
          <span>Page {current} of {last}</span>
          {current < last && <Link href={href(current + 1)}>Next</Link>}
        </nav>
      </section>
    </main>
  );
}
