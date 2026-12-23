import { canViewFullWorkspace } from "@/lib/workspace-policy.mjs";
import { EmployeeModule } from "@/app/admin/employee-module";
import { Suspense } from "react";
import Link from "next/link";
import Form from "next/form";
import { notFound,redirect } from "next/navigation";
import { readAdminSession } from "@/app/admin/session";
import { StoreIcon } from "@/app/store-icon";
import { DateInput } from "@/app/components/date-input";
import { WorkspaceTable } from "@/app/admin/workspace-table";
import { PrintStatement } from "@/app/admin/administration/payments/account-controls";
import { displayDate,displayTimestamp } from "@/lib/date-format";
import { locationLabel } from "@/lib/service-workflow";
import { reportCategories,reportSelection } from "@/lib/report-catalog";
import { relatedReportQuery,reportCell,reportPeriods,reportQuery } from "@/lib/reports/report-data";
import { resolveReport,savedReportViews,stockSnapshots } from "@/lib/reports/saved";
import type { ReportQuery,ReportValue } from "@/lib/reports/types";
import { finalizeSnapshot,saveView } from "./actions";
import "./reports.css";

const path="/admin/reports";
const href=(params:ReportQuery)=>path+(Object.keys(params).length?"?"+new URLSearchParams(params):"");
const groupLabel:Record<string,string>={brand:"Brand",model:"Model",location:"Location",date:"Date",week:"Week",month:"Month",configuration:"Configuration",
  employee:"Employee",customerReference:"Customer reference",status:"Status",condition:"Condition",reason:"Reason",supplier:"Supplier",bargaining:"Bargaining category"};

export default function ReportsPage(props:PageProps<"/admin/reports">) {
  return <Suspense fallback={<p className="admin-inventory" role="status">Loading reports…</p>}><ReportsContent {...props}/></Suspense>;
}

