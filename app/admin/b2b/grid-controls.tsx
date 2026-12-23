"use client";

import {useId,useRef,useState,useTransition,type ReactNode} from "react";
import Link from "next/link";
import {useRouter} from "next/navigation";
import {StoreIcon} from "@/app/store-icon";
import {categories,gridHeadings,gridStatuses,type Audience,type GridInput,type GridRow} from "@/lib/b2b/options";
import {deleteArea,deleteRow,saveRows} from "./actions";

type FormAction=(state:{error?:string;saved?:boolean},form:FormData)=>Promise<{error?:string;saved?:boolean}>;
export function InlineForm({label,action,children,submit="Save"}:{label:string;action:FormAction;children:ReactNode;submit?:string}){
  const [open,setOpen]=useState(false);
  const [error,setError]=useState("");
  const [pending,transition]=useTransition();
  const router=useRouter();
  return open?<form className="b2b-inline" onSubmit={event=>{
    event.preventDefault();
    const form=new FormData(event.currentTarget);
    transition(async()=>{
      const result=await action({},form);
      if(result.error)setError(result.error);
      else{setOpen(false);setError("");router.refresh();}
    });
  }}>
    {children}<button type="submit" className="admin-primary" disabled={pending}>{submit}</button>
    <button type="button" disabled={pending} onClick={()=>{setOpen(false);setError("");}}>Cancel</button>
    {error&&<span role="alert" className="b2b-grid-error">{error}</span>}
  </form>:<button type="button" onClick={()=>setOpen(true)}>{label}</button>;
}

export function DeleteAreaButton({id,name,hasContacts,districtHref}:{
  id:string;name:string;hasContacts:boolean;districtHref:string;
}){
  const dialog=useRef<HTMLDialogElement>(null);
  const heading=useId();
  const router=useRouter();
  const [error,setError]=useState("");
  const [pending,transition]=useTransition();
  return <>
    <button type="button" className="b2b-area-delete" onClick={()=>{setError("");dialog.current?.showModal();}}>Delete Area</button>
    <dialog ref={dialog} className="b2b-delete-dialog" aria-labelledby={heading}>
      <h2 id={heading}>Delete {name}</h2>
      {hasContacts?<p>Delete the contacts in this area first. Then you can delete the area.</p>:
        <p>Remove this area and any areas within it from the district?</p>}
      {error&&<p role="alert" className="b2b-grid-error">{error}</p>}
      <div className="b2b-inline">
        <button type="button" disabled={pending} onClick={()=>dialog.current?.close()}>{hasContacts?"Close":"Cancel"}</button>
        {!hasContacts&&<button type="button" className="b2b-area-delete" disabled={pending} onClick={()=>transition(async()=>{
          const result=await deleteArea(id);
          if(result.error)setError(result.error);
          else{
            dialog.current?.close();
            router.replace(districtHref);
          }
        })}>{pending?"Deleting…":"Delete Area"}</button>}
      </div>
    </dialog>
  </>;
}

const selectedAudiences={dealers:"Interested B2B Dealers",companies:"Interested B2B Companies",ready:"Ready-to-Purchase Customers"};
export type Eligible={id:number;label:string;number:string;audience:Audience};
export function ContactSelection({options}:{options:Eligible[]}){
  const [open,setOpen]=useState(false),[audience,setAudience]=useState<Audience>("dealers");
  const [selected,setSelected]=useState<number[]>([]),[notice,setNotice]=useState("");
  const people=options.filter(row=>row.audience===audience);
  const numbers=[...new Set(people.filter(row=>selected.includes(row.id)).map(row=>row.number))];
  function exportNumbers(){
    const file=new Blob(["Mobile Number\r\n"+numbers.join("\r\n")],{type:"text/csv;charset=utf-8"});
    const href=URL.createObjectURL(file);
    const download=document.createElement("a");
    download.href=href;
    download.download="b2b-whatsapp-numbers.csv";
    download.click();
    setTimeout(()=>URL.revokeObjectURL(href),1000);
  }
  return <div className="b2b-selection">
    <button type="button" aria-expanded={open} onClick={()=>setOpen(value=>!value)}>Select Contacts</button>
    {open&&<section className="admin-card b2b-selection-panel" aria-label="Select eligible contacts">
      <div className="b2b-inline">
        <label className="admin-field">Audience<select value={audience} onChange={event=>{setAudience(event.target.value as Audience);setSelected([]);setNotice("");}}>
          {Object.entries(selectedAudiences).map(([value,label])=><option key={value} value={value}>{label}</option>)}
        </select></label>
        {people.length>0&&<button type="button" onClick={()=>setSelected(people.every(row=>selected.includes(row.id))?[]:people.map(row=>row.id))}>
          {people.every(row=>selected.includes(row.id))?"Clear selection":"Select all"}
        </button>}
      </div>
      {people.length?<ul>{people.map(row=><li key={row.id}><label><input type="checkbox" checked={selected.includes(row.id)}
        onChange={event=>setSelected(previous=>event.target.checked?[...previous,row.id]:previous.filter(id=>id!==row.id))}/> {row.label} · {row.number}</label></li>)}</ul>:<p>No eligible contacts in this group.</p>}
      <div className="b2b-inline">
        <button type="button" disabled={!numbers.length} onClick={async()=>{try{await navigator.clipboard.writeText(numbers.join("\n"));setNotice(numbers.length+" numbers copied");}catch{setNotice("Clipboard unavailable. Use Export Numbers.");}}}>Copy Numbers</button>
        <button type="button" disabled={!numbers.length} onClick={exportNumbers}>Export Numbers</button>
        {notice&&<span role="status">{notice}</span>}
      </div>
    </section>}
  </div>;
}

