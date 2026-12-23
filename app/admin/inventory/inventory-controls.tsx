"use client";

import { AmountInput } from "@/app/components/amount-input";

import { useUnsavedEntry } from "@/app/admin/unsaved-entry";

import { useColumnFilters } from "./inventory-column-filters";
import { WorkspaceTable } from "@/app/admin/workspace-table";
import Link from "next/link";
import { useActionState,useEffect,useRef,useState,useTransition,type FormEvent,type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { serviceIssueTextError } from "@/lib/service-workflow";
import { DateInput } from "@/app/components/date-input";
import { ConfirmForm } from "../confirm-form";
import { deleteFaultyInventory,saveInventoryEdit,saveInventoryIssueDisposition,saveInventoryReturn } from "./actions";
import { openInventoryQCAction, type ServiceResult } from "../service/actions";

export function OpenInventoryQC({token,complete=false,auditId}:{token:string;complete?:boolean;auditId?:string}) {
  const [result,action,pending]=useActionState<ServiceResult>(()=>openInventoryQCAction(token,complete,auditId),{});
  return <form action={action}>
    <button type="submit" disabled={pending}>{pending?"Opening…":complete?"Service Done":"Complete QC"}</button>
    {result.error&&<p role="alert">{result.error}</p>}
  </form>;
}

type Entry={token:string;version:string;label:string;values:Record<string,string>;requiresSerial?:boolean};
export function InventoryEditor({mode,entries,fields,cancelHref,serviceIssues,auditId}: {mode:"prices"|"details";entries:Entry[];fields:readonly string[];cancelHref?:string;auditId?:string;serviceIssues?:{version:string;issues:string[]}}) {
  const [selected,setSelected]=useState(entries.length===1?[entries[0].token]:[]);
  const [removedIssues,setRemovedIssues]=useState<string[]>([]);
  const [editedIssues,setEditedIssues]=useState(new Map<string,string>());
  const [issueDrafts,setIssueDrafts]=useState(new Map<string,string>());
  const [newIssues,setNewIssues]=useState<string[]>([]);
  const [preview,setPreview]=useState<FormData>();
  const [feedback,setFeedback]=useState<{message:string;field?:string}>();
  const formRef=useRef<HTMLFormElement>(null);
  const errorRef=useRef<HTMLParagraphElement>(null);
  const [state,action,pending]=useActionState(async(previous:Awaited<ReturnType<typeof saveInventoryEdit>>,form:FormData)=>{
    const result=await saveInventoryEdit(previous,form);
    if(result.error){
      const row=/^Service issue (\d+):/.exec(result.error);
      if(row)focusIssue(Number(row[1])-1,result.error);
      else {
        const message=result.error.toLowerCase();
        const field=["reason","Serial number",...fields].find(name=>
          message.startsWith(`check ${name.toLowerCase()}`)||message.startsWith(`enter ${name.toLowerCase()}`)||
          message.startsWith("fill in the required fields")&&message.split(":")[1]?.split(/[,\.]/).some(value=>value.trim()===name.toLowerCase())||
          name==="Serial number"&&message.includes("serial number is already"));
        returnToEdit(result.error,field);
      }
    }
    return result;
  },{});
  useEffect(()=>{
    if(!feedback||preview)return;
    const input=feedback.field?formRef.current?.querySelector<HTMLElement>(`[data-inventory-field="${CSS.escape(feedback.field)}"]`):undefined;
    (input??errorRef.current)?.focus();
  },[feedback,preview]);
  const markUnsaved=useUnsavedEntry(state.saved?state:undefined);
  const [,startTransition]=useTransition();
  const router=useRouter();
  useEffect(()=>{if(state.saved)router.refresh();},[router,state.saved]);
  const chosen=entries.filter((entry)=>selected.includes(entry.token));
  const hasOpenIssueEdits=[...issueDrafts.keys()].some(issue=>!removedIssues.includes(issue));
  const issueEdits=[...editedIssues].map(([before,after])=>[before,after.trim()] as const)
    .filter(([before,after])=>after!==before&&!removedIssues.includes(before));


  function returnToEdit(message:string,field?:string) {
    setPreview(undefined);
    setFeedback({message,field});
  }

  function focusIssue(index:number,message:string) {
    const edit=issueEdits[index];
    if(edit){
      setIssueDrafts(current=>new Map(current).set(edit[0],edit[1]));
      returnToEdit(message,`edit:${edit[0]}`);
    }else{
      returnToEdit(message,`new:${index-issueEdits.length}`);
    }
  }

  function review(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(!chosen.length||hasOpenIssueEdits)return;
    const form=new FormData(event.currentTarget);
    const valueFor=(field:string)=>String(form.get(field) ?? "").trim();
    const required=[...(mode==="details"?["Brand","Model",...(chosen[0]?.requiresSerial?["Serial number"]:[])]:[]),"reason"];
    const missing=required.filter(field=>!valueFor(field));
    if(missing.length){
      returnToEdit(`Fill in the required fields: ${missing.map(field=>field==="reason"?"Reason":field).join(", ")}.`,missing[0]);
      return;
    }
    const descriptions=[...issueEdits.map(([,after])=>after),...newIssues];
    for(const [index,issue] of descriptions.entries()){
      const error=serviceIssueTextError(issue);
      if(error){
        focusIssue(index,`Service issue ${index+1}: ${error}`);
        return;
      }
    }
    for(const [before] of issueEdits)form.append("removeServiceIssue",before);
    for(const issue of descriptions)form.append("addServiceIssue",issue.trim());
    setFeedback(undefined);
    for(const entry of chosen) {
      form.append("token",entry.token);
      form.append("version",entry.version);
    }
    setPreview(form);
  }
  const changes=fields.filter(field=>preview?.has(field)&&(mode==="details"||String(preview.get(field)).trim()));
  const valueFor=(field:string)=>String(preview?.get(field) ?? "").trim();
  const hasChanges=Boolean(preview&&(chosen.some(entry=>changes.some(field=>entry.values[field]!==valueFor(field)))||
    preview.has("addServiceIssue")||preview.has("removeServiceIssue")));
  const cancel=cancelHref&&(pending?<button type="button" disabled>Cancel</button>:<Link href={cancelHref} scroll={false}>Cancel</Link>);
  return <section className="admin-card inventory-editor">
    <h2>{mode==="prices"?"Update prices":"Edit details"}</h2>
    <form ref={formRef} noValidate onChange={markUnsaved} onSubmit={review} hidden={!!preview&&!state.saved}>
      <input type="hidden" name="mode" value={mode} />
      {auditId&&<input type="hidden" name="auditId" value={auditId}/>}
      {entries.length>1&&<fieldset>
        <legend>Select laptops</legend>
        <label className="admin-check"><input type="checkbox" checked={selected.length===entries.length}
          onChange={(event)=>setSelected(event.target.checked?entries.map(({token})=>token):[])} /> Select all {entries.length} tokens</label>
        <div className="inventory-selection">{entries.map(({token,label})=><label key={token} className="admin-check">
          <input type="checkbox" checked={selected.includes(token)} onChange={(event)=>setSelected(event.target.checked?[...selected,token]:selected.filter((value)=>value!==token))} />
          {token} · {label}
        </label>)}</div>
      </fieldset>}
      {serviceIssues&&<fieldset className="inventory-service-issue-editor">
        <legend>Service issues</legend>
        <input type="hidden" name="serviceIssueVersion" value={serviceIssues.version}/>
        {serviceIssues.issues.length?<ul>{serviceIssues.issues.map(issue=>{
          const removed=removedIssues.includes(issue);
          const text=editedIssues.get(issue) ?? issue;
          const draft=issueDrafts.get(issue);
          const editing=!removed&&draft!==undefined;
          const closeEdit=()=>{
            setIssueDrafts(current=>{
              const next=new Map(current);
              next.delete(issue);
              return next;
            });
          };
          return <li key={issue}>
            {editing
              ?<textarea className="inventory-issue-text" data-inventory-field={`edit:${issue}`} aria-invalid={feedback?.field===`edit:${issue}`} aria-label={`Edit ${issue}`} rows={3} maxLength={150} value={draft}
                onChange={event=>{
                  const value=event.target.value.replace(/\r?\n/g," ");
                  setIssueDrafts(current=>new Map(current).set(issue,value));
                }}/>
              :<span>{removed?<s>{text}</s>:text}</span>}
            {removed&&<input type="hidden" name="removeServiceIssue" value={issue}/>}
            <div className="inventory-actions">
              {editing&&<button type="button" disabled={!draft.trim()} onClick={()=>{
                setEditedIssues(current=>new Map(current).set(issue,draft.trim()));
                closeEdit();
              }}>Save</button>}
              {!removed&&<button type="button" onClick={()=>{
                if(editing)closeEdit();
                else {
                  markUnsaved();
                  setIssueDrafts(current=>new Map(current).set(issue,text));
                }
              }}>{editing?"Cancel edit":editedIssues.has(issue)&&text!==issue?"Re-edit":"Edit"}</button>}
              <button type="button" aria-label={`${removed?"Keep":"Remove"} ${issue}`} onClick={()=>{
                markUnsaved();
                setRemovedIssues(current=>removed?current.filter(value=>value!==issue):[...current,issue]);
              }}>{removed?"Undo removal":"Remove"}</button>
            </div>
          </li>;
        })}</ul>:<p>No issues listed.</p>}
        {newIssues.map((issue,index)=><div className="inventory-actions" key={index}>
          <label className="admin-field">New issue {index+1}
            <input data-inventory-field={`new:${index}`} aria-invalid={feedback?.field===`new:${index}`} required maxLength={150} value={issue} onChange={event=>setNewIssues(current=>current.map((text,row)=>row===index?event.target.value:text))}/>
          </label>
          <button type="button" onClick={()=>setNewIssues(current=>current.filter((_,row)=>row!==index))}>Remove</button>
        </div>)}
        <div className="inventory-actions">
          <button type="button" disabled={newIssues.length>=30} onClick={()=>{
            markUnsaved();
            setNewIssues(current=>[...current,""]);
          }}>Add Issue</button>
        </div>
      </fieldset>}
      <div className="admin-stock-fields">
        {fields.map((field)=><label className="admin-field" key={field} data-inventory-field={mode==="prices"?field:undefined} tabIndex={mode==="prices"?-1:undefined}>{field}
          {mode==="prices"&&field!=="Sale Between"?<AmountInput name={field} min={0} whole/>
            :<input data-inventory-field={mode==="details"?field:undefined} aria-invalid={feedback?.field===field} name={field} defaultValue={mode==="details"?entries[0]?.values[field]:undefined} maxLength={field==="Remarks"?2000:field==="Serial number"?80:150}/>}
        </label>)}
        <label className="admin-field">Reason<input data-inventory-field="reason" aria-invalid={feedback?.field==="reason"} name="reason" maxLength={500} required /></label>
      </div>
      {!preview&&feedback&&<p ref={errorRef} role="alert" tabIndex={-1}>{feedback.message}</p>}
      {hasOpenIssueEdits&&<p role="status">Save or cancel the open issue edits before previewing.</p>}
      <div className="inventory-actions">
        <button className="admin-primary" disabled={!chosen.length||pending||hasOpenIssueEdits}>Preview changes</button>
        {cancel}
      </div>
    </form>
    {preview&&!state.saved&&<section className="inventory-change-preview">
      <h3>{chosen.length} {chosen.length===1?"token":"tokens"} selected</h3>
      <div className="admin-stock-table"><WorkspaceTable><thead><tr><th scope="col">Token</th><th scope="col">Field</th><th scope="col">Previous</th><th scope="col">New</th></tr></thead>
        <tbody>{chosen.flatMap((entry)=>changes.filter((field)=>entry.values[field]!==String(preview.get(field)).trim()).map((field)=>
          <tr key={`${entry.token}:${field}`}><td>{entry.token}</td><td>{field}</td><td>{entry.values[field]||"—"}</td><td>{String(preview.get(field)).trim()||"—"}</td></tr>))}
          {issueEdits.map(([before,after])=><tr key={`edit:${before}`}><td>{chosen[0].token}</td><td>Service issue</td><td>{before}</td><td>{after}</td></tr>)}
          {removedIssues.map(issue=><tr key={`remove:${issue}`}><td>{chosen[0].token}</td><td>Service issue</td><td>{String(issue)}</td><td>Removed</td></tr>)}
          {preview.getAll("addServiceIssue").slice(issueEdits.length).map((issue,index)=><tr key={`add:${index}`}><td>{chosen[0].token}</td><td>Service issue</td><td>—</td><td>{String(issue)}</td></tr>)}
        </tbody>
      </WorkspaceTable></div>
      <div className="inventory-actions"><button type="button" disabled={pending} onClick={()=>setPreview(undefined)}>Back to edit</button>
        <button type="button" className="admin-primary" disabled={pending||!hasChanges}
          onClick={()=>startTransition(()=>action(preview))}>{pending?"Saving…":"Confirm changes"}</button>{cancel}</div>
      {!hasChanges&&<p role="status">Make a change before confirming.</p>}
    </section>}
    {state.saved&&<p role="status">Inventory updated.</p>}
  </section>;
}

export function MoveToServiceForm({token,version,condition,canKeepForSale,cancelHref}:{
  token:string;version:string;condition:string;canKeepForSale:boolean;cancelHref:string;
}) {
  const [count,setCount]=useState(1);
  const [disposition,setDisposition]=useState<"service"|"sale">("service");
  const [state,action,pending]=useActionState(saveInventoryIssueDisposition,{});
  const markUnsaved=useUnsavedEntry();
  return <section id="move-to-service" className="admin-card inventory-editor inventory-print-hide">
    <h2>Move to Service</h2>
    <form action={action} onChange={markUnsaved}>
      <input type="hidden" name="token" value={token}/>
      <input type="hidden" name="version" value={version}/>
      <fieldset className="inventory-service-issue-editor" disabled={pending}>
        <legend>New issues</legend>
        {Array.from({length:count},(_,index)=><label key={index} className="admin-field">
          Issue {index+1}
          <textarea name="issue" required rows={2} maxLength={150}/>
        </label>)}
        <div className="inventory-actions">
          <button type="button" disabled={count>=30} onClick={()=>{markUnsaved();setCount(count+1);}}>Add Issue</button>
          {count>1&&<button type="button" onClick={()=>setCount(count-1)}>Remove last issue</button>}
        </div>
      </fieldset>
      <fieldset className="inventory-service-issue-editor" disabled={pending}>
        <legend>After saving the issues</legend>
        <label className="admin-check"><input type="radio" name="disposition" value="service" checked={disposition==="service"}
          onChange={()=>setDisposition("service")}/> Move to Service</label>
        {canKeepForSale&&<label className="admin-check"><input type="radio" name="disposition" value="sale" checked={disposition==="sale"}
          onChange={()=>setDisposition("sale")}/> Keep available for sale as-is</label>}
        <p>Condition after saving: <strong>{disposition==="service"?"Service":condition}</strong></p>
      </fieldset>
      <div className="inventory-actions">
        <button className="admin-primary" disabled={pending}>{pending?"Saving…":disposition==="service"?"Confirm Move to Service":"Save Issues and Keep Available"}</button>
        <Link href={cancelHref}>Cancel</Link>
      </div>
      {state.error&&<p role="alert">{state.error}</p>}
    </form>
  </section>;
}

export function PrintInventory() {
  return <button type="button" onClick={()=>window.print()}>Print</button>;
}

const tokenColumnBreakpoints: Record<string, "wide" | "medium" | undefined> = {
  Series: "wide", Processor: "wide", RAM: "wide", SSD: "wide", "Offer Price": "wide", "Final Price": "wide",
  Brand: "medium", Condition: "medium", Location: "medium",
};

export function TokenGrid({rows,fields,bulkHref,initialSort,hasActions,soldView,pageSize,wide}: {
  rows:{token:string;href:string;cells:string[];sortCells?:string[];stock?:"sold"|"service";actions?:ReactNode}[];fields:string[];bulkHref?:string;hasActions?:boolean;soldView?:boolean;pageSize?:number;wide?:boolean;
  initialSort?:{index:number;descending:boolean};
}) {
  const [chosen,setChosen]=useState<string[]>([]);
  const allSelected=rows.length>0&&rows.every(({token})=>chosen.includes(token));
  const [sort,setSort]=useState(initialSort ?? {index:-1,descending:false});
  const [page,setPage]=useState(1);
  const columnValues=wide?rows.map(row=>Object.fromEntries([
    ["-1",row.token],...row.cells.map((value,index)=>[String(index),value||"—"]),
  ])):[];
  const columnFilters=useColumnFilters(columnValues,`${sort.index}-${sort.descending?"desc":"asc"}`,(field,direction)=>{
    setSort({index:Number(field),descending:direction==="desc"});
  },{enabled:Boolean(wide),onApply:()=>setPage(1)});
  const sorted=(wide?rows.filter((_,index)=>columnFilters.matches(columnValues[index])):[...rows]).sort((a,b)=>{
    const order=(sort.index<0?a.token:(a.sortCells??a.cells)[sort.index]).localeCompare(sort.index<0?b.token:(b.sortCells??b.cells)[sort.index],"en",{numeric:true,sensitivity:"base"});
    return sort.descending?-order:order;
  });
  const pages=pageSize?Math.max(1,Math.ceil(sorted.length/pageSize)):1;
  const currentPage=Math.min(page,pages);
  const visible=pageSize?sorted.slice((currentPage-1)*pageSize,currentPage*pageSize):sorted;
  const toggleSort=(index:number)=>{
    setSort({index,descending:sort.index===index&&!sort.descending});
    setPage(1);
  };
  return <div className="inventory-token-grid">
    {wide&&columnFilters.active&&<div className="inventory-actions inventory-print-hide">
      <span role="status">{sorted.length} of {rows.length} tokens</span>
      <button type="button" onClick={()=>{columnFilters.clear();setPage(1);}}>Clear column filters</button>
    </div>}
    {bulkHref&&chosen.length>0&&<div className="inventory-actions inventory-print-hide">
      <Link href={`${bulkHref}&selected=${encodeURIComponent(chosen.join(","))}`}>Update prices for {chosen.length} selected</Link>
    </div>}
    <div className="admin-stock-table inventory-token-table" data-sold-view={soldView||undefined} data-wide-token-view={wide||undefined} role="region" aria-label="Inventory token columns" tabIndex={0}><WorkspaceTable compact><thead><tr>
      {bulkHref&&<th className="inventory-print-hide inventory-token-check"><input aria-label="Select all visible tokens" type="checkbox" checked={allSelected} onChange={(event)=>setChosen(event.target.checked?rows.map(({token})=>token):[])} /></th>}
      <th scope="col" className="inventory-token-id" aria-sort={sort.index===-1?sort.descending?"descending":"ascending":undefined}>{wide?columnFilters.button({field:"-1",label:"Token"}):<button type="button" onClick={()=>toggleSort(-1)}>Token</button>}</th>
      {fields.map((field,index)=><th key={field} scope="col" title={field} data-token-column={tokenColumnBreakpoints[field]} aria-sort={sort.index===index?sort.descending?"descending":"ascending":undefined}>{wide?columnFilters.button({field:String(index),label:field}):<button type="button" onClick={()=>toggleSort(index)}>{field}</button>}</th>)}
      {hasActions&&<th scope="col" className="inventory-print-hide">Actions</th>}
    </tr></thead><tbody>{visible.map(({token,href,cells,actions,stock})=><tr key={token} data-stock-status={stock}>
      {bulkHref&&<td className="inventory-print-hide inventory-token-check"><input type="checkbox" aria-label={`Select token ${token}`} checked={chosen.includes(token)}
        onChange={(event)=>setChosen(event.target.checked?[...chosen,token]:chosen.filter((value)=>value!==token))}/></td>}
      <td className="inventory-token-id"><Link href={href} title={token}>{token}</Link></td>
      {cells.map((value,index)=><td key={fields[index]} title={value}
        data-token-column={tokenColumnBreakpoints[fields[index]]}>{value||"—"}</td>)}
      {hasActions&&<td className="inventory-print-hide"><div className="inventory-actions">{actions}</div></td>}
    </tr>)}
      {wide&&!visible.length&&<tr><td colSpan={fields.length+1}>No tokens match these filters.</td></tr>}
        </tbody></WorkspaceTable></div>
    {wide&&columnFilters.menu}
    {pages>1&&<nav className="inventory-actions inventory-print-hide" aria-label="Token inventory pages">
      <button type="button" disabled={currentPage===1} onClick={()=>setPage(currentPage-1)}>Previous</button>
      <span>Page {currentPage} of {pages}</span>
      <button type="button" disabled={currentPage===pages} onClick={()=>setPage(currentPage+1)}>Next</button>
    </nav>}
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
  const markUnsaved=useUnsavedEntry(state.saved?state:undefined);
  const [location,setLocation]=useState(sites[0]?.value??"");
  const router=useRouter();
  useEffect(()=>{if(state.saved)router.replace(`/admin/inventory?token=${encodeURIComponent(token)}`);},[router,state.saved,token]);
  return <section className="admin-card inventory-editor inventory-print-hide">
    <h2>Return or replace laptop</h2>
    <ConfirmForm action={action} onChange={markUnsaved} confirmation="post this return to inventory">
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
