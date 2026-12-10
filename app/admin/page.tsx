import { Suspense } from "react";
import { notFound,redirect } from "next/navigation";
import { readAdminSession } from "./session";
import { Dashboard } from "./dashboard/dashboard";
import "./dashboard/dashboard.css";
import { StorefrontSettings } from "./storefront/settings";
import { hasWorkspacePermission } from "@/lib/workspace-policy.mjs";

export default function AdminPage({searchParams}:PageProps<"/admin">) {
  return <Suspense fallback={<main className="admin-dashboard-main" role="status">Loading workspace…</main>}>
    <AdminContent searchParams={searchParams}/>
  </Suspense>;
}

async function AdminContent({searchParams}:Pick<PageProps<"/admin">,"searchParams">) {
  const user=await readAdminSession();
  if(!user)redirect("/admin/login");
  const query=await searchParams;
  if(query.section==="reports")redirect("/admin/reports");
  if(query.section==="storefront") {
    if(!hasWorkspacePermission(user,"Storefront","View"))notFound();
    return <StorefrontSettings user={user} query={query}/>;
  }
  return <Dashboard user={user} query={query}/>;
}
