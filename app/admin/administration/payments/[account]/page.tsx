import { AmountInput } from "@/app/components/amount-input";
import { canAccessLedger,ledgerDestinationAllowed,ledgerLocations,ownsWorkspace } from "@/lib/payment-ledger-access";
import { randomUUID } from "node:crypto";
import { Suspense } from "react";
import Link from "next/link";
import { notFound,redirect } from "next/navigation";
import { readAdminSession } from "@/app/admin/session";
import { WorkspaceTable } from "@/app/admin/workspace-table";
import { StoreIcon } from "@/app/store-icon";
import { DateInput } from "@/app/components/date-input";
import { displayDate,displayTimestamp } from "@/lib/date-format";
import { dateToday,locationLabel } from "@/lib/service-workflow";
import { saleLocations,salePaymentAccounts,provisionPaymentAccounts } from "@/lib/workspace-sales.mjs";
import { accountStatement,archivedAccountPayments,financeEntries } from "@/lib/workspace-finance";
import { accountAudit,accountLedgerRows,affectAccount,ledgerDelta,reconciliations, type LedgerKind,type LedgerRow } from "@/lib/account-ledger";
import { AccountDialog,EntryForm,LedgerActionForm,PrintStatement } from "../account-controls";
import { accountsPath,accountLabel,accountMoney } from "../statement-utils";
import { readStatementPeriod,StatementFilters } from "../statement-filters";
import { postLedgerEntry,recordReconciliation } from "./actions";
import "../accounts.css";

const quickActions=[
  {kind:"receipt",label:"Amount IN",icon:"paymentIn",tone:"green"},
  {kind:"expense",label:"Amount OUT",icon:"paymentOut",tone:"red"},
  {kind:"transfer",label:"Account Transfer",icon:"transfer",tone:"blue"},
] as const;
const monthLabel=new Intl.DateTimeFormat("en-IN",{month:"long",year:"numeric",timeZone:"UTC"});
const shiftMonth=(month:string,shift:number)=>{
  const date=new Date(month+"-01T00:00:00Z");
  date.setUTCMonth(date.getUTCMonth()+shift);
  return date.toISOString().slice(0,7);
};

export default function AccountPage(props:PageProps<"/admin/administration/payments/[account]">) {
  return <Suspense fallback={<p className="admin-inventory" role="status">Loading account ledger…</p>}><AccountContent {...props}/></Suspense>;
}

