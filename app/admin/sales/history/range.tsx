"use client";

import { useState } from "react";
import { DateInput } from "@/app/components/date-input";

export function SalesDateRange({range,from,to}:{range:string;from:string;to:string}) {
  const [selected,setSelected]=useState(range);
  return <>
    <label className="admin-field">Date range<select name="range" value={selected} onChange={(event)=>setSelected(event.target.value)}>
      <option value="">All dates</option><option value="month">This month</option><option value="previous">Previous month</option><option value="custom">Custom range</option>
    </select></label>
    {selected==="custom"&&<>
      <DateInput className="admin-field" name="from" label="From" defaultValue={from}/>
      <DateInput className="admin-field" name="to" label="To" defaultValue={to}/>
    </>}
  </>;
}
