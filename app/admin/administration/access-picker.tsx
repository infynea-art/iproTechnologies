"use client";

import { useState } from "react";

type Group = { label: string; sensitive?: boolean; options: { key: string; label: string }[] };

export function AccessPicker({groups,initial,inputName="permission",selectionLabel="Modules"}:{groups:Group[];initial:string[];inputName?:string;selectionLabel?:string}) {
  const [selected,setSelected]=useState(()=>new Set(initial));
  const keys=groups.filter(group=>!group.sensitive).flatMap(group=>group.options.map(option=>option.key));
  const allSelected=keys.every(key=>selected.has(key));

  function update(keys:string[],checked:boolean) {
    setSelected(previous=>{
      const next=new Set(previous);
      for(const key of keys) {
        if(checked)next.add(key);
        else next.delete(key);
      }
      return next;
    });
  }

  return <div className="administration-permissions">
    <div className="administration-options">
      <button type="button" onClick={()=>update(keys,!allSelected)}>{(allSelected?"Clear All ":"Select All ")+selectionLabel}</button>
    </div>
    {groups.map(group=>{
      const groupKeys=group.options.map(option=>option.key);
      const complete=groupKeys.every(key=>selected.has(key));
      return <fieldset key={group.label} className="administration-fieldset">
        <legend>{group.label}</legend>
        <button type="button" aria-label={(complete?"Clear all ":"Select all ")+group.label+" permissions"}
          onClick={()=>update(groupKeys,!complete)}>{complete?"Clear All":"Select All"}</button>
        {group.options.map(option=><label key={option.key} className="admin-check">
          <input type="checkbox" name={inputName} value={option.key} checked={selected.has(option.key)}
            onChange={event=>update([option.key],event.target.checked)}/>{option.label}
        </label>)}
      </fieldset>;
    })}
  </div>;
}
