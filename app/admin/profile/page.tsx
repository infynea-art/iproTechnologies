import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { readAdminSession } from "../session";
import { logout } from "../actions";
import { staffDb } from "@/lib/staff-db.mjs";
import { workspaceLoginActivity } from "@/lib/admin-workspace.mjs";
import { employeeLocations,hasWorkspacePermission,locationSettings,permissionActions,permissionModules,sensitivePermissions } from "@/lib/workspace-policy.mjs";
import { employeeLedgers,ownsWorkspace } from "@/lib/payment-ledger-access";
import { displayTimestamp } from "@/lib/date-format";
import { accountLabel,accountsPath } from "../administration/payments/statement-utils";
import { ProfileForm } from "./profile-form";
import "../administration/payments/accounts.css";

export default function ProfilePage({searchParams}:PageProps<"/admin/profile">) {
  return <Suspense fallback={<main className="admin-inventory">Loading profile…</main>}>
    <ProfileContent searchParams={searchParams}/>
  </Suspense>;
}

async function ProfileContent({searchParams}:Pick<PageProps<"/admin/profile">,"searchParams">) {
  const actor=await readAdminSession();
  if(!actor)redirect("/admin/login");
  const query=await searchParams;
  const phone=staffDb().prepare("SELECT mobile FROM workspace_users WHERE id=?").get(actor.id)?.mobile;
  const assignedSites=new Set(employeeLocations(actor.id));
  const activeSites=locationSettings().filter((site)=>site.active&&assignedSites.has(site.id)).map((site)=>site.name);
  const accounts=ownsWorkspace(actor)?[]:employeeLedgers(actor);
  const permissions=permissionModules.map((module)=>({module,actions:permissionActions.filter((action)=>hasWorkspacePermission(actor,module,action))}))
    .filter(({actions})=>actions.length);
  const sensitive=sensitivePermissions.filter((permission)=>hasWorkspacePermission(actor,"Sensitive",permission));
  return <main className="admin-inventory account-workspace" id="account">
    <header className="account-header"><div><h1>My Profile</h1><p>{actor.name} · {actor.business}</p></div></header>
    <section className="admin-card"><h2>Personal Information</h2>
      <ProfileForm key={actor.email+actor.name+String(phone)} name={actor.name} email={actor.email}
        mobile={typeof phone==="string"?phone:""} saved={query.saved==="1"}/>
    </section>
    <section className="admin-card"><h2>Workspace Access</h2>
      <dl className="admin-token-details">
        <div><dt>Role</dt><dd>{actor.role}</dd></div><div><dt>Primary Location</dt><dd>{actor.location}</dd></div>
        <div><dt>Assigned Locations</dt><dd>{ownsWorkspace(actor)?"All locations":activeSites.join(", ")||actor.location}</dd></div>
      </dl>
      <details><summary>Module permissions</summary>
        <dl className="admin-token-details">{permissions.map(({module,actions})=><div key={module}><dt>{module}</dt><dd>{actions.join(", ")}</dd></div>)}
          {sensitive.length>0&&<div><dt>Sensitive permissions</dt><dd>{sensitive.join(", ")}</dd></div>}
        </dl>
        {!permissions.length&&<p>No additional module permissions are assigned.</p>}
      </details>
    </section>
    <section className="admin-card"><h2>Payment Accounts</h2>
      {ownsWorkspace(actor)?<Link href={accountsPath}>Manage Payment Accounts and Employee Access</Link>:
        accounts.length?<><p>Open an assigned account to record transactions, reconcile its balance, or export a statement.</p>
          <ul className="account-entry-list">{accounts.map((account)=><li key={account.id}>
            <Link href={accountsPath+"/"+account.id+"?module=finance"}>{accountLabel(account)}</Link>
          </li>)}</ul></>:<p>No payment accounts are assigned to you.</p>}
    </section>
    <section className="admin-card"><h2>Sign-in Activity</h2>
      <ul className="account-entry-list">{workspaceLoginActivity(actor.id).map(({id,action,occurred_at})=><li key={id}>
        {({owner_created:"Owner account created",signed_in:"Signed in",signed_out:"Signed out",signed_out_all:"Signed out on all devices",profile_updated:"Profile updated"} as Record<string,string>)[action]??action} · {displayTimestamp(occurred_at*1000)}
      </li>)}</ul>
      <form className="account-actions" action={logout}>
        <button name="device" value="current">Sign out</button><button name="device" value="all">Sign out on all devices</button>
      </form>
    </section>
  </main>;
}
