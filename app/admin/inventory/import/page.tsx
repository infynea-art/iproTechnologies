import { WorkspaceTable } from "@/app/admin/workspace-table";
import { Suspense } from "react";
import Link from "next/link";
import { readAdminSession } from "@/app/admin/session";
import { notFound, redirect } from "next/navigation";
import { latestInventoryImport } from "@/lib/inventory-import.mjs";
import { approveImport } from "./actions";

type Summary = {
  laptops: number;
  locations: Record<string, number>;
  conditions: Record<string, number>;
  products: number;
  productLocations: Record<string, number>;
  productCategories: Record<string, number>;
  historical: Record<string, number>;
  historyStatuses: Record<string, Record<string, number>>;
  highestIssued: number;
  duplicateSerials: number;
  cachedPhysical: number | null;
  cachedLocations: Record<string, number | null>;
  missingFromLive: number;
  missingFromWorkbook: number;
  soldStatusChanges: number;
};

export default function InventoryImportPage(props: PageProps<"/admin/inventory/import">) {
  return <Suspense fallback={<p className="admin-inventory" role="status">Loading workspace…</p>}>
    <InventoryImportPageContent {...props} />
  </Suspense>;
}

async function InventoryImportPageContent({ searchParams }: PageProps<"/admin/inventory/import">) {
  const user = await readAdminSession();
  if (!user) redirect("/admin/login");
  if (user.role !== "Owner / Super Admin") notFound();
  const { result } = await searchParams;
  const batch = latestInventoryImport();
  if (batch?.approved_at) redirect("/admin/inventory/import/records");
  const summary = batch ? JSON.parse(String(batch.summary)) as Summary : undefined;
  const sold = summary?.locations.SOLD ?? 0;
  const physical = (summary?.laptops ?? 0) - sold;

  return (
    <main className="admin-inventory">
      <h1>Inventory migration review</h1>
      {result === "stale" && <p role="alert">The live inventory differs from the reviewed snapshot. Stage and review a fresh comparison before approving.</p>}
      {result === "service" && <p role="alert">Complete the open service jobs for these tokens before approving the import.</p>}
      {result === "invalid" && <p role="alert">The selected import batch was invalid.</p>}
      {batch && summary ? (
        <>
          <p>{String(batch.label)} · {batch.approved_at ? "Approved" : "Awaiting owner approval"}</p>
          <section className="admin-card">
            <h2>Laptop reconciliation</h2>
            <p>{summary.laptops} tokens · {physical} physical · {sold} sold</p>
            <p>PC All cached report shows {summary.cachedPhysical ?? "an unverified total"} physical laptops. Current stock follows ALL Details after approval.</p>
            <div className="admin-stock-table">
              <WorkspaceTable>
                <thead><tr><th>Location</th><th>ALL Details</th><th>Cached PC All</th></tr></thead>
                <tbody>{["Warehouse", "BLR Store", "Chennai Store", "Other"].map((location) => (
                  <tr key={location}><td>{location}</td><td>{summary.locations[location] ?? 0}</td><td>{summary.cachedLocations[location] ?? "Unverified"}</td></tr>
                ))}</tbody>
              </WorkspaceTable>
            </div>
            <p>{summary.soldStatusChanges} sold-status differences versus live · {summary.missingFromLive} workbook-only tokens · {summary.missingFromWorkbook} live-only tokens · {summary.duplicateSerials} repeated serial numbers.</p>
            <p>{Object.entries(summary.conditions).map(([condition, count]) => `${condition} ${count}`).join(" · ")}</p>
            <p>Highest issued numeric token found: {summary.highestIssued}.</p>
          </section>
          <section className="admin-card">
            <h2>Other inventory</h2>
            <Link href="/admin/inventory/import/records">Browse product and history records</Link>
            <p>{summary.products} products · {Object.values(summary.productLocations).reduce((sum, count) => sum + count, 0)} units</p>
            <p>{Object.entries(summary.productLocations).map(([location, count]) => `${location} ${count}`).join(" · ")}</p>
            <p>{Object.entries(summary.productCategories).map(([category, count]) => `${category} ${count}`).join(" · ")}</p>
          </section>
          <section className="admin-card">
            <h2>Transaction records</h2>
            <ul>{Object.entries(summary.historical).map(([sheet, count]) => (
              <li key={sheet}><details><summary>{sheet} · {count} entries</summary>
                <ul>{Object.entries(summary.historyStatuses[sheet] ?? {}).map(([status, quantity]) => <li key={status}>{status} · {quantity}</li>)}</ul>
              </details></li>
            ))}</ul>
            <p>Review any missing or inconsistent values in <Link href="/admin/administration?section=data-checks">Data Checks</Link>.</p>
          </section>
          {!batch.approved_at && <section className="admin-card">
            <h2>Owner approval</h2>
            <p>Approval applies the laptop master snapshot, keeps an audit copy of the previous token records, and makes the imported quantity stock and history available in the workspace. Changed laptop records without verified availability remain unverified.</p>
            <form action={approveImport} className="admin-import-approval">
              <input type="hidden" name="batch" value={String(batch.id)} />
              <button className="admin-primary">Approve inventory snapshot</button>
            </form>
          </section>}
        </>
      ) : <p>No workbook has been staged.</p>}
    </main>
  );
}
