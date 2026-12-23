import { transactionLocationsFor } from "@/lib/workspace-policy.mjs";
import { receiptLocations } from "@/lib/laptop-receipts.mjs";
import { canViewFullWorkspace,canUseLocation,hasWorkspacePermission } from "@/lib/workspace-policy.mjs";
import { WhatsAppShare } from "@/app/admin/components/whatsapp-share";
import { stockWhatsAppMessage } from "@/lib/stock-whatsapp";
import { stockOperationReferences } from "@/lib/operation-references";
import { recordedReceipts } from "@/lib/recorded-receipts";
import { RecordedReceiptDetails } from "./recorded-receipt-details";
import { DateInput } from "@/app/components/date-input";
import { dateToday } from "@/lib/service-workflow";
import { stockPurchasePayment } from "@/lib/stock-purchase-payments.mjs";
import { salePaymentAccounts } from "@/lib/workspace-sales.mjs";
import { accountMoney,accountLabel } from "@/app/admin/administration/payments/statement-utils";
import { reverseSupplierPayment } from "./actions";
import { WorkspaceTable } from "@/app/admin/workspace-table";
import { displayDate, displayTimestamp, operationDate } from "@/lib/date-format";
import { Suspense } from "react";
import Link from "next/link";
import { readAdminSession } from "@/app/admin/session";
import { notFound, redirect } from "next/navigation";
import { staffDb } from "@/lib/staff-db.mjs";
import { quantityProducts } from "@/lib/quantity-receipts.mjs";
import { validDraftId } from "@/lib/stock-drafts.mjs";
import { EditReceipt } from "./edit-receipt";
import { DeleteReceipt } from "./delete-receipt";
import { stockReceiptNumbers, stockReceiptVoided } from "@/lib/stock-receipt-references.mjs";
import { StockOperationReceipt } from "@/app/admin/components/stock-operation-receipt";

type Receipt = {
  received_on: string; location: string; quantity: number; author: string; remarks: string;
  specifications?: string; supplier?: string; purchase_reference?: string; cost_paise?: number | null;
  product_id?: string; condition?: string; health?: number | null;
};

type Unit = { token: string; serial: string; status: string; remarks: string };

export default function StockReceiptPage(props: PageProps<"/admin/stock/in/[receipt]">) {
  return <Suspense fallback={<p className="admin-inventory" role="status">Loading workspace…</p>}>
    <StockReceiptPageContent {...props} />
  </Suspense>;
}

