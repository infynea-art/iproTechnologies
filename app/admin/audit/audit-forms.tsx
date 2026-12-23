"use client";

import { useUnsavedEntry } from "@/app/admin/unsaved-entry";

import { startTransition,useActionState,useId,useRef,useState } from "react";
import Link from "next/link";
import { DateInput } from "@/app/components/date-input";
import type { AuditLaptop,CheckStatus } from "@/lib/physical-audit";
import type { Fields } from "@/lib/workspace-inventory";
import { finishAudit,openAudit,saveAuditRow } from "./actions";

export function AuditExportButtons({id}:{id:number}) {
  const inFlight=useRef(false);
  const [busy,setBusy]=useState<"xlsx"|"pdf"|null>(null);
  const [error,setError]=useState("");

  async function download(format:"xlsx"|"pdf") {
    if(inFlight.current)return;
    inFlight.current=true;
    setBusy(format);
    setError("");
    try {
      const response=await fetch("/admin/audit/export?"+new URLSearchParams({id:String(id),format}));
      const expectedType=format==="pdf"?"application/pdf":"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
      if(!response.ok||response.headers.get("Content-Type")!==expectedType)throw new Error("Export unavailable");
      const url=URL.createObjectURL(await response.blob());
      const link=document.createElement("a");
      link.href=url;
      link.download=response.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1]??`physical-audit.${format}`;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(()=>URL.revokeObjectURL(url),1000);
    } catch {
      setError("Couldn’t download the audit. Please try again.");
    } finally {
      inFlight.current=false;
      setBusy(null);
    }
  }

  return <nav className="physical-audit-actions" aria-label="Audit downloads">
    {(["xlsx","pdf"] as const).map(format=><button key={format} className="physical-audit-export" type="button"
      disabled={busy!==null} aria-busy={busy===format} onClick={()=>void download(format)}>
      Export {format==="xlsx"?"Excel":"PDF"}
      {busy===format&&<span className="physical-audit-export-spinner" aria-hidden="true"/>}
    </button>)}
    {busy&&<small role="status">Preparing {busy==="xlsx"?"Excel":"PDF"}…</small>}
    {error&&<small role="alert">{error}</small>}
  </nav>;
}

export function OpenAuditForm({date,sites}:{date:string;sites:string[]}) {
  const [state,action,pending]=useActionState(openAudit,{});
  const markUnsaved=useUnsavedEntry();
  return <form action={action} className="physical-audit-filters" onChange={markUnsaved}>
    <DateInput className="admin-field" label="Audit Date" name="date" onDateChange={markUnsaved} defaultValue={date} required/>
    <label className="admin-field">Location<select name="location" defaultValue="" required><option value="" disabled>Select location</option>
      {sites.map((site)=><option key={site}>{site}</option>)}
    </select></label>
    <button className="admin-primary" disabled={pending||!sites.length}>{pending?"Opening…":"Start or Open Audit"}</button>
    {state.error&&<p role="alert">{state.error}</p>}
  </form>;
}

export function FinishAuditForm({id}:{id:number}) {
  const [state,action,pending]=useActionState(finishAudit.bind(null,id),{});
  return <form action={action} onSubmit={(event)=>{
    if(!window.confirm("Complete this physical audit and lock its results?"))event.preventDefault();
  }}>
    <button className="admin-primary" disabled={pending}>{pending?"Completing…":"Complete Audit"}</button>
    {state.error&&<p role="alert">{state.error}</p>}
  </form>;
}

type RowProps={
  id:number;laptop:AuditLaptop;initialStatus:CheckStatus;initialRemarks:string;revision:number;
  reviewer?:string|null;canEdit:boolean;inventoryLink?:string;editIssuesLink?:string;issues:string[];
  correction?:{values:Fields;version:string};changed:boolean;
};

const StatusOptions=()=> <><option value="">Pending</option><option value="Yes">Yes</option><option value="No">No</option></>;