async function AccountContent({params,searchParams}:PageProps<"/admin/administration/payments/[account]">) {
  const owner=await readAdminSession();
  if(!owner)redirect("/admin/login");
  const admin=ownsWorkspace(owner);
  const employeeId=owner.id;
  if(admin)provisionPaymentAccounts();
  const {account:identifier}=await params;
  if(!/^-?\d+$/.test(identifier))notFound();
  const allAccounts=salePaymentAccounts(true);
  const accounts=allAccounts.filter((account)=>canAccessLedger(owner,account));
  const account=accounts.find(({id})=>id===Number(identifier));
  if(!account)notFound();
  const path=`${accountsPath}/${account.id}`;
  const query=await searchParams;
  const period=readStatementPeriod((key)=>query[key]);
  const today=dateToday();
  const entries=financeEntries();
  const statement=accountStatement(entries,account.id,period.from,period.to);
  const live=accountStatement(entries,account.id,"",today).balance;
  const manual=accountLedgerRows().filter((row)=>affectAccount(row,account.id)&&
    (row.status!=="draft"||admin||row.owner===owner.id&&row.account===account.id));
  const manualById=new Map(manual.map((row)=>[row.id,row]));
  const search=typeof query.q==="string"?query.q.trim().toLowerCase():"";
  const shown=statement.rows.filter((row)=>!search||
    [row.date,displayDate(row.date),row.description,row.party,row.label,row.reference,row.notes,manualById.get(row.key)?.author,
      accountMoney(row.inAmount),accountMoney(row.outAmount),String((row.inAmount||row.outAmount)/100)]
      .some((value)=>value?.toLowerCase().includes(search)));
  const drafts=manual.filter(({status})=>status==="draft");
  const reversed=manual.filter(({status})=>status==="reversed");
  const context:Record<string,string>=query.module==="finance"?{module:"finance"}:{};
  const monthHref=(month:string)=>path+"?"+new URLSearchParams({month,...context});
  const exportHref=(format:string)=>path+"/export?"+new URLSearchParams({format,from:period.from,to:period.to});
  const currentMonth=today.slice(0,7);
  const datedMonths=entries.filter((row)=>row.kind!=="closing"&&(row.account===account.id||row.destination===account.id))
    .map(({date})=>date.slice(0,7)).filter((month)=>/^\d{4}-(0[1-9]|1[0-2])$/.test(month));
  const earliest=[currentMonth,...datedMonths].sort()[0];
  const months:string[]=[];
  for(let month=currentMonth;month>=earliest;month=shiftMonth(month,-1))months.push(month);
  const monthStatements=months.map((month)=>({month,...accountStatement(entries,account.id,month+"-01",readStatementPeriod((key)=>key==="month"?month:"").to)}));
  const history=reconciliations(account.id);
  const imported=archivedAccountPayments(account,period.from,period.to);
  const post=postLedgerEntry.bind(null,account.id);
  const reconcile=recordReconciliation.bind(null,account.id);
  const renderEntry=(kind:LedgerKind,entry?:LedgerRow)=>{
    const source=entry?accounts.find(({id})=>id===entry.account)??account:account;
    const locations=admin?[]:ledgerLocations(owner,source);
    const destinationAccounts=allAccounts.filter((row)=>ledgerDestinationAllowed(owner,source,row));
    if(kind==="transfer"&&!destinationAccounts.some(({id})=>id!==source.id))return <p>No transfer destination is available. The owner can approve destinations in Payment Accounts.</p>;
    return <EntryForm action={post} request={randomUUID()} account={source} accounts={destinationAccounts}
      kind={kind} today={today}
      location={locations.find((site)=>site===owner.location||locationLabel(site)===owner.location)||locations[0]||source.location||saleLocations.find((site)=>site===owner.location||locationLabel(site)===owner.location)||"Bangalore store"}
      balance={source.id===account.id?live:accountStatement(entries,source.id,"",today).balance}
      previousDelta={entry?ledgerDelta(entry,source.id):0} entry={entry}/>;
  };

  function manualMenu(row:LedgerRow) {
    const delta=ledgerDelta(row,account!.id);
    const ownDraft=row.status==="draft"&&row.account===account!.id&&row.owner===employeeId;
    const canEdit=admin||ownDraft;
    const intents=admin?["duplicate",...(row.status==="draft"?["delete-draft"]:row.status==="posted"?["move-draft","reverse"]:[])]:ownDraft?["delete-draft"]:[];
    return <>
      {canEdit&&row.status!=="reversed"&&accounts.find(({id})=>id===row.account)?.active&&
        <AccountDialog label="Edit Transaction">{renderEntry(row.kind,row)}</AccountDialog>}
      {intents.map((intent)=>{
        const label=({"duplicate":"Duplicate as Draft","delete-draft":"Delete Draft","move-draft":"Move to Draft","reverse":"Delete / Reverse"} as Record<string,string>)[intent];
        return <AccountDialog key={intent} label={label}>
          <LedgerActionForm action={post} request={randomUUID()}>
            <input type="hidden" name="entry" value={row.id}/><input type="hidden" name="version" value={row.version}/>
            {row.status==="posted"&&intent!=="duplicate"&&<>
              <p>Current {accountMoney(live)} · After {accountMoney(live-delta)}</p>
              {row.destination&&<p>Both transfer accounts will be updated by {accountMoney(row.amount)}.</p>}
              <label className="admin-field">Reason<input name="reason" required maxLength={500}/></label>
            </>}
            {intent==="delete-draft"&&<p>This draft will be permanently deleted.</p>}
            <button className="admin-primary" name="intent" value={intent}>Confirm {label}</button>
          </LedgerActionForm>
        </AccountDialog>;
      })}
      {(admin||ownDraft)&&<AccountDialog label="Correction History"><ul>{accountAudit(row.id).map((item)=><li key={item.request}>
        {displayTimestamp(item.date*1000)} · {item.author} · {item.action}{item.reason&&` · ${item.reason}`}
      </li>)}</ul></AccountDialog>}
    </>;
  }

  return <main className="admin-inventory account-workspace">
    <header className="account-header">
      <div><h1>{accountLabel(account)}</h1><p>{displayDate(period.from)} to {displayDate(period.to)}{!account.active&&" · Inactive"}</p></div>
      <nav className="account-actions account-print-hide" aria-label="Account navigation">
        <Link href={accountsPath+(query.module==="finance"?"?module=finance":"")}>Payment Accounts</Link>
        <Link href={monthHref(shiftMonth(period.month,-1))}>Previous Month</Link>
        <Link href={monthHref(shiftMonth(period.month,1))}>Next Month</Link>
      </nav>
    </header>
    <section className="admin-card" aria-label="Account Balance Summary">
      <dl className="account-summary">{[
        ["Opening Balance",statement.opening,""],["Total Amount IN",statement.incoming,"account-in"],
        ["Total Amount OUT",statement.outgoing,"account-out"],["Remaining Balance",statement.balance,""],
      ].map(([title,value,color])=><div key={title}><dt>{title}</dt><dd className={String(color)}>{accountMoney(Number(value))}</dd></div>)}</dl>
    </section>
    <section className="admin-card account-print-hide">
      <h2>Quick Transaction Actions</h2>
      <div className="account-quick-actions">
        {account.active&&quickActions.map(({kind,label,icon,tone})=><AccountDialog key={kind} label={label} icon={icon} tone={tone} autoOpen={query.quick===kind}>{renderEntry(kind)}</AccountDialog>)}
        <AccountDialog label="Reconcile Account" icon="condition" tone="teal"><LedgerActionForm action={reconcile} request={randomUUID()}>
          <p>Current recorded balance <strong>{accountMoney(live)}</strong></p>
          <DateInput className="admin-field" name="date" label="Reconciliation Date" defaultValue={today} required/>
          <label className="admin-field">Actual Verified Balance<AmountInput name="actual" required/></label>
          <label className="admin-field">Verified By<input value={owner.name} readOnly/></label>
          <label className="admin-field">Remarks<textarea name="notes" maxLength={500}/></label>
          <button className="admin-primary">Save Reconciliation</button>
        </LedgerActionForm></AccountDialog>
        <details className="account-menu account-quick-export"><summary className="account-quick-tile" data-tone="violet"><span className="account-quick-icon"><StoreIcon name="download"/></span><span>Export Statement</span></summary><div className="account-menu-items">
          <Link href={exportHref("excel")}>Excel</Link><Link href={exportHref("pdf")}>PDF</Link><PrintStatement/>
        </div></details>
      </div>
    </section>
    <section className="admin-card">
      <h2>Monthly Transaction Ledger</h2>
      <StatementFilters path={path} query={query} search="Date, description, employee or reference"/>
      <div className="admin-stock-table account-ledger"><WorkspaceTable columnFilters>
        <thead><tr>{["S.NO","Date","Transaction In","Name / Description","Amount IN","Amount OUT","Remaining Balance","Actions"].map((label)=><th key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody>
          <tr className="account-opening"><td>—</td><td>{displayDate(period.from)}</td><th scope="row" colSpan={4}>Opening Balance</th><td>{accountMoney(statement.opening)}</td><td/></tr>
          {!shown.length&&<tr><td colSpan={8}>{search?"No matching transactions.":"No transactions in this period."}</td></tr>}
          {shown.map((row)=>{
            const record=manualById.get(row.key);
            const otherId=row.account===account.id?row.destination:row.account;
            const other=allAccounts.find(({id})=>id===otherId);
            return <tr key={row.key}><td>{row.index}</td><td>{displayDate(row.date)}</td><td>{row.label}</td>
              <td>{[row.party,row.description].filter(Boolean).join(" · ")}{row.kind==="transfer"&&other&&<small>{row.inAmount?"From":"To"} {accountLabel(other)}</small>}{row.reference&&<small>{row.reference}</small>}{record?.author&&<small>Recorded by {record.author}</small>}</td>
              <td className="account-in">{row.inAmount?accountMoney(row.inAmount):"—"}</td>
              <td className="account-out">{row.outAmount?accountMoney(row.outAmount):"—"}</td><td>{accountMoney(row.balance)}</td>
              <td className="account-print-hide"><details className="account-menu account-row-menu"><summary aria-label={`Actions for transaction ${row.index}`}>⋯</summary>
                <div className="account-menu-items">
                  <AccountDialog label="View Details"><dl className="admin-token-details">
                    {[["Date",displayDate(row.date)],["Category",row.label],["Party",row.party],["Description",row.description],
                      ["Reference",row.reference],["Location",row.location],["Remarks",row.notes],["Recorded By",record?.author],["Amount",accountMoney(row.inAmount||row.outAmount)]]
                      .filter(([,value])=>value).map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
                  </dl></AccountDialog>
                  {record&&manualMenu(record)}
                  {admin&&row.href&&<Link href={row.href}>View Original Transaction</Link>}
                </div>
              </details></td>
            </tr>;
          })}
        </tbody>
        <tfoot><tr><th scope="row" colSpan={4}>Period Totals and Closing Balance</th>
          <td className="account-in">{accountMoney(statement.incoming)}</td><td className="account-out">{accountMoney(statement.outgoing)}</td>
          <td><strong>{accountMoney(statement.balance)}</strong></td><td/>
        </tr></tfoot>
      </WorkspaceTable></div>

    </section>
    {(drafts.length>0||reversed.length>0)&&<section className="admin-card account-print-hide">
      <h2>Drafts and Reversed Entries</h2>
      <ul className="account-entry-list">{[...drafts,...reversed].map((row)=><li key={row.id}>
        <span>{displayDate(row.date)} · {row.description} · {accountMoney(row.amount)} · {row.status}</span>
        <div className="account-actions">{manualMenu(row)}</div>
      </li>)}</ul>
    </section>}
    <section className="admin-card account-print-hide">
      <h2>Monthly History</h2>
      <div className="admin-stock-table"><WorkspaceTable columnFilters>
        <thead><tr>{["Month","Opening Balance","Total Amount IN","Total Amount OUT","Closing Balance"].map((label)=><th key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody>{monthStatements.map((month)=><tr key={month.month}><td><Link href={monthHref(month.month)}>{monthLabel.format(new Date(month.month+"-01T00:00:00Z"))}</Link></td>
          {[month.opening,month.incoming,month.outgoing,month.balance].map((value,index)=><td key={index}>{accountMoney(value)}</td>)}
        </tr>)}</tbody>
      </WorkspaceTable></div>
    </section>
    {imported.length>0&&<section className="admin-card">
      <h2>Recorded Payments</h2>
      <div className="admin-stock-table"><WorkspaceTable columnFilters>
        <thead><tr>{["Payment Date","Token","Amount (INR)"].map((label)=><th scope="col" key={label}>{label}</th>)}</tr></thead>
        <tbody>{imported.map((entry)=><tr key={entry.source_row}><td>{displayDate(entry.date)}</td><td>{entry.token||"—"}</td>
          <td>{entry.amount}</td>
        </tr>)}</tbody>
      </WorkspaceTable></div>
    </section>}
    <section className="admin-card account-print-hide">
      <h2>Reconciliation History</h2>
      {history.length?<div className="admin-stock-table"><WorkspaceTable columnFilters>
        <thead><tr>{["Date","Recorded Balance","Actual Balance","Difference","Verified By","Remarks"].map((label)=><th key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody>{history.map((row)=><tr key={row.id}><td>{displayDate(row.date)}</td><td>{accountMoney(row.recorded)}</td><td>{accountMoney(row.actual)}</td>
          <td>{accountMoney(row.actual-row.recorded)}</td><td>{row.verified}</td><td>{row.notes||"—"}</td>
        </tr>)}</tbody>
      </WorkspaceTable></div>:<p>No reconciliations recorded.</p>}
    </section>
  </main>;
}
