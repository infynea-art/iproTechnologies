import { dashboardAccess,canViewTransactions } from "@/lib/dashboard/data";
import { employeeSubmenus } from "@/lib/employee-navigation";
import { b2bAccess,scopedGeography } from "@/lib/b2b/store";
import { employeeLedgers,ownsWorkspace } from "@/lib/payment-ledger-access";
import type { Metadata } from "next";
import { Suspense, type ReactNode } from "react";
import { readAdminSession } from "./session";
import { provisionPaymentAccounts } from "@/lib/workspace-sales.mjs";
import { canStartWorkspaceOperation,canConfirmWorkspaceOperation,canViewWorkspaceService,hasWorkspacePermission,permissionModules } from "@/lib/workspace-policy.mjs";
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
  return <WorkspaceNavigation canMoveStock={canConfirmWorkspaceOperation(user,"Stock Operations")} canCreateSales={canStartWorkspaceOperation(user,"Sales")} canCreateComponents={canStartWorkspaceOperation(user,"Components")} submenus={employeeSubmenus(user)} canTransactions={canViewTransactions(dashboardAccess(user))} b2bStateIds={b2bAccess(user)?scopedGeography(user).filter(row=>row.level===0).map(row=>row.id):[]} owner={user.role === "Owner / Super Admin"} visibleModules={permissionModules.filter(module=>hasWorkspacePermission(user,module,"View"))} canService={hasWorkspacePermission(user,"Service & QC","View")} canAdministration={hasWorkspacePermission(user,"Administration","View")}
    canAudit={hasWorkspacePermission(user,"Audit","View")} canLedgers={!ownsWorkspace(user)&&employeeLedgers(user).length>0} canStorefront={hasWorkspacePermission(user,"Storefront","View")} canEnterService={canViewWorkspaceService(user)&&hasWorkspacePermission(user,"Service & QC","Create")}>
    {children}
  </WorkspaceNavigation>;
}
