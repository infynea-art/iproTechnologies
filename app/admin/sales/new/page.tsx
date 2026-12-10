import { masterOptions,transactionLocationsFor } from "@/lib/workspace-policy.mjs";
import { displayTimestamp } from "@/lib/date-format";
import { Suspense } from "react";
import { randomUUID } from "node:crypto";
import Link from "next/link";
import { readAdminSession } from "@/app/admin/session";
import { notFound, redirect } from "next/navigation";
import { bargainingCategories, customerReferences, eligibleSaleLaptops, paymentMethods, saleLocations, salePaymentAccounts, saleDrafts, saleToday } from "@/lib/workspace-sales.mjs";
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
  if (owner.role !== "Owner / Super Admin") notFound();
  const location = owner.location === "BLR Store" ? "Bangalore store" : owner.location === "Chennai Store" ? "Chennai store" : owner.location;
  const { draft,token } = await searchParams;
  const drafts = saleDrafts(owner.id);
  const selected = typeof draft === "string" ? drafts.find(({ id }) => id === draft) : undefined;
  const locations=transactionLocationsFor("sales",saleLocations);
  const laptops=Object.fromEntries(locations.map((store) => [store, eligibleSaleLaptops(store).map(({token,serial,fields})=>({token,serial,fields}))]));
  const picked=typeof token==="string" ? locations.flatMap((store)=>laptops[store].filter((item)=>item.token.toLowerCase()===token.toLowerCase()).map((item)=>({...item,store})))[0] : undefined;
  return <main className="admin-inventory admin-sales">
    <nav className="admin-sale-toolbar" aria-label="Sales navigation">
      <Link className="admin-sale-secondary" href="/admin/sales">Sales History</Link>
    </nav>
    <h1>New Sale</h1>
    {drafts.length > 0 && <details className="admin-card">
      <summary className="admin-sale-secondary">Saved drafts</summary><ul className="admin-sale-draft-list">{drafts.map(({ id, saved_at }) => <li key={id}>
        <Link className="admin-sale-secondary" href={`/admin/sales/new?draft=${id}`}>{id.slice(0,8)} · {displayTimestamp(saved_at*1000)}</Link>
      </li>)}</ul>
    </details>}
    <SaleForm key={selected?.id ?? picked?.token ?? "new"} request={selected?.id ?? randomUUID()} initial={selected ? JSON.parse(selected.payload) : undefined} date={saleToday()}
      salesperson={owner.name} defaultLocation={picked?.store ?? (locations.includes(location) ? location : "")} initialToken={selected ? undefined : picked?.token}
      locations={locations} laptops={laptops}
      products={quantityProducts().map(({ id, name, category, specifications, balances }) => ({ id, name, category, specifications, balances }))}
      references={masterOptions("Customer References",customerReferences)} bargainingCategories={masterOptions("Bargaining Categories",bargainingCategories)} methods={masterOptions("Payment Methods",paymentMethods)} accounts={salePaymentAccounts()} />
  </main>;
}
