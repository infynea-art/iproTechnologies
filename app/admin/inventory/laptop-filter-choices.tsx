"use client";

import { useId, useState } from "react";

export type LaptopFilterChoice = {
  name:string;
  label:string;
  selected:string[];
  options:{value:string;label:string}[];
};

export function LaptopFilterChoices({filters}:{filters:LaptopFilterChoice[]}) {
  const panelId=useId();
  const [open,setOpen]=useState("");
  const [selections,setSelections]=useState<Record<string,string[]>>(
    ()=>Object.fromEntries(filters.map(({name,selected})=>[name,selected])),
  );
  const active=filters.find(filter=>filter.name===open);
  const toggle=(name:string,value:string,checked:boolean)=>setSelections(previous=>({
    ...previous,[name]:checked ? [...previous[name],value] : previous[name].filter(item=>item!==value),
  }));

  return <div className="inventory-laptop-filter-options">
    <div className="inventory-filter-choice-grid">
      {filters.map(({name,label})=>{
        const count=selections[name].length;
        return <button className="inventory-filter-choice" key={name} type="button" data-selected={count>0 || undefined}
          aria-expanded={open===name} aria-controls={panelId} onClick={()=>setOpen(current=>current===name?"":name)}>
          <span>{label}</span>{count>0 && <span className="inventory-filter-count" aria-label={`${count} selected`}>{count}</span>}
          <span className="inventory-filter-chevron" aria-hidden="true">▾</span>
        </button>;
      })}
    </div>
    <div id={panelId} hidden={!active}>
      {active && <fieldset className="inventory-filter-choice-panel">
        <legend>{active.label}</legend>
        <div className="inventory-filter-checks">
          {active.options.map(({value,label})=><label key={value}>
            <input type="checkbox" checked={selections[active.name].includes(value)}
              onChange={event=>toggle(active.name,value,event.target.checked)}/>
            <span>{label}</span>
          </label>)}
        </div>
      </fieldset>}
    </div>
    {Object.entries(selections).flatMap(([name,values])=>values.map(value=>
      <input key={JSON.stringify([name,value])} type="hidden" name={name} value={value}/>))}
  </div>;
}
