import { Suspense } from "react";
import Link from "next/link";
import Form from "next/form";
import { redirect,notFound } from "next/navigation";
import { readAdminSession } from "../session";
import { displayDate,displayTimestamp } from "@/lib/date-format";
import { dateToday } from "@/lib/service-workflow";
import { inventoryUnits,inventoryUrl,inventoryVersion } from "@/lib/workspace-inventory";
import { auditCorrectionFields,auditCounts,auditHistory,auditNumber,auditPath,auditPermissions,auditSites,auditUrl,readPhysicalAudit } from "@/lib/physical-audit";
import { AuditRow,FinishAuditForm,OpenAuditForm } from "./audit-forms";
import "./audit.css";

export default function AuditPage({searchParams}:PageProps<"/admin/audit">) {
  return <Suspense fallback={<main className="admin-inventory" role="status">Loading physical audit…</main>}>
    <AuditContent searchParams={searchParams}/>
  </Suspense>;
}

async function AuditContent({searchParams}:Pick<PageProps<"/admin/audit">,"searchParams">) {
  const actor=await readAdminSession();
  if(!actor)redirect("/admin/login");
  const access=auditPermissions(actor);
  if(!access.view)notFound();
  const query=await searchParams;
  if(query.id===undefined) {
    const audits=auditHistory(actor);
    return <main className="admin-inventory physical-audit">
      <header className="physical-audit-header"><div><h1>Physical Audit</h1><p>Verify laptop stock by location and token.</p></div></header>
      {access.create&&<section className="admin-card"><h2>New Audit</h2>
        <p>The checklist captures the laptops recorded at the selected location when the audit is started.</p>
        <OpenAuditForm date={dateToday()} sites={auditSites(actor)}/>
      </section>}
      <section className="admin-card"><h2>Audit History</h2>
        {audits.length?<div className="physical-audit-table" role="region" aria-label="Audit history" tabIndex={0}>
          <table><thead><tr>{["Audit","Date","Location","Started by","Status"].map((title)=><th key={title} scope="col">{title}</th>)}</tr></thead>
            <tbody>{audits.map((audit)=><tr key={audit.id}>
              <td><Link href={auditUrl(audit.id)}>{auditNumber(audit.id)}</Link></td><td>{displayDate(audit.date)}</td>
              <td>{audit.location}</td><td>{audit.author}</td><td>{audit.closed_at?"Completed":"In progress"}</td>
            </tr>)}</tbody></table>
        </div>:<p>No audits have been started.</p>}
      </section>
    </main>;
  }

  if(typeof query.id!=="string"||!/^\d+$/.test(query.id)||!Number.isSafeInteger(Number(query.id)))notFound();
  const record=readPhysicalAudit(actor,Number(query.id));
  if(!record)notFound();
  const {audit,checks,changes}=record;
  const counts=auditCounts(checks);
  const editable=access.edit&&!audit.closed_at;
  const current=editable&&access.correct?new Map(inventoryUnits().filter((unit)=>unit.site===audit.location&&unit.status!=="Sold"&&
    unit.status!=="In Transit"&&unit.status!=="Receipt voided").map((unit)=>[unit.token,unit])):new Map();
  const changedTokens=new Set(changes.map(({token})=>token));
  const search=typeof query.q==="string"?query.q.trim().slice(0,120):"";
  const statusFilter=query.status==="Yes"||query.status==="No"||query.status==="Pending"?query.status:"";
  const matching=checks.filter(({laptop,status})=>
    (!statusFilter||(status||"Pending")===statusFilter)&&(!search||[laptop.token,laptop.serial,laptop.brand,laptop.series,laptop.model]
      .join(" ").toLowerCase().includes(search.toLowerCase())));
  const exportHref=(format:string)=>auditPath+"/export?"+new URLSearchParams({id:String(audit.id),format});
  return <main className="admin-inventory physical-audit">
    <header className="physical-audit-header">
      <div><p><Link href={auditPath}>Audit History</Link></p><h1>{auditNumber(audit.id)} · Physical Audit</h1>
        <p>{displayDate(audit.date)} · {audit.location} · {audit.closed_at?"Completed":"In progress"}</p>
        <p>Checklist captured {displayTimestamp(audit.created_at*1000)} by {audit.author}</p></div>
      {access.export&&<nav className="physical-audit-actions" aria-label="Audit downloads">
        <Link href={exportHref("xlsx")}>Export Excel</Link><Link href={exportHref("pdf")}>Export PDF</Link>
      </nav>}
    </header>
    <dl className="physical-audit-counts">
      {[[counts.total,"Laptop tokens"],[counts.yes,"Yes · Verified"],[counts.no,"No · Discrepancy"],[counts.pending,"Pending"]].map(([count,label])=>
        <div key={label}><dt>{label}</dt><dd>{count}</dd></div>)}
    </dl>
    <section className="admin-card">
      <h2>Laptop Checks</h2>
      {editable&&<p>Choose Yes when the laptop is physically verified and No when it is missing or has an unresolved discrepancy. Save each row to record the result.</p>}
      <Form action={auditPath} className="physical-audit-filters" key={search+"|"+statusFilter}>
        <input type="hidden" name="id" value={audit.id}/>
        <label className="admin-field">Find a laptop<input name="q" type="search" placeholder="Token, serial, brand or model" defaultValue={search}/></label>
        <label className="admin-field">Audit Status<select name="status" defaultValue={statusFilter}>
          <option value="">All results</option><option>Yes</option><option>No</option><option>Pending</option>
        </select></label>
        <button>Apply filters</button>{(search||statusFilter)&&<Link href={auditUrl(audit.id)}>Clear filters</Link>}
      </Form>
      <div className="physical-audit-table" role="region" aria-label="Laptop audit results" tabIndex={0}>
        <table><thead><tr>{["Token","Model","Serial Number","Processor","RAM","SSD","Graphics","Condition","Status","Remarks"].map((title)=>(
          <th key={title} scope="col">{title}</th>
        ))}</tr></thead>
        <tbody>{matching.map((row)=>{
          const unit=current.get(row.token);
          return <AuditRow key={row.token+":"+row.version} id={audit.id} laptop={row.laptop} initialStatus={row.status}
            initialRemarks={row.remarks} revision={row.version} reviewer={row.reviewer_name} canEdit={Boolean(editable)}
            inventoryLink={actor.role==="Owner / Super Admin"?inventoryUrl({token:row.token}):undefined}
            correction={unit?{values:auditCorrectionFields(unit),version:inventoryVersion(unit)}:undefined} changed={changedTokens.has(row.token)}/>;
        })}{!matching.length&&<tr><td colSpan={10}>No laptop tokens match these filters.</td></tr>}</tbody></table>
      </div>
    </section>
    {changes.length>0&&<section className="admin-card"><h2>Corrections Made During Audit</h2>
      <div className="physical-audit-table" role="region" aria-label="Inventory corrections" tabIndex={0}>
        <table><thead><tr>{["Token","Field","Previous","Updated","Reason","Recorded by","Recorded at"].map((title)=><th key={title} scope="col">{title}</th>)}</tr></thead>
          <tbody>{changes.flatMap((change)=>Object.entries(change.after).map(([name,value])=><tr key={change.id+":"+name}>
            <td>{change.token}</td><td>{name}</td><td>{change.before[name]||"—"}</td><td>{value||"—"}</td>
            <td>{change.reason}</td><td>{change.actor}</td><td>{displayTimestamp(change.changed_at*1000)}</td>
          </tr>))}</tbody>
        </table>
      </div>
    </section>}
    {!audit.closed_at&&access.confirm&&<div className="physical-audit-actions"><FinishAuditForm id={audit.id}/></div>}
  </main>;
}
