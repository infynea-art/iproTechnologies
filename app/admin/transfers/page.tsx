import { canViewFullWorkspace } from "@/lib/workspace-policy.mjs";
import { EmployeeModule } from "@/app/admin/employee-module";
import { OperationHistory } from "./operation-history";
import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { readAdminSession } from "@/app/admin/session";

export default function TransfersPage(props: PageProps<"/admin/transfers">) {
  return <Suspense fallback={<p className="admin-inventory" role="status">Loading stock operations…</p>}><TransfersContent {...props} /></Suspense>;
}

async function TransfersContent({searchParams}:PageProps<"/admin/transfers">) {
  const owner=await readAdminSession();
  if(!owner)redirect("/admin/login");
  if(!canViewFullWorkspace(owner))return <EmployeeModule actor={owner} module="Stock Operations" path="/admin/transfers" query={await searchParams}/>;
  const params=await searchParams;

  return <main className="admin-inventory admin-transfers">
    <nav className="admin-pagination" aria-label="Stock operation actions">
      <Link href="/admin/transfers/new">New Move</Link><Link href="/admin/stock/in">Stock IN</Link><Link href="/admin/inventory?status=service">Service List</Link>
    </nav>
    <h1>Stock Operations History</h1>
    {params.result==="deleted"&&<p role="status">Move deleted and stock restored.</p>}
    <OperationHistory params={params}/>
  </main>;
}
