"use client";

import { useState } from "react";

type IssueSuggestion={issue:string;tokens:string[]};

export function TransferIssues({ initial = [""], onChange, suggestions=[] }: {
  initial?:string[];onChange?:(issues:string[])=>void;suggestions?:IssueSuggestion[];
}) {
  const [issues,setIssues] = useState(initial.length ? initial : [""]);
  function update(next: string[]) {
    setIssues(next);
    onChange?.(next);
  }
  return <fieldset className="admin-transfer-issue">
    <legend>Reported laptop issues</legend>
    {suggestions.length>0&&<div>
      <h3>Existing issues</h3>
      <ul className="admin-stock-categories">{suggestions.map(({issue,tokens})=>{
        const alreadyAdded=issues.some(entry=>entry.trim().toLowerCase()===issue.toLowerCase());
        const blank=issues.findIndex(entry=>!entry.trim());
        return <li key={issue}><button type="button" title={`Tokens: ${tokens.join(", ")}`}
          disabled={alreadyAdded||blank<0&&issues.length>=20}
          onClick={()=>update(blank<0?[...issues,issue]:issues.map((entry,index)=>index===blank?issue:entry))}>
          {issue}{alreadyAdded?" · Added":""}
        </button></li>;
      })}</ul>
    </div>}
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
