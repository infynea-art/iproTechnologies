"use client";

import { WorkspaceTable } from "@/app/admin/workspace-table";
import Link from "next/link";
import { useActionState,useEffect,useRef,useState,useTransition,type FormEvent,type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { DateInput } from "@/app/components/date-input";
import { ConfirmForm } from "../confirm-form";
import { deleteFaultyInventory,saveInventoryEdit, saveInventoryReturn } from "./actions";

type Entry={token:string;version:string;label:string;values:Record<string,string>};
export function InventoryEditor({mode,entries,fields,cancelHref}: {mode:"prices"|"details";entries:Entry[];fields:readonly string[];cancelHref?:string}) {
  const [selected,setSelected]=useState(entries.length===1?[entries[0].token]:[]);
  const [preview,setPreview]=useState<FormData>();
  const [state,action,pending]=useActionState(saveInventoryEdit,{});
  const [,startTransition]=useTransition();
  const router=useRouter();
  useEffect(()=>{if(state.saved)router.refresh();},[router,state.saved]);
  const chosen=entries.filter((entry)=>selected.includes(entry.token));

  function review(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(!chosen.length)return;
    const form=new FormData(event.currentTarget);
    for(const entry of chosen) {
      form.append("token",entry.token);
      form.append("version",entry.version);
    }
    setPreview(form);
  }
  const changes=fields.filter((field)=>preview?.has(field) && (mode==="details"||String(preview.get(field)).trim()));
  const cancel=cancelHref&&(pending?<button type="button" disabled>Cancel</button>:<Link href={cancelHref} scroll={false}>Cancel</Link>);
  return <section className="admin-card inventory-editor">
    <h2>{mode==="prices"?"Update prices":"Edit details"}</h2>
    <form onSubmit={review} hidden={!!preview&&!state.saved}>
      <input type="hidden" name="mode" value={mode} />
      {entries.length>1&&<fieldset>
        <legend>Select laptops</legend>
        <label className="admin-check"><input type="checkbox" checked={selected.length===entries.length}
          onChange={(event)=>setSelected(event.target.checked?entries.map(({token})=>token):[])} /> Select all {entries.length} tokens</label>
        <div className="inventory-selection">{entries.map(({token,label})=><label key={token} className="admin-check">
          <input type="checkbox" checked={selected.includes(token)} onChange={(event)=>setSelected(event.target.checked?[...selected,token]:selected.filter((value)=>value!==token))} />
          {token} · {label}
        </label>)}</div>
      </fieldset>}
      <div className="admin-stock-fields">
        {fields.map((field)=><label className="admin-field" key={field}>{field}
          <input name={field} defaultValue={mode==="details"?entries[0]?.values[field]:undefined} type={mode==="prices"&&field!=="Sale Between"?"number":"text"}
            min={mode==="prices"?0:undefined} step={mode==="prices"?1:undefined} maxLength={field==="Remarks"?2000:150} />
        </label>)}
        <label className="admin-field">Reason<input name="reason" maxLength={500} required /></label>
      </div>
      <div className="inventory-actions">
        <button className="admin-primary" disabled={!chosen.length||pending}>Preview changes</button>
        {cancel}
      </div>
    </form>
    {preview&&!state.saved&&<section className="inventory-change-preview">
      <h3>{chosen.length} {chosen.length===1?"token":"tokens"} selected</h3>
      <div className="admin-stock-table"><WorkspaceTable><thead><tr><th scope="col">Token</th><th scope="col">Field</th><th scope="col">Previous</th><th scope="col">New</th></tr></thead>
        <tbody>{chosen.flatMap((entry)=>changes.filter((field)=>entry.values[field]!==String(preview.get(field)).trim()).map((field)=>
          <tr key={`${entry.token}:${field}`}><td>{entry.token}</td><td>{field}</td><td>{entry.values[field]||"—"}</td><td>{String(preview.get(field)).trim()||"—"}</td></tr>))}</tbody>
      </WorkspaceTable></div>
      <div className="inventory-actions"><button type="button" onClick={()=>setPreview(undefined)}>Back to edit</button>
        <button type="button" className="admin-primary" disabled={pending||!changes.length} onClick={()=>startTransition(()=>action(preview))}>{pending?"Saving…":"Confirm changes"}</button>{cancel}</div>
    </section>}
    {state.error&&<p role="alert">{state.error}</p>}{state.saved&&<p role="status">Inventory updated.</p>}
  </section>;
}

export function PrintInventory() {
  return <button type="button" onClick={()=>window.print()}>Print</button>;
}

const tokenColumnBreakpoints: Record<string, "wide" | "medium" | undefined> = {
  Series: "wide", Processor: "wide", RAM: "wide", SSD: "wide", "Offer Price": "wide", "Final Price": "wide",
  Brand: "medium", Condition: "medium", Location: "medium",
};

export function TokenGrid({rows,fields,bulkHref,initialSort,hasActions}: {
  rows:{token:string;href:string;cells:string[];stock?:"sold"|"service";actions?:ReactNode}[];fields:string[];bulkHref?:string;hasActions?:boolean;
  initialSort?:{index:number;descending:boolean};
}) {
  const [chosen,setChosen]=useState<string[]>([]);
  const allSelected=rows.length>0&&rows.every(({token})=>chosen.includes(token));
  const [sort,setSort]=useState(initialSort ?? {index:-1,descending:false});
  const sorted=[...rows].sort((a,b)=>{
    const order=(sort.index<0?a.token:a.cells[sort.index]).localeCompare(sort.index<0?b.token:b.cells[sort.index],"en",{numeric:true,sensitivity:"base"});
    return sort.descending?-order:order;
  });
  const toggleSort=(index:number)=>setSort({index,descending:sort.index===index&&!sort.descending});
  return <div className="inventory-token-grid">
    {bulkHref&&chosen.length>0&&<div className="inventory-actions inventory-print-hide">
      <Link href={`${bulkHref}&selected=${encodeURIComponent(chosen.join(","))}`}>Update prices for {chosen.length} selected</Link>
    </div>}
    <div className="admin-stock-table inventory-token-table" role="region" aria-label="Inventory token columns" tabIndex={0}><WorkspaceTable compact><thead><tr>
      {bulkHref&&<th className="inventory-print-hide inventory-token-check"><input aria-label="Select all visible tokens" type="checkbox" checked={allSelected} onChange={(event)=>setChosen(event.target.checked?rows.map(({token})=>token):[])} /></th>}
      <th scope="col" className="inventory-token-id" aria-sort={sort.index===-1?sort.descending?"descending":"ascending":undefined}><button type="button" onClick={()=>toggleSort(-1)}>Token</button></th>
      {fields.map((field,index)=><th key={field} scope="col" title={field} data-token-column={tokenColumnBreakpoints[field]} aria-sort={sort.index===index?sort.descending?"descending":"ascending":undefined}><button type="button" onClick={()=>toggleSort(index)}>{field}</button></th>)}
      {hasActions&&<th scope="col" className="inventory-print-hide">Actions</th>}
    </tr></thead><tbody>{sorted.map(({token,href,cells,actions,stock})=><tr key={token} data-stock-status={stock}>
      {bulkHref&&<td className="inventory-print-hide inventory-token-check"><input type="checkbox" aria-label={`Select token ${token}`} checked={chosen.includes(token)}
        onChange={(event)=>setChosen(event.target.checked?[...chosen,token]:chosen.filter((value)=>value!==token))}/></td>}
      <td className="inventory-token-id"><Link href={href} title={token}>{token}</Link></td>
      {cells.map((value,index)=><td key={fields[index]} title={value}
        data-token-column={tokenColumnBreakpoints[fields[index]]}>{value||"—"}</td>)}
      {hasActions&&<td className="inventory-print-hide"><div className="inventory-actions">{actions}</div></td>}
    </tr>)}</tbody></WorkspaceTable></div>
  </div>;
}

export function StockModelSelect({options,value,href,name="stockModel",allLabel="All models"}: {
  options:{key:string;label:string}[];value?:string;href:string;name?:string;allLabel?:string;
}) {
  const router=useRouter();
  return <select name={name} defaultValue={value||""} onChange={(event)=>{
    const target=new URL(href,window.location.origin);
    if(event.target.value)target.searchParams.set(name,event.target.value);
    router.push(target.pathname+target.search,{scroll:false});
  }}>
    <option value="">{allLabel}</option>
    {value&&!options.some(({key})=>key===value)&&<option value={value}>Selected model</option>}
    {options.map(({key,label})=><option key={key} value={key}>{label}</option>)}
  </select>;
}

export function InventorySearch({query,href,name="q",placeholder}: {query?:string;href:string;name?:string;placeholder:string}) {
  const [draft,setDraft]=useState(query??"");
  const router=useRouter();
  const timeout=useRef<ReturnType<typeof setTimeout>|null>(null);
  useEffect(()=>()=>{if(timeout.current)clearTimeout(timeout.current);},[]);
  return <input name={name} type="search" value={draft} maxLength={120} placeholder={placeholder} onKeyDown={(event)=>{
    if(event.key==="Enter"&&!event.nativeEvent.isComposing&&timeout.current)clearTimeout(timeout.current);
  }} onChange={(event)=>{
    const value=event.target.value;
    setDraft(value);
    if(timeout.current)clearTimeout(timeout.current);
    timeout.current=setTimeout(()=>{
      const target=new URL(href,window.location.origin);
      if(value.trim())target.searchParams.set(name,value.trim());else target.searchParams.delete(name);
      router.replace(target.pathname+target.search,{scroll:false});
    },300);
  }}/>;
}

export function ReturnEditor({token,version,date,sites,replacements,reference}:{
  token:string;version:string;date:string;sites:{value:string;label:string}[];replacements:{token:string;location:string;label:string}[];reference:string;
}) {
  const [state,action,pending]=useActionState(saveInventoryReturn,{});
  const [location,setLocation]=useState(sites[0]?.value??"");
  const router=useRouter();
  useEffect(()=>{if(state.saved)router.replace(`/admin/inventory?token=${encodeURIComponent(token)}`);},[router,state.saved,token]);
  return <section className="admin-card inventory-editor inventory-print-hide">
    <h2>Return or replace laptop</h2>
    <ConfirmForm action={action} confirmation="post this return to inventory">
      <input type="hidden" name="token" value={token}/><input type="hidden" name="version" value={version}/>
      <div className="admin-stock-fields">
        <DateInput className="admin-field" label="Return date" name="date" required defaultValue={date} />
        <label className="admin-field">Receiving location<select name="location" value={location} onChange={(event)=>setLocation(event.target.value)}>
          {sites.map((site)=><option value={site.value} key={site.value}>{site.label}</option>)}</select></label>
        <label className="admin-field">Sale reference<input name="reference" defaultValue={reference} maxLength={150} required/></label>
        <label className="admin-field">Replacement token<select key={location} name="replacement">
          <option value="">Return only</option>{replacements.filter((unit)=>unit.location===location).map((unit)=><option value={unit.token} key={unit.token}>{unit.token} · {unit.label}</option>)}
        </select></label>
        <label className="admin-field">Reason<input name="reason" maxLength={500} required/></label>
      </div>
      <p className="inventory-info">The returned laptop goes to inspection. This entry records the stock movement. Handle any refund against the original sale.</p>
      <button className="admin-primary" disabled={pending}>{pending?"Posting…":"Post return"}</button>
      {state.error&&<p role="alert">{state.error}</p>}
    </ConfirmForm>
  </section>;
}


export function DeleteFaultyToken({token,version,cancelHref}:{token:string;version:string;cancelHref:string}) {
  const [state,action,pending]=useActionState(deleteFaultyInventory,{});
  const router=useRouter();
  useEffect(()=>{
    if(state.saved)router.replace("/admin/inventory?status=faulty");
  },[router,state.saved]);
  return <section id="delete-token" className="admin-card inventory-editor inventory-print-hide">
    <h2>Delete token {token} from Faulty Stock</h2>
    <p>The token will be archived and its transaction history will remain available.</p>
    <ConfirmForm action={action} confirmation={`archive token ${token} and remove it from Faulty Stock`}>
      <input type="hidden" name="token" value={token}/>
      <input type="hidden" name="version" value={version}/>
      <label className="admin-field">Reason<input name="reason" maxLength={500} required/></label>
      {state.error&&<p role="alert">{state.error}</p>}
      <div className="inventory-actions">
        <button type="submit" data-danger="true" disabled={pending||state.saved}>Delete from Faulty Stock</button>
        <Link href={cancelHref}>Cancel</Link>
      </div>
    </ConfirmForm>
  </section>;
}
