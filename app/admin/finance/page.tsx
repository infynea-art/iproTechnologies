import { AmountInput } from "@/app/components/amount-input";
import { ownsWorkspace } from "@/lib/payment-ledger-access";
import { EmployeeModule } from "@/app/admin/employee-module";
import { transactionLocationsFor } from "@/lib/workspace-policy.mjs";
import { randomUUID } from "node:crypto";
import { Suspense } from "react";
import Form from "next/form";
import Link from "next/link";
import { redirect } from "next/navigation";
import { WorkspaceTable } from "@/app/admin/workspace-table";
import { DateInput } from "@/app/components/date-input";
import { StoreIcon } from "@/app/store-icon";
import { readAdminSession } from "@/app/admin/session";
import { displayDate } from "@/lib/date-format";
import { dateToday, locationLabel } from "@/lib/service-workflow";
import { financeEntries, financeSales, recordedBalance } from "@/lib/workspace-finance";
import { saleLocations, salePaymentAccounts } from "@/lib/workspace-sales.mjs";
import { postFinanceEntry } from "./actions";
import "./finance.css";

const path="/admin/finance";
const money=new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR",maximumFractionDigits:2});
const amount=(paise:number)=>money.format(paise/100);
const periods=[["month","This Month"],["today","Today"],["all","All Dates"]] as const;
const accountName=(account:{name:string;method:string;location:string})=>account.method==="Cash"&&account.name==="Cash"
  ? locationLabel(account.location)+" Cash" : account.name||account.method;
const manualActions=[["expense","Add Expense"],["transfer","Account Transfer"],["closing","Cash Closing"]] as const;

export default function FinancePage(props:PageProps<"/admin/finance">) {
  return <Suspense fallback={<p className="admin-inventory" role="status">Loading finance…</p>}><FinanceContent {...props}/></Suspense>;
}