async function StockReceiptPageContent({ params, searchParams }: PageProps<"/admin/stock/in/[receipt]">) {
  const user = await readAdminSession();
  if (!user) redirect("/admin/login");
  const full=canViewFullWorkspace(user);
  if(!hasWorkspacePermission(user,"Stock Operations","View")||!hasWorkspacePermission(user,"Sensitive","Finance & Account Balances"))notFound();
  const canEdit=hasWorkspacePermission(user,"Stock Operations","Edit");
  const canReverse=hasWorkspacePermission(user,"Stock Operations","Reverse");
  const { receipt: reference } = await params;
  const { edit, corrected, delete: remove, payment: paymentResult, tab } = await searchParams;
  if (reference.startsWith("record-")) {
    const receipt = recordedReceipts().find(entry => entry.id === reference || decodeURIComponent(entry.id) === reference);
    if (!receipt||!full&&!receipt.lines.every(line=>canUseLocation(user,line.location))) notFound();
    return <RecordedReceiptDetails receipt={{...receipt,number:stockOperationReferences().get(`/admin/stock/in/${receipt.id}`) ?? receipt.number}} business={user.business} tab={tab} corrected={corrected==="1"} editing={edit==="1"} canEdit={canEdit&&hasWorkspacePermission(user,"Sensitive","Historical Transaction Corrections")}/>;
  }
  if (!validDraftId(reference)) notFound();

  const db = staffDb();
  const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?");
  const laptop = exists.get("workspace_laptop_receipts") ? db.prepare(`
    SELECT r.*, u.name AS author FROM workspace_laptop_receipts r
    JOIN workspace_users u ON u.id = r.owner_id WHERE r.id = ?
  `).get(reference) as Receipt | undefined : undefined;
  const quantity = !laptop && exists.get("workspace_quantity_receipts") ? db.prepare(`
    SELECT r.*, u.name AS author FROM workspace_quantity_receipts r
    JOIN workspace_users u ON u.id = r.owner_id WHERE r.id = ?
  `).get(reference) as Receipt | undefined : undefined;
  const receipt = laptop ?? quantity;
  if (!receipt||!canUseLocation(user,receipt.location)) notFound();
  const number = stockOperationReferences().get(`/admin/stock/in/${reference}`) ?? stockReceiptNumbers().get(reference);
  if (stockReceiptVoided(reference)) return <main className="admin-inventory">
    <h1>{number}</h1><p>Receipt deleted.</p>
  </main>;

  const product = quantity ? quantityProducts().find(({ id }) => id === quantity.product_id) : undefined;
  const extra = quantity && exists.get("workspace_quantity_receipt_fields") ? db.prepare(
    "SELECT specifications FROM workspace_quantity_receipt_fields WHERE receipt_id = ?"
  ).get(reference) : undefined;
  const specs = laptop ? JSON.parse(laptop.specifications ?? "{}") as Record<string, string> : { ...product?.specifications, ...JSON.parse(String(extra?.specifications ?? "{}")) } as Record<string, string>;
  const units = laptop ? db.prepare(`
    SELECT u.token, u.serial, u.status, u.remarks FROM workspace_laptop_receipt_units r
    JOIN inventory_units u ON u.token = r.token WHERE r.receipt_id = ?
    ORDER BY CAST(u.token AS INTEGER)
  `).all(reference) as Unit[] : [];

  const corrections = exists.get("workspace_receipt_corrections") ? db.prepare(`
    SELECT c.*, u.name AS author FROM workspace_receipt_corrections c
    JOIN workspace_users u ON u.id=c.owner_id WHERE c.receipt_id = ? ORDER BY c.id DESC
  `).all(reference) as {
    id: number; author: string; reason: string; corrected_at: number;
    previous_date: string; next_date: string; previous_remarks: string; next_remarks: string;
  }[] : [];

  const payment=full?stockPurchasePayment(reference):undefined;
  const account=payment?salePaymentAccounts(true).find(({id})=>id===Number(payment.account)):undefined;
  const billItems = units.length ? units.map((unit,index)=>({
    line:index,name:[specs.Brand,specs.Model].filter(Boolean).join(" ") || "Laptop",
    description:[`Token ${unit.token}`,unit.serial,...[specs.Processor,specs.RAM,specs.SSD]].filter(Boolean),
    quantity:1,unit_price:receipt.cost_paise ?? null,
  })) : [{line:0,name:product?.name || receipt.product_id || "",description:[receipt.product_id,receipt.condition].filter((value):value is string=>Boolean(value)),
    quantity:receipt.quantity,unit_price:receipt.cost_paise ?? null}];
  return <main className="admin-inventory admin-stock-in">
    <StockOperationReceipt title="Stock IN" number={number ?? reference} date={receipt.received_on} business={user.business}
      href={`/admin/stock/in/${reference}`} tab={tab} fields={[["Location",receipt.location],["Supplier",receipt.supplier ?? ""],
        ["Purchase reference",receipt.purchase_reference ?? ""],["Received by",receipt.author]]} items={billItems}
      history={{href:"/admin/stock/in",label:"Stock IN History"}}
      actions={<>
        {canEdit&&<Link href={`/admin/stock/in/${reference}?edit=1#receipt-editor`}>Edit Receipt</Link>}
        {canReverse&&<Link href={`/admin/stock/in/${reference}?delete=1#receipt-delete`} data-danger="true">Delete Receipt</Link>}
        {full&&<WhatsAppShare message={stockWhatsAppMessage(reference,number)}/>}
      </>}>
    {corrected==="1"&&<p role="status">Correction recorded.</p>}
    {edit==="1"&&canEdit&&<EditReceipt key={corrections[0]?.id??"original"} reference={reference}
      version={String(corrections[0]?.id??"original")} originalDate={receipt.received_on} originalRemarks={receipt.remarks} location={receipt.location}
      locations={transactionLocationsFor("receiving",receiptLocations).filter(site=>canUseLocation(user,site))} specs={specs} units={units.map(({token,serial})=>({token,serial}))} laptop={Boolean(laptop)}
      supplier={receipt.supplier} purchaseReference={receipt.purchase_reference} cost={receipt.cost_paise}
      condition={receipt.condition} health={receipt.health}/>}
    {payment&&<section className="admin-card" id="supplier-payment">
      <h2>Supplier Payment</h2>
      <p>{displayDate(String(payment.date))} · {account?accountLabel(account):"Payment account"} · {accountMoney(Number(payment.amount))}</p>
      {payment.reference&&<p>{String(payment.reference)}</p>}
      {paymentResult==="invalid"&&<p role="alert">Check the reversal date, reason and confirmation.</p>}
      {payment.reversed_on?<p>Reversed {displayDate(String(payment.reversed_on))} · {String(payment.reversal_reason)}</p>:user.role==="Owner / Super Admin"&&<details>
        <summary>Reverse Supplier Payment</summary>
        <form action={reverseSupplierPayment} className="admin-stock-fields">
          <input type="hidden" name="receipt" value={reference}/>
          <DateInput className="admin-field" name="date" label="Reversal Date" defaultValue={dateToday()} min={String(payment.date)} required/>
          <label className="admin-field">Reason<input name="reason" maxLength={500} required/></label>
          <label className="admin-check"><input type="checkbox" name="confirmed" value="yes" required/>
            Confirm the reversal of {accountMoney(Number(payment.amount))} to this account.
          </label>
          <button className="admin-primary">Confirm Reversal</button>
        </form>
      </details>}
    </section>}
    <p>Confirmed</p>
    <section className="admin-card">
      <h2>Receiving details</h2>
      {product && receipt.product_id && <Link href={`/admin/inventory?product=${encodeURIComponent(receipt.product_id)}#inventory-history`}>View Product Transaction History</Link>}
      <dl className="admin-token-details receipt-facts">
        {Object.entries({
          "Transaction date": displayDate(operationDate(receipt.received_on)),
          Category: laptop ? "Laptop" : product?.category,
          Product: product?.name, "Product ID": receipt.product_id,
          Location: receipt.location, Quantity: receipt.quantity, "Created by": receipt.author,
          Condition: receipt.condition, "Health percentage": receipt.health,
          Supplier: receipt.supplier, "Purchase reference": receipt.purchase_reference,
          "Unit purchase cost": receipt.cost_paise == null ? undefined : new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(receipt.cost_paise / 100),
          Remarks: receipt.remarks,
        }).filter(([, value]) => value != null && value !== "").map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
    </section>
    {Object.values(specs).some(Boolean) && <section className="admin-card">
      <h2>Specifications</h2>
      <dl className="admin-token-details">
        {Object.entries(specs).filter(([, value]) => value).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
    </section>}
    {units.length > 0 && <section className="admin-card">
      <h2>Received tokens and current details</h2>
      <div className="admin-stock-table admin-history-table">
        <WorkspaceTable compact><thead><tr>{["Token", "Serial number", "Status", "Remarks"].map((label) => <th key={label} scope="col">{label}</th>)}</tr></thead>
          <tbody>{units.map((unit) => <tr key={unit.token}>
            <td><Link href={`/admin/inventory?token=${encodeURIComponent(unit.token)}#inventory-history`}>{unit.token}</Link></td>
            <td className="receipt-serial-value">{unit.serial}</td><td>{unit.status}</td><td>{unit.remarks || "—"}</td>
          </tr>)}</tbody>
        </WorkspaceTable>
      </div>
    </section>}

    {corrections.length > 0 && <section className="admin-card">
      <h2>Correction history</h2>
      <ul>{corrections.map((item) => <li key={item.id}>
        <strong>{item.author}</strong> · {displayTimestamp(item.corrected_at * 1000)}
        <p>{item.reason}</p>
        {item.previous_date !== item.next_date && <p>Date changed from {displayDate(item.previous_date)} to {displayDate(item.next_date)}.</p>}
        {item.previous_remarks !== item.next_remarks && <p>Remarks changed from {item.previous_remarks || "blank"} to {item.next_remarks || "blank"}.</p>}
      </li>)}</ul>
    </section>}
    {remove==="1"&&canReverse&&<DeleteReceipt reference={reference} initiallyOpen/>}
    </StockOperationReceipt>
  </main>;
}
