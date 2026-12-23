import { DeleteDraftButton } from "@/app/admin/delete-draft-button";
import { b2bAccess,contacts } from "@/lib/b2b/store";
import { salePricingOptions } from "@/lib/b2b/inventory";
import { canStartWorkspaceOperation,canConfirmWorkspaceOperation,hasWorkspacePermission,masterOptions } from "@/lib/workspace-policy.mjs";
import { displayTimestamp } from "@/lib/date-format";
import { Suspense } from "react";
import { randomUUID } from "node:crypto";
import Link from "next/link";
import { readAdminSession } from "@/app/admin/session";
import { notFound, redirect } from "next/navigation";
import { bargainingCategories, fullSaleEdit, customerReferences, eligibleSaleLaptops, paymentMethods, provisionPaymentAccounts, recentSaleReceivingAccounts, saleLocationsFor, saleAccountsFor, saleDrafts, saleToday } from "@/lib/workspace-sales.mjs";
import { quantityProducts } from "@/lib/quantity-receipts.mjs";
import { SaleForm } from "./sale-form";

export default function NewSalePage(props: PageProps<"/admin/sales/new">) {
  return <Suspense fallback={<p className="admin-inventory" role="status">Loading workspace…</p>}>
    <NewSalePageContent {...props} />
  </Suspense>;
}

async function NewSalePageContent({ searchParams }: PageProps<"/admin/sales/new">) {
  const owner = await readAdminSession();
  if (!owner) redirect("/admin/login");
  const locations=saleLocationsFor(owner);
  if(locations.length)provisionPaymentAccounts();
  const useB2B=b2bAccess(owner)&&hasWorkspacePermission(owner,"Sensitive","Customer Information");
  const location = owner.location === "BLR Store" ? "Bangalore store" : owner.location === "Chennai Store" ? "Chennai store" : owner.location;
  const { draft,token,b2b,editSale,product,location:requestedSite } = await searchParams;
  const edit=typeof editSale==="string"&&/^\d+$/.test(editSale)?fullSaleEdit(owner,Number(editSale)):undefined;
  if(editSale?!edit:!canStartWorkspaceOperation(owner,"Sales"))notFound();
  if(edit?.blockers.length)return <main className="admin-inventory admin-sales">
    <h1>Edit Sale</h1>{edit.blockers.map(reason=><p key={reason}>{reason}</p>)}
    <Link href={`/admin/sales/${edit.id}`}>Back to sale</Link>
  </main>;
  const stockAdjustments=new Map<string,number>();
  for(const line of edit?.lines ?? []){
    if(line.kind==="quantity")stockAdjustments.set(line.stock_id,(stockAdjustments.get(line.stock_id) ?? 0)+line.quantity);
    for(const change of Object.values(JSON.parse(line.snapshot).componentChanges ?? {}) as {destination:string;removed:string;removeQty:number}[]){
      if(change.destination==="usable"&&change.removed)stockAdjustments.set(change.removed,
        (stockAdjustments.get(change.removed) ?? 0)-change.removeQty*line.quantity);
    }
  }
  const b2bContacts=(useB2B&&!edit?contacts(owner):[]).map(({id,name,category,mobile,email,address})=>({id,name,category,mobile,email,address}));
  const initialB2B=typeof b2b==="string"?b2bContacts.find(contact=>contact.id===Number(b2b))?.id:undefined;
  const drafts = saleDrafts(owner.id);
  const accessibleDrafts=drafts.filter(row=>{
    const site=JSON.parse(row.payload).location;
    return !site||locations.includes(site);
  });
  const selected = typeof draft === "string" ? accessibleDrafts.find(({ id }) => id === draft) : undefined;
  const laptops=Object.fromEntries(locations.map((store) => [store, eligibleSaleLaptops(store).map(({token,serial,fields})=>({token,serial,fields}))]));
  if(edit)laptops[edit.initial.location].push(...edit.laptops);
  const picked=typeof token==="string" ? locations.flatMap((store)=>laptops[store].filter((item)=>item.token.toLowerCase()===token.toLowerCase()).map((item)=>({...item,store})))[0] : undefined;
  const products=quantityProducts();
  const initialProduct=!edit&&!selected&&!picked&&typeof product==="string"?products.find(item=>item.id===product):undefined;
  const productSite=initialProduct?[requestedSite,location,...locations].find((site):site is string=>
    typeof site==="string"&&locations.includes(site)&&!initialProduct.serviceHold&&initialProduct.balances[site]>0):undefined;
  return <main className="admin-inventory admin-sales">
    <nav className="admin-sale-toolbar" aria-label="Sales navigation">
      <Link className="admin-sale-secondary" href="/admin/sales">Sales History</Link>
    </nav>
    <h1>{edit?`Edit Sale · SALE-${edit.id}`:"New Sale"}</h1>
    {edit&&<Link href={`/admin/sales/${edit.id}`}>Back to sale</Link>}
    {!edit&&accessibleDrafts.length > 0 && <details className="admin-card">
      <summary className="admin-sale-secondary">Saved drafts</summary><ul className="admin-sale-draft-list">{accessibleDrafts.map(({ id, saved_at }) => <li key={id} className="inventory-actions">
        <Link className="admin-sale-secondary" href={`/admin/sales/new?draft=${id}`}>{id.slice(0,8)} · {displayTimestamp(saved_at*1000)}</Link>
        {hasWorkspacePermission(owner,"Sales","Delete Draft")&&<DeleteDraftButton scope="sale" request={id}/>}
      </li>)}</ul>
    </details>}
    {locations.length?<SaleForm canConfirm={Boolean(edit)||canConfirmWorkspaceOperation(owner,"Sales")} key={edit?.version ?? selected?.id ?? picked?.token ?? (productSite ? initialProduct?.id : undefined) ?? initialB2B ?? "new"} request={selected?.id ?? randomUUID()} initial={edit?.initial ?? (selected ? JSON.parse(selected.payload) : undefined)} correction={edit?{id:edit.id,version:edit.version}:undefined} date={saleToday()}
      salesperson={owner.name} initialProduct={productSite?initialProduct?.id:undefined} defaultLocation={picked?.store ?? productSite ?? (locations.includes(location) ? location : "")} initialToken={selected ? undefined : picked?.token}
      locations={locations} laptops={laptops} b2bContacts={b2bContacts} initialB2B={initialB2B} b2bPrices={useB2B?salePricingOptions():[]}
      products={products.map(({ id, name, category, specifications, balances, serviceHold }) => ({ id, name, category, specifications,
        balances:Object.fromEntries(locations.map(site=>[site,(serviceHold?0:balances[site] ?? 0)+(site===edit?.initial.location?stockAdjustments.get(id) ?? 0:0)])) }))}
      references={masterOptions("Customer References",customerReferences)} bargainingCategories={masterOptions("Bargaining Categories",bargainingCategories)} methods={masterOptions("Payment Methods",paymentMethods)} accounts={saleAccountsFor(owner,locations)} recentAccounts={Object.fromEntries(locations.map(site=>[site,recentSaleReceivingAccounts(owner.id,site)]))} />:<p>No selling locations are assigned to your account.</p> }
  </main>;
}
