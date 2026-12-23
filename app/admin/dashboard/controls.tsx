"use client";

import { useEffect,useState } from "react";
import { useRouter } from "next/navigation";

export function DashboardRefresh() {
  const router=useRouter();
  useEffect(()=>{
    const interval=15_000;
    let lastRefresh=performance.now();
    const refresh=()=>{
      const now=performance.now();
      if(document.visibilityState!=="visible"||now-lastRefresh<interval)return;
      lastRefresh=now;
      router.refresh();
    };
    const timer=window.setInterval(refresh,interval);
    window.addEventListener("focus",refresh);
    document.addEventListener("visibilitychange",refresh);
    return ()=>{
      window.clearInterval(timer);
      window.removeEventListener("focus",refresh);
      document.removeEventListener("visibilitychange",refresh);
    };
  },[router]);
  return null;
}

export function DashboardDates({period,from,to,periods}:{period:string;from:string;to:string;periods:readonly (readonly [string,string])[]}) {
  const [value,setValue]=useState(period);
  return <>
    <label>Date range<select name="period" value={value} onChange={(event)=>setValue(event.target.value)}>
      {periods.map(([id,label])=><option key={id} value={id}>{label}</option>)}
    </select></label>
    {value==="custom"&&<>
      <label>From<input type="date" name="from" defaultValue={from} required/></label>
      <label>To<input type="date" name="to" defaultValue={to} required/></label>
    </>}
  </>;
}
