import { employeeLedgers,ownsWorkspace } from "@/lib/payment-ledger-access";
import { locationSettings,masterOptions,paymentAccountScope,transactionLocationsFor } from "@/lib/workspace-policy.mjs";
import { employees } from "@/lib/workspace-administration";
import { WorkspaceTable } from "@/app/admin/workspace-table";
import { ConfirmForm } from "@/app/admin/confirm-form";
import { Suspense } from "react";
import Link from "next/link";
import { readAdminSession } from "@/app/admin/session";
import { notFound, redirect } from "next/navigation";
import { provisionPaymentAccounts, saleLocations, salePaymentAccounts } from "@/lib/workspace-sales.mjs";
import { accountStatement, financeEntries } from "@/lib/workspace-finance";
import { displayDate } from "@/lib/date-format";
import { savePaymentAccount,changePaymentAccountStatus,saveLedgerAssignments } from "./actions";
import { accountLabel, accountMoney, accountsPath } from "./statement-utils";
import { readStatementPeriod, StatementFilters } from "./statement-filters";
import { AccountDialog } from "./account-controls";
import "./accounts.css";

export default function PaymentAccountsPage(props: PageProps<"/admin/administration/payments">) {
  return <Suspense fallback={<p className="admin-inventory" role="status">Loading payment accounts…</p>}>
    <PaymentAccountsPageContent {...props} />
  </Suspense>;
}

async function PaymentAccountsPageContent({ searchParams }: PageProps<"/admin/administration/payments">) {
  const owner = await readAdminSession();
  if (!owner) redirect("/admin/login");
  const admin=ownsWorkspace(owner);
  if(admin)provisionPaymentAccounts();
  const all=employeeLedgers(owner,true);
  if(!admin&&!all.length)notFound();
  const staff=admin?employees().filter((row)=>row.enabled&&row.role_id!=="owner"):[];
  const query = await searchParams;
  const { result }=query;
  const period=readStatementPeriod((key)=>query[key]);
  const search=typeof query.q==="string"?query.q.trim().toLowerCase():"";

  const entries=financeEntries();
  const inactive=admin&&query.status==="inactive";
  const accounts=all.filter((account)=>account.active!==inactive&&accountLabel(account).toLowerCase().includes(search))
    .map((account)=>({account,statement:accountStatement(entries,account.id,period.from,period.to)}))
    .sort((a,b)=>{
      if(query.sort==="balance")return b.statement.balance-a.statement.balance;
      if(query.sort==="in")return b.statement.incoming-a.statement.incoming;
      if(query.sort==="out")return b.statement.outgoing-a.statement.outgoing;
      return accountLabel(a.account).localeCompare(accountLabel(b.account));
    });
  const statementQuery=new URLSearchParams({month:period.month,year:period.year,from:period.from,to:period.to,...(query.module==="finance"?{module:"finance"}:{})});

  return <main className="admin-inventory account-workspace">
    {admin&&query.add==="1"&&<section className="admin-card"><h2>Add Account</h2><AccountForm finance={query.module==="finance"}/></section>}
    <header className="account-header"><div><h1>Payment Accounts</h1><p>{displayDate(period.from)} to {displayDate(period.to)}</p></div>
      {admin&&<div className="account-actions"><Link href="/admin/finance">Finance Overview</Link>
        <Link href={accountsPath+(inactive?"":"?status=inactive")}>{inactive?"Active Accounts":"Inactive Accounts"}</Link>
        <AccountDialog label="Add Account"><AccountForm finance={query.module==="finance"}/></AccountDialog>
      </div>}
    </header>
    {result === "access-saved" && <p role="status">Employee ledger access updated.</p>}
    {result === "access-invalid" && <p role="alert">Check the selected account and employees.</p>}
    {result === "saved" && <p role="status">Payment account added.</p>}
    {result === "updated" && <p role="status">Payment account updated.</p>}
    {result === "invalid" && <p role="alert">Check the account details and use a unique account name.</p>}
    <section className="admin-card">
      <StatementFilters path={accountsPath} query={query} search="Account name" sort/>
      {accounts.length?<div className="admin-stock-table"><WorkspaceTable columnFilters>
        <thead><tr>{["S.NO","Account Name","Opening Balance","Amount IN","Amount OUT","Remaining Balance","Actions"].map((label)=><th scope="col" key={label}>{label}</th>)}</tr></thead>
        <tbody>{accounts.map(({account,statement},index)=><tr key={account.id}>
          <td>{index+1}</td>
          <th scope="row"><Link href={`${accountsPath}/${account.id}?${statementQuery}`}>{accountLabel(account)}</Link></th>
          <td>{accountMoney(statement.opening)}</td><td className="account-in">{accountMoney(statement.incoming)}</td>
          <td className="account-out">{accountMoney(statement.outgoing)}</td><td><strong>{accountMoney(statement.balance)}</strong></td>
          <td>{admin?<div className="account-actions">
            <AccountDialog label="Manage Ledger Access">
              <form className="account-form" action={saveLedgerAssignments}>
                <input type="hidden" name="account" value={account.id}/>
                <p>{accountLabel(account)}</p>
                <p>Selected employees can view the full ledger, record transactions, reconcile and export statements for this account. Posting follows their assigned locations.</p>
                <fieldset><legend>Employees with ledger access</legend>
                  {staff.length?staff.map((person)=><label className="admin-check" key={person.id}>
                    <input type="checkbox" name="ledgerEmployee" value={person.id}
                      defaultChecked={paymentAccountScope(account.id).ledgerEmployees.includes(person.id)}/>
                    {person.name} · {person.email}
                  </label>):<p>No active employees.</p>}
                </fieldset>
                <details><summary>Allowed transfer destinations</summary>
                  <p>Employees can send funds to these accounts without access to their ledgers.</p>
                  {all.filter((item)=>item.active&&item.id!==account.id).map((item)=><label className="admin-check" key={item.id}>
                    <input type="checkbox" name="transferDestination" value={item.id}
                      defaultChecked={paymentAccountScope(account.id).transferDestinations.includes(item.id)}/>
                    {accountLabel(item)}
                  </label>)}
                </details>
                <button className="admin-primary">Save Ledger Access</button>
              </form>
            </AccountDialog>
            {account.method!=="Cash"&&<>
              <AccountDialog label="Edit Account"><AccountForm account={account} finance={query.module==="finance"}/></AccountDialog>
              <ConfirmForm action={changePaymentAccountStatus} confirmation={account.active?"deactivate this payment account":"activate this payment account"}>
                <input type="hidden" name="id" value={account.id}/><input type="hidden" name="active" value={account.active?"no":"yes"}/>
                <button>{account.active?"Deactivate":"Activate"}</button>
              </ConfirmForm>
            </>}
          </div>:<Link href={`${accountsPath}/${account.id}?${statementQuery}`}>Open Ledger</Link>}</td>
        </tr>)}</tbody>
      </WorkspaceTable></div>:<p>No matching accounts.</p>}
    </section>
  </main>;
}