async function FinanceContent({searchParams}:PageProps<"/admin/finance">) {
  const owner=await readAdminSession();
  if(!owner)redirect("/admin/login");
  if(!ownsWorkspace(owner))return <EmployeeModule actor={owner} module="Finance" path="/admin/finance" query={await searchParams}/>;

  const query=await searchParams;
  const today=dateToday();
  const period=periods.find(([id])=>id===query.period)?.[0]??"month";
  const from=period==="today"?today:period==="month"?today.slice(0,7)+"-01":"";
  const locations=transactionLocationsFor("sales",saleLocations);
  const location=typeof query.location==="string"&&locations.includes(query.location)?query.location:"";
  const action=manualActions.find(([id])=>id===query.action);
  const href=(update:Record<string,string>={})=>path+"?"+new URLSearchParams({period,location,...update});
  const accounts=salePaymentAccounts();
  const shownAccounts=accounts.filter((account)=>!location||account.location===location||account.shared);
  const selectedAccount=shownAccounts.find((account)=>String(account.id)===query.account);
  const entries=financeEntries();
  const periodEntries=entries.filter((entry)=>entry.kind!=="opening"&&entry.date>=from&&entry.date<=today&&(!location||
    entry.location===location||accounts.some((account)=>account.id===entry.destination&&account.location===location)));
  const recent=periodEntries.filter((entry)=>!selectedAccount||entry.account===selectedAccount.id||entry.destination===selectedAccount.id)
    .sort((a,b)=>b.date.localeCompare(a.date)||b.key.localeCompare(a.key,"en",{numeric:true}));
  const showAll=query.list==="all";
  const table=query.table==="1";
  const sales=financeSales(location,from,today);
  const metrics=[
    ["Total Sales","cart",sales.sales,"blue"],
    ["Money Received","wallet",periodEntries.reduce((sum,entry)=>sum+(entry.kind==="receipt"?entry.amount:0),0),"green"],
    ["Total Expenses","condition",-periodEntries.reduce((sum,entry)=>sum+(entry.kind==="expense"?entry.amount:0),0),"red"],
    ["Customer Outstanding","history",sales.outstanding,"gold"],
  ] as const;
  const salesQuery=new URLSearchParams({module:"finance",status:"outstanding",location});
  const actions=[
    ["Receive Payment","wallet","/admin/sales?"+salesQuery],
    ["Add Expense","condition",href({action:"expense"})+"#finance-entry"],
    ["Account Transfer","transfer",href({action:"transfer"})+"#finance-entry"],
    ["Record Refund","history","/admin/replacements?module=finance&mode=refund"],
    ["Add Account","box","/admin/administration/payments?module=finance&add=1"],
    ["Cash Closing","condition",href({action:"closing"})+"#finance-entry"],
  ] as const;

  return <main className="admin-inventory finance-workspace">
    <header className="finance-heading">
      <div><h1>Finance Overview</h1><p>Manage business payments and expenses.</p><Link href="/admin/b2b/export?report=Customer+Outstanding">Export B2B Outstanding</Link></div><StoreIcon name="wallet"/>
    </header>
    {query.result==="saved"&&<p role="status">Finance entry recorded.</p>}
    {query.result==="invalid"&&<p role="alert">Check the date, amount and accounts. Cash closing can be recorded once per account per day.</p>}
    <Form key={href()} action={path} className="finance-filters">
      <label className="admin-field"><span className="finance-visually-hidden">Date range</span>
        <select name="period" defaultValue={period}>{periods.map(([id,label])=><option key={id} value={id}>{label}</option>)}</select>
      </label>
      <label className="admin-field"><span className="finance-visually-hidden">Location</span>
        <select name="location" defaultValue={location}><option value="">All Locations</option>
          {locations.map((site)=><option key={site} value={site}>{locationLabel(site)}</option>)}
        </select>
      </label>
      <button className="admin-primary">Apply</button>
    </Form>
    <dl className="finance-metrics">{metrics.map(([label,icon,value,tone])=><div key={label} className={tone}>
      <StoreIcon name={icon}/><dt>{label}</dt><dd>{amount(value)}</dd>
    </div>)}</dl>

    <section className="admin-card">
      <h2>Quick Actions</h2>
      <div className="finance-actions">{actions.map(([label,icon,url])=><Link href={url} key={label}>
        <StoreIcon name={icon}/>{label}
      </Link>)}</div>
    </section>
    {action&&<section id="finance-entry" className="admin-card">
      <div className="finance-section-heading"><h2>{action[1]}</h2><Link href={href()}>Close</Link></div>
      <form className="finance-entry" action={postFinanceEntry}>
        <input type="hidden" name="period" value={period}/><input type="hidden" name="location" value={location}/>
        <input type="hidden" name="kind" value={action[0]}/><input type="hidden" name="request" value={randomUUID()}/>
        <DateInput className="admin-field" label="Date" name="date" defaultValue={today} required/>
        {action[0]!=="closing"&&<label className="admin-field">Transaction Location<select name="transactionLocation" defaultValue={location||"Bangalore store"}>
          {locations.map((site)=><option key={site} value={site}>{locationLabel(site)}</option>)}
        </select></label>}
        <label className="admin-field">{action[0]==="transfer"?"From Account":"Account"}<select name="account" required defaultValue="">
          <option value="" disabled>Select account</option>
          {shownAccounts.filter((account)=>action[0]!=="closing"||account.method==="Cash").map((account)=><option key={account.id} value={account.id}>{account.name} · {locationLabel(account.location)}</option>)}
        </select></label>
        {action[0]==="transfer"&&<label className="admin-field">To Account<select name="destination" required defaultValue="">
          <option value="" disabled>Select account</option>
          {accounts.map((account)=><option key={account.id} value={account.id}>{account.name} · {locationLabel(account.location)}</option>)}
        </select></label>}
        <label className="admin-field">{action[0]==="closing"?"Counted cash":"Amount"}<AmountInput name="amount" min={action[0]==="closing"?"0":"0.01"} max="99999999.99" required/></label>
        <label className="admin-field">Notes<input name="notes" required maxLength={500}/></label>
        <button className="admin-primary">Record {action[0]==="closing"?"Cash Closing":action[0]==="transfer"?"Transfer":"Expense"}</button>
      </form>
    </section>}
    <section className="admin-card">
      <h2>Payment Accounts</h2>
      <ul className="finance-accounts">
        {shownAccounts.map((account)=><li key={account.id}><Link href={`/admin/administration/payments/${account.id}?module=finance`}
          aria-current={selectedAccount?.id===account.id?"true":undefined}>
          <StoreIcon name={account.method==="Cash"?"wallet":"box"}/>
          <span><strong>{accountName(account)}</strong><small>Recorded Balance · {account.shared?"All Locations":locationLabel(account.location)}</small></span>
          <strong>{amount(recordedBalance(entries,account.id,today))}</strong><span aria-hidden="true">›</span>
        </Link></li>)}
      </ul>
      {!shownAccounts.length&&<p>No payment accounts for this location.</p>}
    </section>
    <section id="finance-transactions" className="admin-card">
      <div className="finance-section-heading"><h2>{selectedAccount?accountName(selectedAccount)+" Transactions":"Recent Transactions"}</h2>
        <div className="finance-transactions-view">
          <Link href={href({table:table?"":"1",list:showAll?"all":"",account:selectedAccount?String(selectedAccount.id):""})+"#finance-transactions"}>{table?"List view":"Table view"}</Link>
          {selectedAccount&&<Link href={href()+"#finance-transactions"}>All Accounts</Link>}
        </div>
      </div>
      {recent.length?table?<div className="admin-stock-table"><WorkspaceTable columnFilters>
        <thead><tr>{["Date","Transaction","Description","Account","Amount"].map((label)=><th key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody>{(showAll?recent:recent.slice(0,10)).map((entry)=><tr key={entry.key}>
          <td>{displayDate(entry.date)}</td><td>{entry.href?<Link href={entry.href}>{entry.label}</Link>:entry.label}</td>
          <td>{entry.description||"—"}</td><td>{accounts.find(({id})=>id===entry.account)?.name||"—"}</td><td>{amount(entry.amount)}</td>
        </tr>)}</tbody>
      </WorkspaceTable></div>:<ul className="finance-transactions">
        {(showAll?recent:recent.slice(0,10)).map((entry)=>{
          const transferOut=entry.kind==="transfer"&&selectedAccount?.id===entry.account;
          const value=transferOut?-entry.amount:entry.amount;
          const signed=entry.kind!=="closing"&&(entry.kind!=="transfer"||Boolean(selectedAccount));
          return <li key={entry.key}>
            <div>{entry.href?<Link href={entry.href}>{entry.label}</Link>:<strong>{entry.label}</strong>}
              <small>{[entry.description,displayDate(entry.date)].filter(Boolean).join(" · ")}</small>
              {entry.expected!==undefined&&<small>Recorded {amount(entry.expected)} · Difference {amount(entry.amount-entry.expected)}</small>}
            </div>
            <strong className={signed?(value<0?"red":"green"):undefined}>{signed?(value<0?"−":"+"):""}{amount(Math.abs(value))}</strong>
          </li>;
        })}
      </ul>:<p>No transactions for this selection.</p>}
      {!showAll&&recent.length>10&&<Link href={href({list:"all",table:table?"1":"",account:selectedAccount?String(selectedAccount.id):""})+"#finance-transactions"}>View all transactions</Link>}
    </section>
  </main>;
}
