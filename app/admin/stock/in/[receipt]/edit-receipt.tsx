"use client";
import { isRupeeField } from "@/lib/amount-format";
import { AmountInput } from "@/app/components/amount-input";

import { useUnsavedEntry } from "@/app/admin/unsaved-entry";

import Link from "next/link";
import { DateInput } from "@/app/components/date-input";
import { ConfirmForm } from "@/app/admin/confirm-form";
import { useActionState } from "react";
import { correctReceipt,correctRecordedReceipt } from "./actions";
import { editableRecordedSpecifications } from "./receipt-specifications";
import type { ReceiptDetailLine } from "./recorded-receipt-details";

export function EditReceipt({reference,originalDate,originalRemarks,location,locations,specs,units,laptop,supplier,purchaseReference,cost,condition,health,version}:{
  reference:string;version:string;originalDate:string;originalRemarks:string;location:string;locations:string[];specs:Record<string,string>;
  units:{token:string;serial:string}[];laptop:boolean;supplier?:string;purchaseReference?:string;cost?:number|null;condition?:string;health?:number|null;
}){
  const markUnsaved=useUnsavedEntry();
  const [result,save,pending]=useActionState(correctReceipt,{});
  const fields=laptop?{...Object.fromEntries(editableRecordedSpecifications
    .filter(label=>!["Serial Number","Supplier","Purchase Reference","Unit purchase cost (INR)","Unit Purchase Cost (INR)"].includes(label))
    .map(label=>[label,""])),...specs}:specs;
  return <section id="receipt-editor" className="admin-card admin-receipt-edit">
    <h2>Receipt correction</h2>
    <ConfirmForm action={save} onChange={markUnsaved} confirmation="save this stock receipt correction">
      <input type="hidden" name="receipt" value={reference}/>
      <input type="hidden" name="version" value={version}/>
      <input type="hidden" name="previousDate" value={originalDate}/>
      <input type="hidden" name="previousRemarks" value={originalRemarks}/>
      <h3>Receiving details</h3>
      <div className="admin-stock-fields">
        <DateInput className="admin-field" label="Transaction date" name="date" defaultValue={originalDate} required/>
        <label className="admin-field">Receiving location<select name="location" defaultValue={location}>
          {[...new Set([...locations,location])].map(site=><option key={site}>{site}</option>)}
        </select></label>
        {laptop?<>
          <label className="admin-field">Supplier<input name="supplier" defaultValue={supplier} maxLength={160}/></label>
          <label className="admin-field">Purchase reference<input name="purchaseReference" defaultValue={purchaseReference} maxLength={160}/></label>
          <label className="admin-field">Unit purchase cost (INR)<AmountInput name="cost" min="0" defaultValue={cost==null?"":cost/100}/></label>
        </>:<>
          <label className="admin-field">Condition<input name="condition" defaultValue={condition} maxLength={160}/></label>
          <label className="admin-field">Health percentage<input name="health" type="number" min="0" max="100" defaultValue={health??""}/></label>
        </>}
        <label className="admin-field">Receipt remarks<textarea name="remarks" defaultValue={originalRemarks} maxLength={2000}/></label>
      </div>
      <h3>Specifications</h3>
      <div className="admin-stock-fields">
        {Object.entries(fields).filter(([label])=>!["Token NO.","Location","Serial Number"].includes(label)).map(([label,value])=><label className="admin-field" key={label}>{label}
          {isRupeeField(label)&&(!value||/^-?\d+(?:\.\d{1,2})?$/.test(value.replace(/[₹,\s]/g,"")))
            ? <AmountInput name={"spec:"+label} defaultValue={value}/>
            : <input name={"spec:"+label} defaultValue={value} maxLength={180}/>}
        </label>)}
      </div>
      {!!units.length&&<><h3>Tokens and serial numbers</h3><div className="admin-stock-fields">
        {units.map(unit=><div key={unit.token}>
          <label className="admin-field">Token {unit.token}<input name={"token:"+unit.token} defaultValue={unit.token} inputMode="numeric" required/></label>
          <label className="admin-field">Serial number<input name={"serial:"+unit.token} defaultValue={unit.serial} maxLength={120}/></label>
        </div>)}
      </div></>}
      <label className="admin-field">Reason for correction<textarea name="reason" required maxLength={500}/></label>
      <div className="admin-receipt-actions"><Link href={"/admin/stock/in/"+reference}>Cancel</Link>
        <button className="admin-primary" disabled={pending}>{pending?"Saving…":"Save correction"}</button></div>
      {result.error&&<p role="alert">{result.error}</p>}
    </ConfirmForm>
  </section>;
}

export function EditRecordedReceipt({receiptId,line,index,grouped}:{receiptId:string;line:ReceiptDetailLine;index:number;grouped:boolean}){
  const markUnsaved=useUnsavedEntry();
  const [result,save,pending]=useActionState(correctRecordedReceipt.bind(null,receiptId,index,grouped),{});
  return <details>
    <summary>{line.identifiers.join(", ")||line.model||"Receipt item"}</summary>
    <ConfirmForm action={save} onChange={markUnsaved} confirmation="save this stock receipt correction">
      <input type="hidden" name="version" value={JSON.stringify([line.fields,line.date,line.location,line.identifiers,line.remarks])}/>
      <h3>Receiving details</h3>
      <div className="admin-stock-fields">
        <DateInput className="admin-field" label="Transaction date" name="date" defaultValue={line.date} required/>
        <label className="admin-field">Receiving location<input name="location" defaultValue={line.location} required/></label>
        {line.laptop&&<label className="admin-field">Token number<input name="token" defaultValue={line.identifiers.join(", ")} required/></label>}
        <label className="admin-field">Remarks<textarea name="remarks" defaultValue={line.remarks} maxLength={2000}/></label>
      </div>
      <h3>Specifications</h3>
      <div className="admin-stock-fields">
        {editableRecordedSpecifications.map(label=><label className="admin-field" key={label}>{label}
          {isRupeeField(label)&&(!line.fields[label]||/^-?\d+(?:\.\d{1,2})?$/.test(line.fields[label].replace(/[₹,\s]/g,"")))
            ? <AmountInput name={"spec:"+label} defaultValue={line.fields[label]}/>
            : <input name={"spec:"+label} defaultValue={line.fields[label]} maxLength={180}/>}
        </label>)}
      </div>
      <label className="admin-field">Reason for correction<textarea name="reason" required maxLength={500}/></label>
      <button className="admin-primary" disabled={pending}>{pending?"Saving…":"Save correction"}</button>
      {result.error&&<p role="alert">{result.error}</p>}
    </ConfirmForm>
  </details>;
}
