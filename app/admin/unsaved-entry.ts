"use client";

import { useCallback, useEffect, useRef } from "react";

const unsavedEntries=new Set<symbol>();
const discardMessage="This entry has unsaved changes. Discard it and leave this page?";

type HistoryNavigationEvent = Event & {
  navigationType:string;
  destination:{sameDocument:boolean};
  hashChange:boolean;
};

function warnBeforeUnload(event:BeforeUnloadEvent) {
  event.preventDefault();
  event.returnValue="";
}

function setDirty(entry:symbol,dirty:boolean) {
  const wasDirty=unsavedEntries.size>0;
  if(dirty)unsavedEntries.add(entry);
  else unsavedEntries.delete(entry);
  if(!wasDirty&&unsavedEntries.size)window.addEventListener("beforeunload",warnBeforeUnload);
  if(wasDirty&&!unsavedEntries.size)window.removeEventListener("beforeunload",warnBeforeUnload);
}

export function useUnsavedEntry(saved?:object,snapshot?:string) {
  const entry=useRef(Symbol());
  const baseline=useRef(snapshot);
  const successfulSave=useRef(saved);

  useEffect(()=>{
    const key=entry.current;
    return ()=>setDirty(key,false);
  },[]);

  useEffect(()=>{
    if(saved&&saved!==successfulSave.current){
      baseline.current=snapshot;
      setDirty(entry.current,false);
    }else if(snapshot!==undefined){
      setDirty(entry.current,snapshot!==baseline.current);
    }
    successfulSave.current=saved;
  },[saved,snapshot]);

  return useCallback(()=>setDirty(entry.current,true),[]);
}

export function confirmDiscardEntry() {
  if(!unsavedEntries.size)return true;
  if(!window.confirm(discardMessage))return false;
  unsavedEntries.clear();
  window.removeEventListener("beforeunload",warnBeforeUnload);
  return true;
}

export function useUnsavedEntryNavigation() {
  useEffect(()=>{
    const navigation=(window as Window&{navigation?:EventTarget}).navigation;
    const followLink=(event:MouseEvent)=>{
      if(!unsavedEntries.size||event.button!==0||event.metaKey||event.ctrlKey||event.altKey||event.shiftKey||
        !(event.target instanceof Element))return;
      const link=event.target.closest<HTMLAnchorElement>("a[href]");
      if(!link||link.hasAttribute("download")||link.target&&link.target!=="_self")return;
      const destination=new URL(link.href);
      if(destination.origin!==location.origin||
        destination.pathname===location.pathname&&destination.search===location.search)return;
      if(!window.confirm(discardMessage)){
        event.preventDefault();
        event.stopPropagation();
      }
    };
    const traverse=(navigationEvent:Event)=>{
      const event=navigationEvent as HistoryNavigationEvent;
      if(event.cancelable&&event.navigationType==="traverse"&&event.destination.sameDocument&&!event.hashChange&&
        !confirmDiscardEntry())event.preventDefault();
    };
    document.addEventListener("click",followLink,true);
    navigation?.addEventListener("navigate",traverse);
    return ()=>{
      document.removeEventListener("click",followLink,true);
      navigation?.removeEventListener("navigate",traverse);
    };
  },[]);
}
