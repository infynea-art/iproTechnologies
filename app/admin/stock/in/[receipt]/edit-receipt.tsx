"use client";

import { WorkspaceTable } from "@/app/admin/workspace-table";
import { DateInput } from "@/app/components/date-input";
import { ConfirmForm } from "@/app/admin/confirm-form";
import { useActionState, useState } from "react";
import { correctReceipt } from "./actions";

export function EditReceipt({ reference, originalDate, originalRemarks, initiallyOpen }: {
  reference: string; originalDate: string; originalRemarks: string; initiallyOpen: boolean;
}) {
  const [date, setDate] = useState(originalDate);
  const [remarks, setRemarks] = useState(originalRemarks);
  const [result, save, pending] = useActionState(correctReceipt, {});
  const changed = date !== originalDate || remarks.trim() !== originalRemarks;

  return <details id="receipt-editor" className="admin-card admin-receipt-edit" open={initiallyOpen}>
    <summary>Edit Receipt</summary>
    <ConfirmForm action={save} confirmation="save this stock receipt correction">
      <input type="hidden" name="receipt" value={reference} />
      <input type="hidden" name="previousDate" value={originalDate} />
      <input type="hidden" name="previousRemarks" value={originalRemarks} />
      <div className="admin-stock-fields">
        <DateInput className="admin-field" label="Transaction date" name="date" value={date} onDateChange={(date) => setDate(date)} required />
        <label className="admin-field">Receipt remarks<textarea name="remarks" value={remarks} onChange={(event) => setRemarks(event.target.value)} maxLength={2000} /></label>
      </div>
      {changed && <>
        <div className="admin-stock-table">
          <WorkspaceTable>
            <thead><tr><th scope="col">Field</th><th scope="col">Previous value</th><th scope="col">Corrected value</th></tr></thead>
            <tbody>
              {date !== originalDate && <tr><td>Transaction date</td><td>{originalDate}</td><td>{date || "—"}</td></tr>}
              {remarks.trim() !== originalRemarks && <tr><td>Receipt remarks</td><td>{originalRemarks || "—"}</td><td>{remarks.trim() || "—"}</td></tr>}
            </tbody>
          </WorkspaceTable>
        </div>
        <label className="admin-field">Reason for correction<textarea name="reason" required maxLength={500} /></label>
        <div className="admin-receipt-actions">
          <button type="button" disabled={pending} onClick={() => { setDate(originalDate); setRemarks(originalRemarks); }}>Cancel</button>
          <button className="admin-primary" disabled={pending}>{pending ? "Saving…" : "Save correction"}</button>
        </div>
      </>}
      {result.error && <p role="alert">{result.error}</p>}
      {result.saved && <p role="status">Correction recorded.</p>}
    </ConfirmForm>
  </details>;
}
