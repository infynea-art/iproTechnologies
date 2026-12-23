"use client";

import { useEffect,useRef,useState,type ComponentProps } from "react";
import { groupRupees } from "@/lib/amount-format";

type Props=Omit<ComponentProps<"input">,"type"|"step"|"onChange"|"value"|"defaultValue"|"min"|"max"> & {
  value?:string;defaultValue?:string|number;onValueChange?:(value:string)=>void;
  min?:string|number;max?:string|number;whole?:boolean;allowNone?:boolean;multiple?:boolean;
};

function ungroup(value:string) {
  return value.replace(/[,₹]/g,"");
}

export function AmountInput({name,value,defaultValue,onValueChange,min,max,whole=false,allowNone=false,multiple=false,...props}:Props) {
  const initial=ungroup(String(defaultValue ?? ""));
  const [local,setLocal]=useState(initial);
  const input=useRef<HTMLInputElement>(null);
  const raw=value===undefined?local:ungroup(value);
  const parts=multiple?raw.split("/"): [raw];
  const display=parts.map(part=>part.replace(/-?\d+(?:\.\d*)?/g,groupRupees)).join("/");
  const pattern=whole?/^-?\d+$/:/^-?\d+(?:\.\d{1,2})?$/;
  const error=raw.trim()&&!(allowNone&&/^none$/i.test(raw.trim()))&&parts.some(part=>{
    const text=part.trim(),number=Number(text);
    return !pattern.test(text)||!Number.isFinite(number)||(min!==undefined&&number<Number(min))||(max!==undefined&&number>Number(max));
  })?"Enter a valid amount within the allowed range.":"";
  useEffect(()=>{input.current?.setCustomValidity(error);},[error]);
  useEffect(()=>{
    if(value!==undefined)return;
    const form=input.current?.form;
    const reset=()=>setLocal(initial);
    form?.addEventListener("reset",reset);
    return ()=>form?.removeEventListener("reset",reset);
  },[initial,value]);

  return <>
    <input {...props} ref={input} type="text" inputMode={whole?"numeric":"decimal"} value={display}
      onChange={event=>{
        const target=event.currentTarget;
        const entered=target.value;
        const typed=ungroup(entered);
        const next=typed.replace(/^(-?)\./,"$10.");
        const draftPattern=whole?/^-?\d*$/:/^-?\d*(?:\.\d{0,2})?$/;
        const valid=multiple?next.split("/").every(part=>draftPattern.test(part.trim())):draftPattern.test(next);
        if(!valid&&!(allowNone&&/^(?:n|no|non|none)$/i.test(next)))return;
        const position=ungroup(entered.slice(0,target.selectionStart ?? entered.length)).length+next.length-typed.length;
        if(value===undefined)setLocal(next);
        onValueChange?.(next);
        requestAnimationFrame(()=>{
          if(document.activeElement!==target)return;
          let caret=0;
          while(caret<target.value.length&&ungroup(target.value.slice(0,caret)).length<position)caret++;
          target.setSelectionRange(caret,caret);
        });
      }}/>
    {name&&<input type="hidden" name={name} value={raw} disabled={props.disabled} form={props.form}/>}
  </>;
}
