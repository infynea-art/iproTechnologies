"use client";

import { startTransition,useActionState,useId,useRef,useState } from "react";
import Link from "next/link";
import { DateInput } from "@/app/components/date-input";
import type { AuditLaptop,CheckStatus } from "@/lib/physical-audit";
import type { Fields } from "@/lib/workspace-inventory";
import { finishAudit,openAudit,saveAuditRow } from "./actions";

export function OpenAuditForm({date,sites}:{date:string;sites:string[]}) {
  const [state,action,pending]=useActionState(openAudit,{});
  return <form action={action} className="physical-audit-filters">
    <DateInput className="admin-field" label="Audit Date" name="date" defaultValue={date} required/>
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
  reviewer?:string|null;canEdit:boolean;inventoryLink?:string;
  correction?:{values:Fields;version:string};changed:boolean;
};

const StatusOptions=()=> <><option value="">Pending</option><option value="Yes">Yes</option><option value="No">No</option></>;

export function AuditRow({id,laptop,initialStatus,initialRemarks,revision,reviewer,canEdit,inventoryLink,correction,changed}:RowProps) {
  const [state,action,pending]=useActionState(saveAuditRow.bind(null,id,laptop.token),{});
  const [status,setStatus]=useState(initialStatus);
  const [remarks,setRemarks]=useState(initialRemarks);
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
    <td>{show(laptop.serial)}</td><td>{show(laptop.processor)}</td><td>{show(laptop.ram)}</td><td>{show(laptop.ssd)}</td>
    <td>{show(laptop.graphics)}</td><td>{show(laptop.condition)}<small>{laptop.inventoryStatus}</small></td>
    <td>{canEdit?<select form={formId} name="status" aria-label={"Audit status for "+laptop.token} value={status}
      onChange={(event)=>setStatus(event.target.value as CheckStatus)} disabled={pending}><StatusOptions/></select>:status||"Pending"}</td>
    <td>{canEdit?<form id={formId} action={action} className="physical-audit-row-form" onSubmit={(event)=>{
      event.preventDefault();
      const submitter=(event.nativeEvent as SubmitEvent).submitter;
      const form=new FormData(event.currentTarget,submitter);
      startTransition(()=>action(form));
    }}>
      <input type="hidden" name="revision" value={revision}/>
      <textarea aria-label={"Remarks for "+laptop.token} name="remarks" maxLength={500} rows={2}
        value={remarks} onChange={(event)=>setRemarks(event.target.value)}/>
      <button type="submit" disabled={pending}>{pending?"Saving…":"Save row"}</button>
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
    </form>:<span className="physical-audit-remarks">{remarks||"—"}</span>}
      {reviewer&&<small>Checked by {reviewer}</small>}
    </td>
  </tr>;
}
