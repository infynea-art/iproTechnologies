"use client";

import Link from "next/link";
import { useActionState } from "react";
import { saveProductDetails } from "./actions";

export function ProductDetailsEditor({id,fields,issues,cancelHref}:{id:string;fields:Record<string,string>;issues:string[];cancelHref:string}) {
  const [error,action,pending]=useActionState(saveProductDetails,"");
  return <form id="edit-product" className="admin-card" action={action}>
    <h2>Edit Product Details</h2>
    <input type="hidden" name="product" value={id}/>
    <input type="hidden" name="version" value={JSON.stringify({...fields,serviceIssues:issues.join("\n")})}/>
    <div className="admin-stock-fields">
      {Object.entries(fields).map(([label,value])=><label className="admin-field" key={label}>
        {label}<input name={label} defaultValue={value} maxLength={150} required={label==="Model"}/>
      </label>)}
    </div>
    <label className="admin-field">Service issues
      <textarea name="serviceIssues" rows={5} defaultValue={issues.join("\n")} maxLength={3020}
        placeholder="Enter one issue per line" aria-describedby="product-issue-help"/>
    </label>
    <p id="product-issue-help">Add, edit, or remove issues for this product. Use one line per issue.</p>
    {error&&<p role="alert">{error}</p>}
    <div className="inventory-actions">
      <button className="admin-primary" disabled={pending}>{pending?"Saving…":"Save Details"}</button>
      <Link href={cancelHref}>Cancel</Link>
    </div>
  </form>;
}
