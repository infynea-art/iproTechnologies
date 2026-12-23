"use client";

import { ConfirmForm } from "@/app/admin/confirm-form";
import { useActionState } from "react";
import { removeReceipt } from "./actions";

export function DeleteReceipt({ reference, initiallyOpen }: { reference: string; initiallyOpen: boolean }) {
  const [result, submit, pending] = useActionState(removeReceipt,{});
  return <details id="receipt-delete" className="admin-card admin-stock-receipt-delete" open={initiallyOpen}>
    <summary>Confirm receipt deletion</summary>
    <ConfirmForm action={submit} confirmation="delete this receipt and reverse its stock">
      <input type="hidden" name="receipt" value={reference} />
      <label className="admin-field">Reason<select name="reason" required defaultValue="">
        <option value="">Select reason</option>
        {["Wrong Entry","Need to Change","Duplicate receipt","Incorrect quantity or location"].map((reason) => <option key={reason}>{reason}</option>)}
      </select></label>
      <p>Deleting this receipt reverses its stock.</p>
      {result.error && <p role="alert">{result.error}</p>}
      <button className="admin-stock-delete-button" disabled={pending}>{pending ? "Deleting…" : "Confirm deletion"}</button>
    </ConfirmForm>
  </details>;
}