function AccountForm({account,finance}:{account?:ReturnType<typeof salePaymentAccounts>[number];finance:boolean}) {
  const scope=account?paymentAccountScope(account.id):undefined;
  const staff=employees().filter((row)=>row.enabled&&row.role_id!=="owner");
  return <form className="account-form" action={savePaymentAccount}>
    <input type="hidden" name="saveAccess" value="yes"/>
    {finance&&<input type="hidden" name="module" value="finance"/>}
    {account&&<input type="hidden" name="id" value={account.id}/>}
    <label className="admin-field">Account Name<input name="name" required maxLength={100} defaultValue={account?.name}/></label>
    <label className="admin-field">Payment Method<select name="method" defaultValue={account?.method}>{masterOptions("Payment Methods").filter((method)=>method!=="Cash").map((method)=><option key={method}>{method}</option>)}</select></label>
    <label className="admin-field">Location<select name="location" defaultValue={account?.location??""}>
      <option value="">All Locations</option>{transactionLocationsFor("sales",saleLocations).map((location)=><option key={location}>{location}</option>)}
    </select></label>
    <fieldset><legend>Allowed Locations</legend>
      {locationSettings().filter((row)=>row.active).map((row)=><label className="admin-check" key={row.id}>
        <input type="checkbox" name="accessLocation" value={row.stockName} defaultChecked={scope?.locations.includes(row.stockName)}/>{row.name}
      </label>)}
    </fieldset>
    {staff.length>0&&<fieldset><legend>Allowed Employees</legend>
      {staff.map((row)=><label className="admin-check" key={row.id}><input type="checkbox" name="accessEmployee" value={row.id} defaultChecked={scope?.employees.includes(row.id)}/>{row.name}</label>)}
    </fieldset>}
    <button className="admin-primary">{account?"Save Changes":"Add Account"}</button>
  </form>;
}
