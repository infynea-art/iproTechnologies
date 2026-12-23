"use client";
import { AmountInput } from "@/app/components/amount-input";

import { useUnsavedEntry } from "@/app/admin/unsaved-entry";

import { useActionState,useEffect,useId,useRef,useState,type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { StoreIcon } from "@/app/store-icon";
import { DateInput } from "@/app/components/date-input";
import { accountLabel,accountMoney } from "./statement-utils";

type Result={error?:string;ok?:boolean};
type Action=(state:Result,form:FormData)=>Promise<Result>;
type LedgerKind="receipt"|"expense"|"transfer";
type Account={id:number;name:string;method:string;location:string;shared:boolean};
type Entry={id:string;version:number;date:string;location:string;category:string;party:string;description:string;amount:number;destination:number|null;reference:string;notes:string;status:string};

export function AccountDialog({label,children,icon,tone,autoOpen=false,dialogClassName}:{label:string;children:ReactNode;icon?:Parameters<typeof StoreIcon>[0]["name"];tone?:string;autoOpen?:boolean;dialogClassName?:string}) {
  const id=useId();
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{if(autoOpen&&!dialog.current?.open)dialog.current?.showModal();},[autoOpen]);
  return <>
    <button type="button" className={icon?"account-quick-tile":undefined} data-tone={tone} onClick={()=>dialog.current?.showModal()}>
      {icon&&<span className="account-quick-icon"><StoreIcon name={icon}/></span>}<span>{label}</span>
    </button>
    <dialog ref={dialog} aria-labelledby={id} className={["account-dialog",dialogClassName].filter(Boolean).join(" ")}>
      <div className="account-dialog-title"><h2 id={id}>{label}</h2><button type="button" onClick={()=>dialog.current?.close()}>Close</button></div>
      {children}
    </dialog>
  </>;
}

export function LedgerActionForm({action,children,request}:{action:Action;children:ReactNode;request:string}) {
  const [state,submit,pending]=useActionState(action,{});
  const markUnsaved=useUnsavedEntry(state.ok?state:undefined);
  const form=useRef<HTMLFormElement>(null);
  const router=useRouter();
  useEffect(()=>{
    if(state.ok) {
      form.current?.closest("dialog")?.close();
      router.refresh();
    }
  },[state,router]);
  return <form ref={form} onChange={markUnsaved} action={submit} className="account-form" aria-busy={pending}>
    <input name="request" type="hidden" value={request}/>
    {children}
    {state.error&&<p role="alert">{state.error}</p>}
    {pending&&<p role="status">Saving…</p>}
  </form>;
}

export function EntryForm({action,request,account,accounts,kind,location,today,balance,previousDelta=0,entry}:{
  action:Action;request:string;account:Account;accounts:Account[];kind:LedgerKind;location:string;today:string;balance:number;previousDelta?:number;entry?:Entry;
}) {
  const [value,setValue]=useState(entry?String(entry.amount/100):"");
  const category=entry?.category??({receipt:"Other receipt",expense:"Other expense",transfer:"Account transfer"} as const)[kind];
  const oldReference=entry?.reference;
  const amount=Math.round(Number(value)*100)||0;
  const next=balance-previousDelta+(kind==="receipt"?amount:-amount);
  return <LedgerActionForm action={action} request={request}>
    <input type="hidden" name="kind" value={kind}/>
    <input type="hidden" name="location" value={entry?.location||location}/>
    <input type="hidden" name="category" value={category}/>
    <input type="hidden" name="party" value={entry?.party??""}/>
    {entry&&<><input name="entry" type="hidden" value={entry.id}/><input name="version" type="hidden" value={entry.version}/></>}
    <p><strong>{accountLabel(account)}</strong></p>
    <div className="account-form-grid">
      <DateInput name="date" label="Transaction Date" className="admin-field" defaultValue={entry?.date||today} required/>
      {kind==="transfer"&&<label className="admin-field">To Account<select name="destination" required defaultValue={entry?.destination??""}>
        <option value="">Select destination</option>
        {accounts.filter((row)=>row.id!==account.id).map((row)=><option key={row.id} value={row.id}>{accountLabel(row)}</option>)}
      </select></label>}
      <label className="admin-field">Name / Description<input name="description" maxLength={160} defaultValue={entry?.description} required/></label>
      <label className="admin-field">Amount<AmountInput name="amount" value={value} onValueChange={setValue} min=".01" max="99999999.99" required/></label>
      <label className="admin-field">Payment Reference<select name="reference" defaultValue={oldReference||(account.method==="Cash"?"Cash":"Account")}>
        <option value="Cash">Cash</option><option value="Account">Account</option>
        {oldReference&&!["Cash","Account"].includes(oldReference)&&<option value={oldReference}>{oldReference}</option>}
      </select></label>
    </div>
    <label className="admin-field">Remarks (optional)<textarea name="notes" maxLength={500} defaultValue={entry?.notes}/></label>
    {entry?.status==="posted"&&<label className="admin-field">Correction Reason<input name="reason" required maxLength={500}/></label>}
    {amount>0&&<p>Current balance <strong>{accountMoney(balance)}</strong> · After posting <strong>{accountMoney(next)}</strong></p>}
    {kind==="transfer"&&amount>0&&<p>The destination account receives {accountMoney(amount)}.</p>}
    <div className="account-actions">
      {entry?.status!=="posted"&&<button type="submit" name="intent" value="save-draft">Save Draft</button>}
      <button type="submit" className="admin-primary" name="intent" value="post">Confirm</button>
    </div>
  </LedgerActionForm>;
}

export function PrintStatement() {
  return <button type="button" onClick={()=>window.print()}>Print</button>;
}
