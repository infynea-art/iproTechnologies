"use client";
import { AmountInput } from "@/app/components/amount-input";

import { ReceivingAccountOptions } from "../receiving-account-options";

import { useUnsavedEntry } from "@/app/admin/unsaved-entry";

import { DateInput } from "@/app/components/date-input";
import { useActionState, useState } from "react";
import { recordBalancePayment } from "./actions";

export function BalancePayment({ id, request, date, accounts, recentAccounts }: {
  id: number; request: string; date: string; accounts: { id: number; name: string; method: string; requiresRemarks?:boolean }[]; recentAccounts:number[];
}) {
  const markUnsaved=useUnsavedEntry();
  const [result, save, pending] = useActionState(recordBalancePayment, {});
  const [accountId,setAccountId]=useState("");
  const requiresRemarks=accounts.some(account=>String(account.id)===accountId&&account.requiresRemarks);
  return <details className="admin-sale-item">
    <summary>Record balance payment</summary>
    <form action={save} onChange={markUnsaved}>
      <input type="hidden" name="sale" value={id} />
      <input type="hidden" name="request" value={request} />
      <div className="admin-stock-fields">
        <label className="admin-field">Receiving account<select name="account" required defaultValue="" onChange={event=>setAccountId(event.target.value)}><option value="">Select account</option>
          <ReceivingAccountOptions accounts={accounts} recent={recentAccounts} showMethod/></select></label>
        <label className="admin-field">Amount (INR)<AmountInput name="amount" required /></label>
        <DateInput className="admin-field" label="Payment date" name="date" onDateChange={markUnsaved} required defaultValue={date} />
        <label className="admin-field">Payment reference<input name="reference" maxLength={150} /></label>
        <label className="admin-field">Remarks<input name="remarks" required={requiresRemarks} placeholder={requiresRemarks?"Enter account name":undefined} maxLength={500} /></label>
      </div>
      {result.error && <p role="alert">{result.error}</p>}
      <button className="admin-primary" disabled={pending}>{pending ? "Recording…" : "Record payment"}</button>
    </form>
  </details>;
}
