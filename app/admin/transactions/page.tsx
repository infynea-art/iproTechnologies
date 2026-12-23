import {Suspense} from "react";
import Link from "next/link";
import {notFound,redirect} from "next/navigation";
import {readAdminSession} from "../session";
import {dashboardAccess,canViewTransactions,dashboardData,getDashboardPeriod} from "@/lib/dashboard/data";
import {canViewFullWorkspace,hasWorkspacePermission} from "@/lib/workspace-policy.mjs";
import {ledgerDate} from "@/lib/account-ledger";
import {displayDate,displayWorkspaceTime} from "@/lib/date-format";
import {WorkspaceTable} from "../workspace-table";

export default function TransactionsPage({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
  return <Suspense fallback={<p role="status">Loading transactions…</p>}><Content searchParams={searchParams}/></Suspense>;
}

async function Content({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
  const actor=await readAdminSession();
  if(!actor)redirect("/admin/login");
  const access=dashboardAccess(actor);
  if(!canViewTransactions(access))notFound();
  const params=await searchParams;
  const field=(key:string)=>typeof params[key]==="string"?params[key].slice(0,150):"";
  const location=access.locations.some(site=>site.stockName===field("location"))?field("location"):"";
  const type=field("type");
  const search=field("q").trim();
  const query=search.toLowerCase();
  const status=field("status");
  const from=ledgerDate(field("from"))?field("from"):"";
  const to=ledgerDate(field("to"))?field("to"):"";
  const invalidRange=Boolean(from&&to&&from>to);
  const full=canViewFullWorkspace(actor);
  const rows=dashboardData(actor,access,location,getDashboardPeriod("month","",""),"day",false,true).recent;
  const types=[...new Set([type,...rows.map(row=>row.type)].filter(Boolean))].sort();
  const statuses=[...new Set([status,...rows.map(row=>row.status)].filter(Boolean))].sort();
  const filtered=invalidRange?[]:rows.filter(row=>
    (!type||row.type===type)&&(!status||row.status===status)&&
    (!from||row.date>=from)&&(!to||row.date<=to)&&
    (!query||[row.reference,row.item,row.location,row.employee].join(" ").toLowerCase().includes(query)));
  const pages=Math.max(1,Math.ceil(filtered.length/20));
  const page=Math.max(1,Math.min(pages,Number.parseInt(field("page"),10)||1));
  const filters=Object.entries({q:search,location,type,status,from,to}).filter(([,value])=>value);
  const href=(page:number)=>"/admin/transactions?"+new URLSearchParams([...filters,["page",String(page)]]);
  const money=new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR"});
  const showMoney=hasWorkspacePermission(actor,"Sensitive","Finance & Account Balances");
  return <main className="admin-inventory">
    <h1>Transaction History</h1>
    <form method="get" action="/admin/transactions" className="admin-card transaction-filters" aria-label="Transaction filters">
      <div className="transaction-filter-fields">
        <label className="admin-field">Search<input type="search" name="q" defaultValue={search} maxLength={150} placeholder="Reference, token, item or employee"/></label>
        <label className="admin-field">Operation<select name="type" defaultValue={type}><option value="">All operations</option>
          {types.map(option=><option key={option}>{option}</option>)}</select></label>
        <label className="admin-field">Location<select name="location" defaultValue={location}><option value="">All locations</option>
          {access.locations.map(site=><option key={site.id} value={site.stockName}>{site.name}</option>)}</select></label>
        <label className="admin-field">Status<select name="status" defaultValue={status}><option value="">All statuses</option>
          {statuses.map(option=><option key={option}>{option}</option>)}</select></label>
        <label className="admin-field">From date<input type="date" name="from" defaultValue={from}/></label>
        <label className="admin-field">To date<input type="date" name="to" defaultValue={to}/></label>
      </div>
      {invalidRange&&<p role="alert">The end date must be on or after the start date.</p>}
      <div className="admin-pagination">
        <button className="admin-primary">Apply filters</button>
        {filters.length>0&&<Link href="/admin/transactions">Clear filters</Link>}
      </div>
    </form>
    <p>{filtered.length} {filtered.length===1?"transaction":"transactions"}</p>
    <div className="admin-stock-table"><WorkspaceTable>
      <thead><tr>{["Transaction Date","Operation","Reference","Item","Location","Employee","Status",...(showMoney?["Amount"]:[])].map(label=><th key={label} scope="col" className={label==="Transaction Date"?"transaction-date-heading":undefined}>{label}</th>)}</tr></thead>
      <tbody>{filtered.slice((page-1)*20,page*20).map(row=>{
        const stockReceipt=access.transfers&&showMoney&&row.recordHref?.startsWith("/admin/stock/in/");
        const target=row.href??(full||stockReceipt?row.recordHref:undefined);
        return <tr key={row.key}>
          <td><span className="transaction-date">
            {displayDate(row.date)}{row.at&&Number.isFinite(row.at)?` · ${displayWorkspaceTime(row.at*1000)}`:""}
          </span></td><td>{row.type}</td>
          <td>{target?<Link href={target}>{row.reference||"View details"}</Link>:row.reference||"—"}</td>
          <td>{row.item}</td><td>{row.location}</td><td>{row.employee}</td><td>{row.status}</td>
          {showMoney&&<td>{row.amount==null?"—":money.format(row.amount/100)}</td>}
        </tr>;
      })}</tbody>
    </WorkspaceTable></div>
    {!filtered.length&&!invalidRange&&<p>No matching transactions.</p>}
    {pages>1&&<nav className="admin-pagination" aria-label="Transaction pages">
      {page>1&&<Link href={href(page-1)}>Previous</Link>}<span>Page {page} of {pages}</span>{page<pages&&<Link href={href(page+1)}>Next</Link>}
    </nav>}
  </main>;
}