function spreadsheetDate(value:string){
  const cleaned=value.trim();
  const parts=/^(\d{1,2})[/-](\d{1,2})[/-](\d{2}|\d{4})$/.exec(cleaned);
  if(!parts)return cleaned;
  return (parts[3].length===2?"20"+parts[3]:parts[3])+"-"+parts[2].padStart(2,"0")+"-"+parts[1].padStart(2,"0");
}
function pastedRows(text:string,initial:GridInput){
  return text.replace(/\r\n?/g,"\n").split("\n").filter(line=>line.trim()).map(line=>line.split("\t").map(value=>value.trim()))
    .filter(cells=>cells[0].toLowerCase()!=="date").map(cells=>{
      const [date,category,person,number,business,status,due]=cells;
      const categoryValue=categories.find(value=>value.toLowerCase()===category?.toLowerCase())??category??initial.category;
      const statusValue=gridStatuses.find(value=>value.toLowerCase()===status?.toLowerCase())??status??initial.status;
      return {...initial,date:spreadsheetDate(date)||initial.date,category:categoryValue||initial.category,person:person??"",number:number??"",
        business:business??"",status:statusValue||initial.status,due:spreadsheetDate(due??""),consent:false};
    });
}
const showDate=(value:string)=>value?value.split("-").reverse().join("/"):"";
const fieldNames=["date","category","person","number","business","status","due"] as const;
const blank=(today:string):GridInput=>({date:today,category:categories[0],person:"",number:"",business:"",status:"Not Contacted",due:"",consent:false});
const tone=(due:string,today:string)=>!due?undefined:due<today?"overdue":due===today?"today":"upcoming";

