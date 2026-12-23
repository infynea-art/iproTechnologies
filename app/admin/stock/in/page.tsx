import { assignedPriceFields,laptopPriceKey,modelPrices } from "@/lib/model-prices.mjs";
import { canViewFullWorkspace,canUseLocation,canStartWorkspaceOperation,canConfirmWorkspaceOperation,hasWorkspacePermission } from "@/lib/workspace-policy.mjs";
import { EmployeeModule } from "@/app/admin/employee-module";
import { recordedReceipts } from "@/lib/recorded-receipts";
import { configuredQC,masterOptions,masterRows,stockSpecificationOptions,transactionLocationsFor } from "@/lib/workspace-policy.mjs";
import { displayTimestamp } from "@/lib/date-format";
import { ConfirmForm } from "@/app/admin/confirm-form";
import { Suspense } from "react";
import { randomUUID } from "node:crypto";
import Link from "next/link";
import { readAdminSession } from "@/app/admin/session";
import { redirect } from "next/navigation";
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
  const full=canViewFullWorkspace(user);
  const query=await searchParams;
  const isOwner=user.role==="Owner / Super Admin";
  const canEdit=hasWorkspacePermission(user,"Stock Operations","Edit");
  const canReverse=hasWorkspacePermission(user,"Stock Operations","Reverse");
  const canCreate=canStartWorkspaceOperation(user,"Stock Operations");
  if(isOwner)provisionPaymentAccounts();
  if(!full&&!canCreate)
    return <EmployeeModule actor={user} module="Stock Operations" path="/admin/stock/in" query={query}/>;
  const { draft, new: newReceipt, result, category } = query;
  const drafts = stockDrafts(user.id);
  const selectedDraft = typeof draft === "string" ? drafts.find((item) => item.id === draft) : undefined;
  const date = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Kolkata" }).format(new Date());
  const savedPrice=(value:unknown)=>{
    const price=String(value??"").replace(/[₹,\s]/g,"");
    return /^\d{1,8}(?:\.\d{1,2})?$/.test(price)?price:"";
  };
  const showPrices=hasWorkspacePermission(user,"Sensitive","Finance & Account Balances");
  const sharedPrices=modelPrices();
  const configurations = (staffDb().prepare(`SELECT location,source_fields,final_price FROM inventory_units
    WHERE source_fields IS NOT NULL AND status IS NOT 'Receipt voided' ORDER BY updated_at DESC`).all() as
    {location:string;source_fields:string;final_price:number|null}[])
    .filter(({location})=>canUseLocation(user,location))
    .flatMap(({source_fields,final_price})=>{
      const source=JSON.parse(source_fields);
      const fields=Object.fromEntries(Object.entries(receiptSpecificationFields)
        .map(([key,field])=>[key,String(source[field]??"").trim()]));
      if(!fields.brand||!fields.model)return [];
      return [{fields,prices:showPrices?{
        "Offer Price":savedPrice(source["Offer Price"]),
        "Final Price":savedPrice(final_price??source["Final Price"]),
        ...assignedPriceFields(sharedPrices.get(laptopPriceKey(source))),
      }:undefined}];
    });
  const unique=new Map<string,Record<string,string>>();
  for(const {fields,prices} of configurations){
    const key=JSON.stringify(Object.values(fields).map(value=>value.toLowerCase()));
    if(!unique.has(key))unique.set(key,{...fields,...prices});
  }

  const individualReceipts=new Map(full?[
    ...(stockReceiptHistory(-1) as Omit<HistoryRow,"number">[]).map(row=>[row.id,row] as const),
    ...recordedReceipts().map(({lines,...row})=>[row.id,{...row,editable:lines.some(line=>line.edit)}] as const),
  ]:[]);
  const history=full?stockOperationHistory().filter(row=>row.purpose==="Stock IN"&&canUseLocation(user,row.route))
    .sort((a,b)=>b.reference.localeCompare(a.reference,"en",{numeric:true})).map((row):HistoryRow=>{
    const originals=row.receipts ?? [row];
    const details=originals.flatMap(original=>{
      const receipt=individualReceipts.get(original.href.slice("/admin/stock/in/".length));
      return receipt ? [receipt] : [];
    });
    const categories=[...new Set(details.map(receipt=>receipt.category).filter(Boolean))];
    const actions=stockOperationActions(row);
    const authors=[...new Set(details.map(receipt=>receipt.author).filter(Boolean))];
    return {id:row.href,href:row.href,number:row.reference,date:row.date,category:categories.join(" / "),categories,
      location:row.route,author:authors.join(" / "),quantity:row.items.every(item=>item.quantity!=null) ?
      row.items.reduce((sum,item)=>sum+(item.quantity??0),0) : null,
      first:null,last:null,product:null,model:"",recorded:originals.some(original=>original.recorded),
      items:row.items,references:originals.map(original=>original.reference),editHref:canEdit?actions.editHref:undefined,deleteHref:canReverse?actions.deleteHref:undefined,message:stockOperationShareMessage(row)};
  }):[];
  const products=quantityProducts().map(product=>{
    const specifications=showPrices?product.specifications:Object.fromEntries(Object.entries(product.specifications)
      .filter(([label])=>label!=="Offer Price"&&label!=="Final Price"));
    return {...product,specifications,...(full?{}:Object.fromEntries((["balances","faulty","reserved","repair"] as const).map(key=>
      [key,Object.fromEntries(Object.entries(product[key]).filter(([site])=>canUseLocation(user,site)))])))};
  });
  return <><main className="admin-inventory admin-stock-in">
    <h1>Stock IN</h1>
    {(result === "receipt-deleted" || result === "draft-deleted") && <p role="status">{result === "receipt-deleted" ? "Receipt deleted and stock reversed." : "Draft deleted."}</p>}
    {result === "draft-missing" && <p role="alert">Draft not found.</p>}
    {canCreate&&<StockForm canConfirm={canConfirmWorkspaceOperation(user,"Stock Operations")} key={selectedDraft?.id ?? (typeof newReceipt === "string" ? newReceipt.slice(0, 36) : "new")} request={selectedDraft?.id ?? randomUUID()} initial={selectedDraft ? JSON.parse(selectedDraft.values_json) : typeof category==="string" && Object.hasOwn(quantityFields,category) ? [["category",category]] : []} date={date} locations={transactionLocationsFor("receiving",receiptLocations).filter(site=>canUseLocation(user,site))} masterSpecifications={stockSpecificationOptions()} productConditions={masterOptions("Product Conditions",receiptConditions)} conditionLabels={Object.fromEntries(masterRows("Product Conditions",receiptConditions).map((item)=>[item.value,item.original]))} qcChecklists={Object.fromEntries(["Laptop","Monitor","CPU"].map((type)=>[type,configuredQC(type)]))} nextToken={nextLaptopToken()}
      accounts={isOwner?salePaymentAccounts():[]} laptopFields={Object.entries(receiptSpecificationFields)} quantityFields={quantityFields} customCategories={customStockCategories()} fieldLayouts={stockFieldLayouts()} products={products} configurations={[...unique.values()]} />}
    {canCreate&&drafts.length > 0 && <section className="admin-card">
      <h2>Saved drafts</h2>
      <ul>{drafts.map(({ id, category, saved_at }) => <li className="admin-receipt-actions" key={id}>
        <span>{category} draft · {displayTimestamp(saved_at*1000)}</span>
        <Link href={`/admin/stock/in?draft=${id}`}>Edit Draft</Link>
        {hasWorkspacePermission(user,"Stock Operations","Delete Draft")&&<ConfirmForm action={deleteStockDraft} confirmation="delete this stock draft"><input type="hidden" name="draft" value={id} /><button className="admin-stock-delete-button">Delete Draft</button></ConfirmForm>}
      </li>)}</ul>
    </section>}
    {full&&<ReceiptHistory rows={history}/>}
  </main>{!full&&<EmployeeModule actor={user} module="Stock Operations" path="/admin/stock/in" query={query}/>}</>;
}
