"use client";

import { DateInput } from "@/app/components/date-input";
import { ConfirmForm } from "@/app/admin/confirm-form";
import { useActionState, useState } from "react";
import { editPayment, removePayment, removeRefund } from "./actions";
import { ReasonSelect } from "./reason-select";

type Account = { id: number; name: string; method: string };
type Payment = { line: number; account_id: number; account: string; received_on: string; amount: number; remarks: string };

export function EditSalePayment({ id, version, payment, accounts, today, expectedDate, outstandingReason }: {
  id: number; version: number; payment: Payment; accounts: Account[]; today: string; expectedDate: string; outstandingReason: string;
}) {
  const [result, save, pending] = useActionState(editPayment,{});
  const [paymentDate, setPaymentDate] = useState(expectedDate);
  return <details className="admin-sale-item">
    <summary>Edit payment {payment.line}</summary>
    <ConfirmForm action={save} className="admin-sale-entry-edit" confirmation="save this payment correction">
      <input type="hidden" name="sale" value={id} />
      <input type="hidden" name="line" value={payment.line} />
      <input type="hidden" name="version" value={version} />
      <div className="admin-stock-fields">
        <label className="admin-field">Receiving account<select name="account" defaultValue={payment.account_id}>
          {!accounts.some((account) => account.id === payment.account_id) && <option value={payment.account_id}>{payment.account}</option>}
          {accounts.map((account) => <option key={account.id} value={account.id}>{account.name} · {account.method}</option>)}
        </select></label>
        <label className="admin-field">Amount (INR)<input name="amount" inputMode="decimal" defaultValue={(payment.amount/100).toFixed(2)} required /></label>
        <DateInput className="admin-field" label="Payment date" name="date" defaultValue={payment.received_on} required />
        <label className="admin-field">Payment remarks<input name="remarks" defaultValue={payment.remarks} maxLength={500} /></label>
        <DateInput className="admin-field" label="Payment date for remaining balance" name="expectedDate" value={paymentDate} onDateChange={setPaymentDate} />
        {paymentDate && paymentDate !== today && <label className="admin-field">Delay reason<input name="outstandingReason" defaultValue={outstandingReason} maxLength={500}/></label>}
      </div>
      <ReasonSelect action="paymentEdit" />
      {result.error && <p role="alert">{result.error}</p>}
      <div><button className="admin-primary" disabled={pending}>{pending ? "Saving…" : "Save payment correction"}</button></div>
    </ConfirmForm>
  </details>;
}

export function DeleteSalePayment({ id, line, version }: { id: number; line: number; version: number }) {
  const [result, submit, pending] = useActionState(removePayment,{});
  return <details className="admin-sale-item">
    <summary>Delete payment {line}</summary>
    <ConfirmForm action={submit} className="admin-sale-entry-edit" confirmation="delete this payment">
      <input type="hidden" name="sale" value={id} />
      <input type="hidden" name="line" value={line} />
      <input type="hidden" name="version" value={version} />
      <label className="admin-check"><input type="checkbox" name="paymentEntryError" value="yes" required/> This entry is a duplicate or was recorded in error.</label>
      <ReasonSelect action="paymentDelete" />
      {result.error && <p role="alert">{result.error}</p>}
      <div><button className="admin-sale-remove" disabled={pending}>{pending ? "Deleting…" : "Delete Payment"}</button></div>
    </ConfirmForm>
  </details>;
}

export function DeleteRefund({id,request,exchange = false}: {id:number;request:string;exchange?:boolean}) {
  const [result,submit,pending] = useActionState(removeRefund,{});
  return <details className="admin-sale-item">
    <summary>Delete refund</summary>
    <ConfirmForm action={submit} className="admin-sale-entry-edit" confirmation={exchange ? "delete this refund and reverse its account deduction" : "delete this refund and restore the original sale"}>
      <input type="hidden" name="sale" value={id}/>
      <input type="hidden" name="request" value={request}/>
      <label className="admin-field">Reason for deleting the refund<input name="reason" maxLength={500} required/></label>
      {result.error && <p role="alert">{result.error}</p>}
      <div><button className="admin-sale-remove" disabled={pending}>{pending ? "Deleting…" : "Delete Refund"}</button></div>
    </ConfirmForm>
  </details>;
}
