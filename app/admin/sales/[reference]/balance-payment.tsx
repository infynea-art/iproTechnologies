"use client";

import { DateInput } from "@/app/components/date-input";
import { useActionState } from "react";
import { recordBalancePayment } from "./actions";

export function BalancePayment({ id, request, date, accounts }: {
  id: number; request: string; date: string; accounts: { id: number; name: string; method: string }[];
}) {
  const [result, save, pending] = useActionState(recordBalancePayment, {});
  return <details className="admin-sale-item">
    <summary>Record balance payment</summary>
    <form action={save}>
      <input type="hidden" name="sale" value={id} />
      <input type="hidden" name="request" value={request} />
      <div className="admin-stock-fields">
        <label className="admin-field">Receiving account<select name="account" required defaultValue=""><option value="">Select account</option>
          {accounts.map((account) => <option key={account.id} value={account.id}>{account.name} · {account.method}</option>)}</select></label>
        <label className="admin-field">Amount (INR)<input name="amount" inputMode="decimal" required /></label>
        <DateInput className="admin-field" label="Payment date" name="date" required defaultValue={date} />
        <label className="admin-field">Payment reference<input name="reference" maxLength={150} /></label>
        <label className="admin-field">Remarks<input name="remarks" maxLength={500} /></label>
      </div>
      {result.error && <p role="alert">{result.error}</p>}
      <button className="admin-primary" disabled={pending}>{pending ? "Recording…" : "Record payment"}</button>
    </form>
  </details>;
}
