"use client";

import { useState } from "react";

export function TransferIssues({ initial = [""], onChange }: { initial?: string[]; onChange?: (issues: string[]) => void }) {
  const [issues,setIssues] = useState(initial.length ? initial : [""]);
  function update(next: string[]) {
    setIssues(next);
    onChange?.(next);
  }
  return <fieldset className="admin-transfer-issue">
    <legend>Reported laptop issues</legend>
    {issues.map((issue,index) => <div className="admin-stock-fields" key={index}>
      <label className="admin-field">Issue {index+1}
        <textarea name="issue" maxLength={1000} required value={issue} onChange={(event) =>
          update(issues.map((entry,position) => position === index ? event.target.value : entry))} />
      </label>
      {issues.length > 1 && <div><button type="button" aria-label={`Remove issue ${index+1}`} onClick={() =>
        update(issues.filter((_,position) => position !== index))}>Remove</button></div>}
    </div>)}
    <button type="button" disabled={issues.length >= 20} onClick={() => update([...issues,""])}>+ Add issue</button>
  </fieldset>;
}
