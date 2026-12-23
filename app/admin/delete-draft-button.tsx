"use client";

import { useState,useTransition } from "react";
import { confirmAdminAction } from "./confirm-form";
import { deleteSavedDraft } from "./delete-draft-action";

export function DeleteDraftButton({scope,request,onDeleted,disabled}:{
  scope:string;request:string;onDeleted?:()=>void;disabled?:boolean;
}) {
  const [result,setResult]=useState<{deleted?:boolean;error?:string}>();
  const [pending,start]=useTransition();
  if(result?.deleted)return <span role="status">Draft deleted.</span>;
  return <>
    <button type="button" disabled={disabled||pending} onClick={()=>{
      if(pending||!confirmAdminAction("delete this draft"))return;
      start(async()=>{
        try {
          const response=await deleteSavedDraft(scope,request);
          setResult(response);
          if(response.deleted)onDeleted?.();
        } catch {
          setResult({error:"Couldn’t delete the draft. Try again."});
        }
      });
    }}>{pending?"Deleting…":"Delete Draft"}</button>
    {result?.error&&<span role="alert">{result.error}</span>}
  </>;
}