export function AuditRow({id,laptop,initialStatus,initialRemarks,revision,reviewer,canEdit,inventoryLink,editIssuesLink,issues,correction,changed}:RowProps) {
  const [state,action,pending]=useActionState(saveAuditRow.bind(null,id,laptop.token),{});
  const [status,setStatus]=useState(initialStatus);
  const [remarks,setRemarks]=useState(initialRemarks);
  const markUnsaved=useUnsavedEntry(state.saved?state:undefined);
  const formId=useId();
  const headingId=useId();
  const dialog=useRef<HTMLDialogElement>(null);
  const show=(value:string)=>value||"—";

  return <tr data-audit-status={status||"pending"}>
    <td>{inventoryLink?<Link href={inventoryLink}>{laptop.token}</Link>:laptop.token}</td>
    <td><strong>{[laptop.brand,laptop.series,laptop.model].filter(Boolean).join(" ")}</strong>
      {correction&&<button type="button" className="physical-audit-edit" onClick={()=>dialog.current?.showModal()}>Edit details</button>}
      {changed&&<small>Corrected during audit</small>}
    </td>
    <td>{show(laptop.processor)}</td><td>{show(laptop.ram)}</td><td>{show(laptop.ssd)}</td>
    <td>{show(laptop.graphics)}</td><td>{show(laptop.condition)}<small>{laptop.inventoryStatus}</small></td>
    <td>{canEdit?<select form={formId} name="status" aria-label={"Audit status for "+laptop.token} value={status}
      onChange={(event)=>{markUnsaved();setStatus(event.target.value as CheckStatus);}} disabled={pending}><StatusOptions/></select>:status||"Pending"}</td>
    <td className="physical-audit-issues-column">{issues.length?<ul className="physical-audit-issues">{issues.map(issue=><li key={issue}>{issue}</li>)}</ul>:<span>—</span>}
      <div className="physical-audit-issue-actions">
        {inventoryLink&&<Link href={inventoryLink}>View token details</Link>}
        {editIssuesLink&&<Link href={editIssuesLink}>Edit issues</Link>}
        {canEdit&&<button type="submit" form={formId} disabled={pending}>{pending?"Saving…":"Save row"}</button>}
      </div>
      {canEdit?<form id={formId} action={action} className="physical-audit-row-form" onChange={markUnsaved} onSubmit={(event)=>{
      event.preventDefault();
      const submitter=(event.nativeEvent as SubmitEvent).submitter;
      const form=new FormData(event.currentTarget,submitter);
      startTransition(()=>action(form));
    }}>
      <input type="hidden" name="revision" value={revision}/>
      <input type="hidden" name="remarks" value={remarks}/>
      {state.error?<small role="alert">{state.error}</small>:state.saved&&<small role="status">Saved</small>}
      {correction&&<dialog ref={dialog} aria-labelledby={headingId} className="physical-audit-dialog">
        <div className="physical-audit-dialog-header"><h2 id={headingId}>Correct laptop {laptop.token}</h2>
          <button type="button" onClick={()=>dialog.current?.close()}>Close</button></div>
        <p>Confirm the laptop is present and explain the correction. The original and corrected details will appear in Transaction History.</p>
        <input type="hidden" name="inventoryVersion" value={correction.version}/>
        <div className="physical-audit-edit-fields">
          {Object.entries(correction.values).filter(([field])=>field!=="Condition").map(([field,value])=><label className="admin-field" key={field}>{field}
            <input name={field} maxLength={field==="Serial number"?80:150} defaultValue={value}/>
          </label>)}
          <label className="admin-field">Condition<select name="Condition" defaultValue={correction.values.Condition}>
            {!["Excellent","Good","Fair"].includes(correction.values.Condition)&&
              <option value={correction.values.Condition}>{correction.values.Condition||"Not recorded"}</option>}
            <option>Excellent</option><option>Good</option><option>Fair</option>
          </select></label>
        </div>
        <label className="admin-field">Audit Status<select value={status} onChange={(event)=>setStatus(event.target.value as CheckStatus)}><StatusOptions/></select></label>
        <label className="admin-field">Reason for correction<textarea maxLength={500} rows={3}
          value={remarks} onChange={(event)=>setRemarks(event.target.value)}/></label>
        {state.error&&<p role="alert">{state.error}</p>}
        <button className="admin-primary" type="submit" name="correction" value="yes" disabled={pending||status!=="Yes"||!remarks.trim()}>
          {pending?"Applying…":"Save inventory correction"}
        </button>
      </dialog>}
    </form>:null}
      {reviewer&&<small>Checked by {reviewer}</small>}
    </td>
  </tr>;
}
