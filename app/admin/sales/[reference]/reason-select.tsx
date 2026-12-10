"use client";

import { useId, useState } from "react";

const reasons = {
  saleEdit: ["Wrong Entry", "Need to Change", "Incorrect customer details", "Incorrect sale date", "Update payment follow-up"],
  paymentEdit: ["Wrong Entry", "Need to Change", "Incorrect amount", "Incorrect receiving account", "Incorrect payment date"],
  paymentDelete: ["Wrong Entry", "Need to Change", "Duplicate payment", "Payment not received", "Payment recorded against the wrong sale"],
  saleEntry: ["Wrong Entry", "Need to Change", "Duplicate sale", "Incorrect product or token", "Incorrect customer or sale location"],
};

export function ReasonSelect({ action, disabled }: { action: keyof typeof reasons; disabled?: boolean }) {
  const id = useId();
  const [selection, setSelection] = useState("");
  const other = selection === "other";
  return <div className="admin-reason-fields">
    <label className="admin-field" htmlFor={id}>Reason</label>
    <select className="admin-reason-select" id={id} name={other ? undefined : "reason"} required disabled={disabled}
      value={selection} onChange={(event) => setSelection(event.target.value)}>
      <option value="">Select reason</option>
      {reasons[action].map((reason) => <option key={reason}>{reason}</option>)}
      <option value="other">Other</option>
    </select>
    {other && <label className="admin-field">Other reason<input name="reason" maxLength={500} required disabled={disabled} /></label>}
  </div>;
}