async function ReportsContent({searchParams}:PageProps<"/admin/reports">) {
  const actor=await readAdminSession();
  if(!actor)redirect("/admin/login");
  if(!canViewFullWorkspace(actor))return <EmployeeModule actor={actor} module="Reports" path="/admin/reports" query={await searchParams}/>;
  const params=await searchParams;
  const search=new URLSearchParams();
  for(const [key,value] of Object.entries(params))for(const item of Array.isArray(value)?value:value?[value]:[])search.append(key,item);
  const query=reportQuery(search);
  const {section}=reportSelection(query.categoryId,query.report);
  if(query.categoryId&&!section)notFound();
  const report=query.report?resolveReport(query):undefined;
  if(query.report&&!report&&!query.snapshot)notFound();
  const saved=savedReportViews(actor.id);
  const printView=params.print==="1";
  const pageSize=printView?Math.max(1,report?.rows.length??0):60;
  const last=Math.max(1,Math.ceil((report?.rows.length??0)/pageSize));
  const page=Math.min(last,Math.max(1,Number.parseInt(query.page,10)||1));
  const reportParams=new URLSearchParams(query);
  reportParams.delete("page");

  return <main className="admin-inventory reports-workspace">
    <header className="reports-heading">
      <div>
        <p>{section?<><Link href={path}>Reports Centre</Link>{report&&<> / <Link href={href({categoryId:section.id})}>{section.label}</Link></>}</>:"iPro Workspace / Reports"}</p>
        <h1>{report?.title??section?.label??"Reports Centre"}</h1>
        {!section&&<p>Understand your entire business in one place.</p>}
        {report?.schema.date&&report.period.from&&<p>{displayDate(report.period.from)}{report.period.to&&` to ${displayDate(report.period.to)}`}</p>}
      </div>
      <StoreIcon name={(section?.icon??"chart") as Parameters<typeof StoreIcon>[0]["name"]}/>
    </header>
    {!section&&<div className="reports-categories"><Link href="/admin/b2b#employee-report"><StoreIcon name="users"/><strong>B2B Reports</strong><span>Employee performance and territory coverage.</span><span aria-hidden="true">→</span></Link>
      {reportCategories.map((category)=><Link href={href({categoryId:category.id})} key={category.id}>
        <StoreIcon name={category.icon}/><strong>{category.label}</strong><span>{category.description}</span><span aria-hidden="true">→</span>
      </Link>)}
    </div>}
    {section&&!report&&<section className="admin-card">
      <h2>Available Reports</h2>
      <ul className="reports-list">{section.items.map(([id,label])=><li key={id}><Link href={href({categoryId:section.id,report:id})}>{label}</Link></li>)}</ul>
    </section>}
    {params.result==="snapshot-invalid"&&<p role="alert">Choose a completed month with recorded stock and enter a reason.</p>}
    {query.snapshot&&!report&&<p>No saved snapshot matches this link.</p>}
    {report&&<>
      {report.snapshot&&<p>Finalized revision {report.snapshot.revision} · {report.snapshot.actor} · {displayTimestamp(report.snapshot.created*1000)} · {report.snapshot.reason}</p>}
      {!report.snapshot&&!printView&&<section className="admin-card reports-print-hide">
        <h2>Report Filters</h2>
        <Form action={path} className="reports-select">
          <input type="hidden" name="categoryId" value={report.section.id}/>
          <label className="admin-field">Report<select name="report" defaultValue={report.id}>
            {report.section.items.map(([id,label])=><option key={id} value={id}>{label}</option>)}
          </select></label><button>Open Report</button>
        </Form>
        <Form key={reportParams.toString()} action={path} className="reports-filters">
          <input type="hidden" name="categoryId" value={report.section.id}/>
          <input type="hidden" name="report" value={report.id}/>
          <input type="hidden" name="columnGroup" value={report.group||"none"}/>
          {report.schema.date&&<>
            <label className="admin-field">Date Range<select name="period" defaultValue={report.period.period}>
              {reportPeriods.map(([key,label])=><option value={key} key={key}>{label}</option>)}
            </select></label>
            <DateInput className="admin-field" label="Custom From" name="from" defaultValue={query.from}/>
            <DateInput className="admin-field" label="Custom To" name="to" defaultValue={query.to}/>
          </>}
          <label className="admin-field">Search<input name="q" defaultValue={query.q} maxLength={150} placeholder="Search results"/></label>
          {report.options.find(({key})=>key==="location")&&<label className="admin-field">Location<select name="location" defaultValue={query.location??""}>
            <option value="">All locations</option>{report.options.find(({key})=>key==="location")?.values.map((item)=><option value={item} key={item}>{locationLabel(item)}</option>)}
          </select></label>}
          {report.options.some(({key})=>key!=="location")&&<details className="reports-filter-options" open={report.options.some(({key})=>key!=="location"&&Boolean(query[key]))||undefined}>
            <summary>Advanced Filters</summary>
            <div className="reports-filters">{report.options.filter(({key})=>key!=="location").map(({key,label,values})=><label className="admin-field" key={key}>{label}
              <select name={key} defaultValue={query[key]??""}><option value="">Any</option>{values.map((item)=><option key={item}>{item}</option>)}</select>
            </label>)}</div>
          </details>}
          {report.groupOptions.length>0&&<label className="admin-field">Group By<select name="group" defaultValue={report.group||"none"}>
            <option value="none">Individual records</option>{report.groupOptions.map((key)=><option key={key} value={key}>{groupLabel[key]??key}</option>)}
          </select></label>}
          <label className="admin-field">Sort By<select name="sort" defaultValue={query.sort??""}><option value="">Report default</option>
            {report.viewColumns.map(({key,label})=><option key={key} value={key}>{label}</option>)}</select></label>
          <label className="admin-field">Order<select name="direction" defaultValue={query.direction??"desc"}><option value="desc">Descending</option><option value="asc">Ascending</option></select></label>
          <details className="reports-filter-options"><summary>Report Columns</summary>
            <div className="reports-column-picker">{(report.group?[...report.columns.filter(({key,total})=>total||key===report.group),
              ...(!report.columns.some(({key})=>key===report.group)?[{key:report.group,label:groupLabel[report.group]}]:[]),{key:"count",label:"Records"}]:report.columns)
              .map(({key,label})=><label key={key}><input type="checkbox" name="col" value={key} defaultChecked={report.viewColumns.some((column)=>column.key===key)}/>{label}</label>)}</div>
          </details>
          <div className="reports-actions"><button className="admin-primary">Apply</button><Link href={href({categoryId:report.section.id,report:report.id})}>Reset</Link></div>
        </Form>
      </section>}
      <section className="admin-card">
        <div className="reports-results-heading"><h2>Report Results <small>· {report.rows.length} {report.group?"groups":"records"}</small></h2>
          <nav className="reports-actions reports-print-hide" aria-label="Report actions">
            {["Excel","CSV","PDF"].map((format)=><Link key={format} href={path+"/export?"+new URLSearchParams({...Object.fromEntries(reportParams),format:format.toLowerCase()})}>{format}</Link>)}
            {printView?<><PrintStatement/><Link href={href(query)}>Back to Report</Link></>:
              <Link target="_blank" href={href({...query,page:"",print:"1"})}>Print</Link>}
          </nav>
        </div>
        {report.source==="planning"&&<p>Suggested purchase uses recent sales, available stock across locations and stock in transit.</p>}
        {report.source==="stockFlow"&&<p>Opening and closing quantities are calculated from recorded stock movements.</p>}
        {report.rows.length?<div className="admin-stock-table reports-table"><WorkspaceTable compact>
          <thead><tr>{report.viewColumns.map(({key,label})=><th scope="col" key={key}>{label}</th>)}<th scope="col">Source</th></tr></thead>
          <tbody>{report.rows.slice((page-1)*pageSize,page*pageSize).map((row)=>{
            const drill=report.group&&relatedReportQuery(report.group,row.key);
            return <tr key={row.key}>
            {report.viewColumns.map((column)=>{
              const link=row.links?.[column.key];
              const cell=reportCell(row[column.key] as ReportValue,column);
              return <td key={column.key}>{link?<Link href={link}>{cell}</Link>:cell}</td>;
            })}
            <td>{row.href?<Link href={row.href}>Open record</Link>:drill?
              <Link href={href({...query,...drill,group:"none",columns:"",page:""})}>View records</Link>:"—"}</td>
          </tr>;
          })}</tbody>
          <tfoot><tr>{report.viewColumns.map((column,index)=><td key={column.key}>
            {report.totals[column.key]!==undefined?<strong>{reportCell(report.totals[column.key],column)}</strong>:index===0?"Grand Totals":"—"}
          </td>)}<td/></tr></tfoot>
        </WorkspaceTable></div>:<p>{report.source==="statement"&&!query.paymentAccount&&report.id==="account"?"Select a payment account to open its statement.":"No records match this report."}</p>}
        {last>1&&<nav className="admin-pagination reports-print-hide" aria-label="Report pages">
          {page>1&&<Link href={href({...query,page:String(page-1)})}>Previous</Link>}<span>Page {page} of {last}</span>
          {page<last&&<Link href={href({...query,page:String(page+1)})}>Next</Link>}
        </nav>}
      </section>
      {!printView&&<details className="reports-print-hide"><summary>Save Report View</summary>
        <form className="reports-actions" action={saveView}><input type="hidden" name="view" value={reportParams.toString()}/>
          <label className="admin-field">View Name<input name="name" required maxLength={80}/></label><button className="admin-primary">Save</button>
        </form>
      </details>}
      {report.source==="stockFlow"&&!printView&&<section className="admin-card reports-print-hide">
        <h2>Monthly Stock Snapshots</h2>
        <details><summary>Finalize or Revise Snapshot</summary><form className="reports-filters" action={finalizeSnapshot}>
          <label className="admin-field">Completed Month<input required type="month" name="month"/></label>
          <label className="admin-field">Location<select name="location"><option value="">All locations</option>
            {["Warehouse","Bangalore store","Chennai store","Other","In Transit"].map((site)=><option key={site} value={site}>{locationLabel(site)}</option>)}
          </select></label>
          <label className="admin-field">Reason<input required name="reason" maxLength={500}/></label>
          <button className="admin-primary">Save Snapshot</button>
        </form></details>
        <ul className="reports-list">{stockSnapshots().map((snapshot)=><li key={snapshot.id}>
          <Link href={href({categoryId:"inventory",report:"opening",snapshot:snapshot.id})}>
            {snapshot.month} · {locationLabel(snapshot.location)||"All locations"} · Revision {snapshot.revision}
          </Link>
        </li>)}</ul>
      </section>}
    </>}
    {saved.length>0&&!printView&&<section className="admin-card reports-print-hide"><h2>Saved Views</h2><ul className="reports-list">
      {saved.map((view)=><li key={view.id}><Link href={path+"?"+view.settings}>{view.name}</Link></li>)}
    </ul></section>}
  </main>;
}
