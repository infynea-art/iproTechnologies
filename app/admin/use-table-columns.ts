"use client";

import { useSyncExternalStore } from "react";

const eventName="ipro-table-columns";
const memory=new Map<string,string>();

function subscribe(listener:()=>void) {
  window.addEventListener(eventName,listener);
  window.addEventListener("storage",listener);
  return ()=>{
    window.removeEventListener(eventName,listener);
    window.removeEventListener("storage",listener);
  };
}

export function useTableColumns(key:string) {
  const storageKey="ipro-columns:"+key;
  const saved=useSyncExternalStore(subscribe,()=>{
    try {return localStorage.getItem(storageKey)??"[]";} catch {return memory.get(storageKey)??"[]";}
  },()=>"[]");
  let hidden:string[]=[];
  try {
    const parsed:unknown=JSON.parse(saved);
    if(Array.isArray(parsed))hidden=parsed.filter((value):value is string=>typeof value==="string");
  } catch { /* Preferences are optional. */ }
  function setHidden(next:string[]) {
    const value=JSON.stringify(next);
    try {localStorage.setItem(storageKey,value);} catch {memory.set(storageKey,value);}
    window.dispatchEvent(new Event(eventName));
  }
  return [hidden,setHidden] as const;
}
