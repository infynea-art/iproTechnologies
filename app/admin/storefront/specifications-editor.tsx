"use client";

import { useState } from "react";
import type { ProductDetail } from "@/lib/products";
import { editableDetail } from "./listing-fields";

export function SpecificationsEditor({rows,names}:{rows:ProductDetail[];names:{label:string;heading:string;active:boolean}[]}) {
  const [added,setAdded]=useState<ProductDetail[]>([]);
  const [adding,setAdding]=useState(false);
  const [choice,setChoice]=useState("");
  const [value,setValue]=useState("");
  const specs=[...rows,...added];
  const headings=new Map(names.map(({label,heading})=>[label.toLowerCase(),heading]));
  const choices=names.filter(({label,active})=>active&&editableDetail(label)&&
    !specs.some((row)=>row.label.toLowerCase()===label.toLowerCase()));
  function close() {setAdding(false);setChoice("");setValue("");}
  function update() {
    if(!choice||!value.trim())return;
    setAdded([...added,{label:choice,value:value.trim()}]);
    close();
  }
  return <details className="sf-panel" open>
    <summary>Specifications</summary>
    <div className="sf-specs">
      {specs.map(({label,value})=><label key={label}>
        {headings.get(label.toLowerCase())??label}
        <input type="hidden" name="specLabel" value={label}/>
        <input name="specValue" maxLength={350} placeholder="Enter a value" defaultValue={value}/>
      </label>)}
    </div>
    {adding?<fieldset className="sf-spec-add">
      <legend>Add specification</legend>
      <label>Specification<select value={choice} onChange={(event)=>setChoice(event.target.value)}>
        <option value="">Select a name</option>
        {choices.map(({label,heading})=><option key={label} value={label}>{heading}</option>)}
      </select></label>
      <label>Value<input value={value} maxLength={350} onChange={(event)=>setValue(event.target.value)}
        onKeyDown={(event)=>{if(event.key==="Enter"){event.preventDefault();update();}}}/></label>
      <div className="sf-buttons">
        <button type="button" onClick={close}>Cancel</button>
        <button type="button" className="admin-primary" disabled={!choice||!value.trim()}
          onClick={update}>Update</button>
      </div>
    </fieldset>:<button type="button" disabled={specs.length>=70||!choices.length} onClick={()=>setAdding(true)}>+ Add specification</button>}
    <p className="sf-hint">Clear a value to remove it. Manage specification names in Administration → Master Data → Storefront Specification Names.</p>
  </details>;
}
