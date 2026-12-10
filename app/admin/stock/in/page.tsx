import { recordedReceipts } from "@/lib/recorded-receipts";
import { configuredQC,masterOptions,masterRows,stockSpecificationOptions,transactionLocationsFor } from "@/lib/workspace-policy.mjs";
import { displayTimestamp } from "@/lib/date-format";
import { ConfirmForm } from "@/app/admin/confirm-form";
import { Suspense } from "react";
import { randomUUID } from "node:crypto";
import Link from "next/link";
import { readAdminSession } from "@/app/admin/session";
import { notFound, redirect } from "next/navigation";
import { salePaymentAccounts,provisionPaymentAccounts } from "@/lib/workspace-sales.mjs";
import { nextLaptopToken, receiptLocations, receiptConditions, receiptSpecificationFields } from "@/lib/laptop-receipts.mjs";
import { quantityFields, quantityProducts, stockReceiptHistory } from "@/lib/quantity-receipts.mjs";
import { customStockCategories, stockFieldLayouts } from "@/lib/stock-categories.mjs";
import { stockOperationActions, stockOperationHistory, stockOperationShareMessage } from "@/lib/stock-operation-history";
import { deleteStockDraft } from "./actions";
import { stockDrafts } from "@/lib/stock-drafts.mjs";
import { staffDb } from "@/lib/staff-db.mjs";
import { StockForm } from "./stock-form";
import { ReceiptHistory, type HistoryRow } from "./receipt-history";

export default function StockInPage(props: PageProps<"/admin/stock/in">) {
  return <Suspense fallback={<p className="admin-inventory" role="status">Loading workspace…</p>}>
    <StockInPageContent {...props} />
  </Suspense>;
}

async function StockInPageContent({ searchParams }: PageProps<"/admin/stock/in">) {
  const user = await readAdminSession();
  if (!user) redirect("/admin/login");
  if (user.role !== "Owner / Super Admin") notFound();
  provisionPaymentAccounts();
  const { draft, new: newReceipt, result, category } = await searchParams;
  const drafts = stockDrafts(user.id);
  const selectedDraft = typeof draft === "string" ? drafts.find((item) => item.id === draft) : undefined;
  const date = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Kolkata" }).format(new Date());
  const configurations = (staffDb().prepare("SELECT DISTINCT source_fields FROM inventory_units WHERE source_fields IS NOT NULL AND status IS NOT 'Receipt voided'").all() as { source_fields: string }[])
    .map(({ source_fields }) => {
      const source = JSON.parse(source_fields);
      return Object.fromEntries(Object.entries(receiptSpecificationFields).map(([key, field]) => [key, String(source[field] ?? "")]));
    });
  const unique = [...new Map(configurations.filter((item) => item.brand && item.model).map((item) => [JSON.stringify(item), item])).values()];

  const individualReceipts=new Map([
    ...(stockReceiptHistory(-1) as Omit<HistoryRow,"number">[]).map(row=>[row.id,row] as const),
    ...recordedReceipts().map(({lines,...row})=>[row.id,{...row,editable:lines.some(line=>line.edit)}] as const),
  ]);
  const history=stockOperationHistory().filter(row=>row.purpose==="Stock IN").map((row):HistoryRow=>{
    const originals=row.receipts ?? [row];
    const details=originals.flatMap(original=>{
      const receipt=individualReceipts.get(original.href.slice("/admin/stock/in/".length));
      return receipt ? [receipt] : [];
    });
    const categories=[...new Set(details.map(receipt=>receipt.category).filter(Boolean))];
    const authors=[...new Set(details.map(receipt=>receipt.author).filter(Boolean))];
    return {id:row.href,href:row.href,number:row.reference,date:row.date,category:categories.join(" / "),categories,
      location:row.route,author:authors.join(" / "),quantity:row.items.every(item=>item.quantity!=null) ?
      row.items.reduce((sum,item)=>sum+(item.quantity??0),0) : null,
      first:null,last:null,product:null,model:"",recorded:originals.some(original=>original.recorded),
      items:row.items,references:originals.map(original=>original.reference),...stockOperationActions(row),message:stockOperationShareMessage(row)};
  });
  return <main className="admin-inventory admin-stock-in">
    <h1>Stock IN</h1>
    {(result === "receipt-deleted" || result === "draft-deleted") && <p role="status">{result === "receipt-deleted" ? "Receipt deleted and stock reversed." : "Draft deleted."}</p>}
    {result === "draft-missing" && <p role="alert">Draft not found.</p>}
    <StockForm key={selectedDraft?.id ?? (typeof newReceipt === "string" ? newReceipt.slice(0, 36) : "new")} request={selectedDraft?.id ?? randomUUID()} initial={selectedDraft ? JSON.parse(selectedDraft.values_json) : typeof category==="string" && Object.hasOwn(quantityFields,category) ? [["category",category]] : []} date={date} locations={transactionLocationsFor("receiving",receiptLocations)} masterSpecifications={stockSpecificationOptions()} productConditions={masterOptions("Product Conditions",receiptConditions)} conditionLabels={Object.fromEntries(masterRows("Product Conditions",receiptConditions).map((item)=>[item.value,item.original]))} qcChecklists={Object.fromEntries(["Laptop","Monitor","CPU"].map((type)=>[type,configuredQC(type)]))} nextToken={nextLaptopToken()}
      accounts={salePaymentAccounts()} laptopFields={Object.entries(receiptSpecificationFields)} quantityFields={quantityFields} customCategories={customStockCategories()} fieldLayouts={stockFieldLayouts()} products={quantityProducts()} configurations={unique} />
    {drafts.length > 0 && <section className="admin-card">
      <h2>Saved drafts</h2>
      <ul>{drafts.map(({ id, category, saved_at }) => <li className="admin-receipt-actions" key={id}>
        <span>{category} draft · {displayTimestamp(saved_at*1000)}</span>
        <Link href={`/admin/stock/in?draft=${id}`}>Edit Draft</Link>
        <ConfirmForm action={deleteStockDraft} confirmation="delete this stock draft"><input type="hidden" name="draft" value={id} /><button className="admin-stock-delete-button">Delete Draft</button></ConfirmForm>
      </li>)}</ul>
    </section>}
    <ReceiptHistory rows={history}/>
  </main>;
}
