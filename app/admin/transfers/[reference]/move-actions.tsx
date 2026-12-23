"use client";

import { transportMethodLabel } from "@/lib/record-display";

import { useUnsavedEntry } from "@/app/admin/unsaved-entry";

import { DateInput } from "@/app/components/date-input";
import { useActionState } from "react";
import { ConfirmForm } from "@/app/admin/confirm-form";
import { TransferIssues } from "../transfer-issues";
import { removeMove, saveMoveCorrection } from "./actions";

const reasons=["Wrong Entry","Need to Change","Duplicate entry","Incorrect issue","Incorrect date or location"];

export function MoveEditor({id,date,issues,service,local,version,sentThrough,carrier,carrierMethods,outside,outsideDestination,outsidePurpose}:{id:number;date:string;issues:string[];service:boolean;local:boolean;version:number;sentThrough:string;carrier:string;carrierMethods:string[];outside:boolean;outsideDestination:string;outsidePurpose:string}) {
  const [result,action,pending]=useActionState(saveMoveCorrection,{});
  const markUnsaved=useUnsavedEntry();
  return <section className="admin-card">
    <h2>Edit Move</h2>
    <ConfirmForm action={action} onChange={markUnsaved} confirmation="save these changes to the move" className="admin-transfer-form">
      <input type="hidden" name="transfer" value={id}/><input type="hidden" name="version" value={version}/>
      <div className="admin-stock-fields">
        <DateInput className="admin-field" label="Move date" name="date" defaultValue={date} required />
        {outside&&<>
          <label className="admin-field">Destination<input name="outsideDestination" maxLength={150} defaultValue={outsideDestination} required={Boolean(outsideDestination||outsidePurpose)}/></label>
          <label className="admin-field">Purpose<input name="outsidePurpose" maxLength={300} defaultValue={outsidePurpose} required={Boolean(outsideDestination||outsidePurpose)}/></label>
        </>}
        {!local && <><label className="admin-field">Sent Through<select name="sentThrough" defaultValue={sentThrough} required>
          <option value="">Select transport</option>{carrierMethods.map((method)=><option key={method} value={method}>{transportMethodLabel(method)}</option>)}
        </select></label>
        <label className="admin-field">Carrier Name<input name="carrier" maxLength={150} defaultValue={carrier} required/></label></>}
      </div>
      {service&&<TransferIssues initial={issues}/>}
      <Reason />
      {result.error&&<p role="alert">{result.error}</p>}
      <div><button className="admin-primary" disabled={pending}>{pending?"Saving…":"Save Changes"}</button></div>
    </ConfirmForm>
  </section>;
}

export function MoveDelete({id}:{id:number}){
  const [result,action,pending]=useActionState(removeMove,{});
  return <section className="admin-card">
    <h2>Delete Move</h2>
    <ConfirmForm action={action} confirmation="delete this move and restore its stock" className="admin-transfer-form">
      <input type="hidden" name="transfer" value={id}/>
      <Reason />
      {result.error&&<p role="alert">{result.error}</p>}
      <div><button className="admin-stock-delete-button" disabled={pending}>{pending?"Deleting…":"Delete Move"}</button></div>
    </ConfirmForm>
  </section>;
}

function Reason(){
  return <label className="admin-field">Reason<select name="reason" required defaultValue=""><option value="">Select reason</option>
    {reasons.map((reason)=><option key={reason}>{reason}</option>)}
  </select></label>;
}