export function AreaTable({areaId,covered,rows,today,editable,tools,contactBase,detail=false}:{areaId:string;covered?:boolean;rows:GridRow[];today:string;editable:boolean;tools?:ReactNode;contactBase:string;detail?:boolean}){
  const router=useRouter();
  const [editor,setEditor]=useState<{id?:number;rows:GridInput[]}|null>(null);
  const [confirm,setConfirm]=useState<number|null>(null),[error,setError]=useState("");
  const [pending,transition]=useTransition();
  function add(){setError("");setEditor({rows:[blank(today)]});}
  function change(index:number,key:keyof GridInput,value:string|boolean){
    setEditor(previous=>previous?{...previous,rows:previous.rows.map((row,i)=>i===index?{...row,[key]:value}:row)}:previous);
  }
  function persist(){
    if(!editor)return;
    transition(async()=>{
      const result=await saveRows(areaId,editor.rows,editor.id);
      if(result.error)setError(result.error);
      else{setEditor(null);setError("");router.refresh();}
    });
  }
  function remove(id:number){
    transition(async()=>{
      const result=await deleteRow(areaId,id);
      if(result.error)setError(result.error);
      else{setConfirm(null);setError("");if(detail)router.replace(contactBase);else router.refresh();}
    });
  }
  function rowInputs(row:GridInput,index:number,key:string){
    return <tr key={key} className="b2b-edit-row" onPaste={event=>{
      if(editor?.id)return;
      const value=event.clipboardData.getData("text/plain");
      if(!/[\t\n]/.test(value))return;
      event.preventDefault();
      const parsed=pastedRows(value,blank(today));
      if(parsed.length>500){setError("Paste up to 500 rows at a time.");return;}
      if(parsed.length)setEditor({rows:parsed});
    }}>
      {fieldNames.map((name,i)=><td key={name}>{name==="category"||name==="status"?
        <select aria-label={gridHeadings[i]} value={row[name]} onChange={event=>change(index,name,event.target.value)}>
          {!(name==="category"?categories:gridStatuses).some(value=>value===row[name])&&<option>{row[name]}</option>}
          {(name==="category"?categories:gridStatuses).map(value=><option key={value}>{value}</option>)}
        </select>:<input aria-label={gridHeadings[i]} type={name==="date"||name==="due"?"date":name==="number"?"tel":"text"}
          value={row[name]} onChange={event=>change(index,name,event.target.value)}/>}</td>)}
      <td><label className="b2b-opt-in"><input type="checkbox" checked={row.consent} disabled={row.status==="Do Not Contact"} onChange={event=>change(index,"consent",event.target.checked)}/> Promo consent</label></td>
    </tr>;
  }
  return <section className="b2b-grid-area">
    {!detail&&<div className="b2b-area-tools">
      {covered&&<span className="b2b-coverage" data-covered="true">Covered</span>}
      {tools}
      {editable&&<button type="button" onClick={add} disabled={!!editor}>+ Add Contact</button>}
    </div>}
      <div className="b2b-grid-scroll"><table className="b2b-contact-grid">
        <thead><tr>{gridHeadings.map(title=><th scope="col" key={title}>{title}</th>)}<th scope="col" aria-label="Actions"/></tr></thead>
        <tbody>
          {rows.map(row=>editor?.id===row.id?rowInputs(editor.rows[0],0,String(row.id)):<tr key={row.id} className="b2b-contact-row" data-interest={row.status}>
            <td>{showDate(row.date)}</td><td>{row.category}</td>
            <td>{detail?row.person:row.person&&<Link href={contactBase+"&contact="+row.id}>{row.person}</Link>}</td><td>{row.number}</td>
            <td>{detail?row.business:row.business&&<Link href={contactBase+"&contact="+row.id}>{row.business}</Link>}</td><td>{row.status}</td>
            <td>{row.due&&<span className="b2b-followup" data-tone={tone(row.due,today)}>{showDate(row.due)}</span>}</td>
            <td><div className="b2b-grid-actions" data-detail={detail||undefined}>
              {!detail&&<Link href={contactBase+"&contact="+row.id} className="b2b-view-contact" aria-label={`View contact ${row.person||row.business||row.number}`}>View</Link>}
              {detail&&row.number&&!row.invalidNumber&&<a href={"tel:"+row.number} title="Call" aria-label="Call"><StoreIcon name="phone"/></a>}
              {detail&&row.number&&!row.invalidNumber&&row.status!=="Do Not Contact"&&<a href={"https://wa.me/91"+row.number.replace(/\D/g,"").slice(-10)} title="WhatsApp" aria-label="WhatsApp" target="_blank" rel="noreferrer"><StoreIcon name="chat"/></a>}
              {detail&&editable&&<>
                <button type="button" title="Edit contact" aria-label="Edit contact" disabled={!!editor} onClick={()=>{setError("");setEditor({id:row.id,rows:[row]});}}>Edit</button>
                <button type="button" aria-label={row.linkedSale?"Archive contact":"Delete contact"} disabled={!!editor} onClick={()=>setConfirm(row.id)}>{row.linkedSale?"Archive":"Delete"}</button>
              </>}
            </div>
            {confirm===row.id&&<div className="b2b-delete-confirm" role="group" aria-label="Confirm removal">
              <span>{row.linkedSale?"Archive this contact? Its linked sales will be kept.":"Delete this contact?"}</span>
              <button type="button" disabled={pending} onClick={()=>remove(row.id)}>{row.linkedSale?"Archive":"Delete"}</button>
              <button type="button" onClick={()=>setConfirm(null)}>Cancel</button>
            </div>}</td>
          </tr>)}
          {editor&&!editor.id&&editor.rows.map((row,index)=>rowInputs(row,index,"draft-"+index))}
          {!rows.length&&!editor&&<tr><td colSpan={8}>No contacts in this area.</td></tr>}
        </tbody>
      </table></div>
      {(editor||error)&&<div className="b2b-grid-footer b2b-inline">
        {editor?<><button type="button" className="admin-primary" disabled={pending} onClick={persist}>Save{editor.rows.length>1?" "+editor.rows.length+" rows":""}</button>
          <button type="button" disabled={pending} onClick={()=>{setEditor(null);setError("");}}>Cancel</button>
          {!editor.id&&<span>Paste rows from Excel or Google Sheets into the table.</span>}</>:null}
        {error&&<span role="alert" className="b2b-grid-error">{error}</span>}
      </div>}
  </section>;
}
