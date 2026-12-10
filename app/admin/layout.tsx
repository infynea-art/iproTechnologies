import { employeeLedgers,ownsWorkspace } from "@/lib/payment-ledger-access";
import type { Metadata } from "next";
import { Suspense, type ReactNode } from "react";
import { readAdminSession } from "./session";
import { provisionPaymentAccounts } from "@/lib/workspace-sales.mjs";
import { canViewWorkspaceService,hasWorkspacePermission } from "@/lib/workspace-policy.mjs";
import { WorkspaceNavigation } from "./workspace-navigation";
import "./workspace.css";
import "./workspace-mobile.css";

export const metadata: Metadata = {
  title: "iPro Workspace",
  robots: { index: false, follow: false },
};

export default function AdminLayout({ children }: { children: ReactNode }) {
  return <div className="ipro-admin">
    <Suspense fallback={<p className="admin-inventory" role="status">Loading workspace…</p>}>
      <WorkspaceLayout>{children}</WorkspaceLayout>
    </Suspense>
  </div>;
}

async function WorkspaceLayout({children}: {children:ReactNode}) {
  const user = await readAdminSession();
  if (!user) return children;
  if(user.role==="Owner / Super Admin")provisionPaymentAccounts();
  return <WorkspaceNavigation owner={user.role === "Owner / Super Admin"} canService={canViewWorkspaceService(user)} canAdministration={hasWorkspacePermission(user,"Administration","View")}
    canAudit={hasWorkspacePermission(user,"Audit","View")} canLedgers={!ownsWorkspace(user)&&employeeLedgers(user).length>0} canStorefront={hasWorkspacePermission(user,"Storefront","View")} canEnterService={hasWorkspacePermission(user,"Service & QC","Create")}>
    {children}
  </WorkspaceNavigation>;
}
