"use client";

import { useUnsavedEntry } from "@/app/admin/unsaved-entry";

import Link from "next/link";
import { startTransition,useActionState,useState } from "react";
import { displayDate } from "@/lib/date-format";
import { StoreIcon } from "@/app/store-icon";
import { DateInput } from "@/app/components/date-input";
import { ConfirmForm,confirmAdminAction } from "../confirm-form";
import { reverseComponentMovement,saveComponentMovement } from "./actions";

type Product={id:string;category:string;name:string;specifications:Record<string,string>};
type Laptop={token:string;location:string;model:string;RAM:string;SSD:string};
type Job={id:string;token:string};
type CustomerJob=Job & {location:string;model:string;RAM?:string;SSD?:string};
type Initial={action?:string;product?:string;date?:string;location?:string;quantity?:number;token?:string;donor?:string;removed?:string;
  job?:string;ownership?:"company"|"customer";currentInstalled?:string;destination?:string;bucket?:string;reason?:string;remarks?:string;verified?:boolean};

const movementTiles=[
  ["add","Add","condition"],["remove","Remove","condition"],["replace","Replace","history"],["swap","Swap","transfer"],
] as const;

export function ComponentMovementForm({canConfirm,request,today,actor,products,laptops,jobs,customerJobs,locations,actions,initial,defaultLocation}: {
  canConfirm:boolean;request:string;today:string;actor:string;products:Product[];laptops:Laptop[];jobs:Job[];customerJobs:CustomerJob[];
  locations:string[];actions:[string,string][];initial?:Initial;defaultLocation:string;
}) {
  const [movementRequest]=useState(request);
  const [result,submit,pending]=useActionState(saveComponentMovement,{});
  const markUnsaved=useUnsavedEntry(result.saved?result:undefined);
  const [movement,setMovement]=useState(initial?.action ?? "add");
  const [ownership,setOwnership]=useState(initial?.ownership ?? "company");
  const [customerJob,setCustomerJob]=useState(initial?.ownership==="customer"?initial.job ?? "":"");
  const [location,setLocation]=useState(initial?.location || defaultLocation);
  const [category,setCategory]=useState(products.find((p)=>p.id===initial?.product)?.category ?? "");
  const [token,setToken]=useState(initial?.token ?? "");
  const [donor,setDonor]=useState(initial?.donor ?? "");
  const [dirty,setDirty]=useState(true);
  const [search,setSearch]=useState("");
  const [part,setPart]=useState(initial?.product ?? "");
  const linked=["add","remove","replace","swap"].includes(movement);
  const removal=["remove","replace"].includes(movement);
  const exit=["repair","supplier","dispose"].includes(movement);
  const local=laptops.filter((laptop)=>laptop.location===location);
  const selected=local.find((laptop)=>laptop.token.toLowerCase()===token.trim().toLowerCase());
  const categories=[...new Set(products.filter((item)=>!linked||["RAM","SSD"].includes(item.category)).map((item)=>item.category))];
  const donorUnit=local.find((laptop)=>laptop.token===donor);
  const customer = linked && movement!=="swap" && ownership==="customer";
  const linkedJob=customerJobs.find((job)=>job.id===customerJob && job.location===location);
  const partCategory=products.find((item)=>item.id===part)?.category;
  const needsCurrent=linkedJob && (partCategory==="RAM"||partCategory==="SSD") && linkedJob[partCategory]===undefined;
  const compatibleProducts=products.filter((item)=>(!linked||["RAM","SSD"].includes(item.category)) && (!category||item.category===category));
  const matching=compatibleProducts.filter((item)=>item.id===part || [item.id,item.name,...Object.values(item.specifications)].join(" ").toLowerCase().includes(search.trim().toLowerCase()));
  const productLabel=(item:Product)=>[item.id,item.name,...Object.values(item.specifications)].filter(Boolean).join(" · ");
  const preview=dirty?undefined:result.preview;
  const changeMovement=(value:string)=>{
    if(value!==movement)markUnsaved();
    setMovement(value);
    setCategory("");
    setPart("");
    setDirty(true);
  };
  const configuration=customer?[linkedJob]:[selected,donorUnit];
  return <form className="component-form" onChange={()=>{setDirty(true);markUnsaved();}} onSubmit={(event)=>{
    event.preventDefault();
    const button=(event.nativeEvent as SubmitEvent).submitter;
    const data=new FormData(event.currentTarget,button);
    if (data.has("token")&&selected) data.set("token",selected.token);
    if (data.get("intent")==="confirm" && !confirmAdminAction("record this component movement")) return;
    if (data.get("intent")==="preview")setDirty(false);
    startTransition(()=>submit(data));
  }}>
    <input type="hidden" name="request" value={movementRequest}/>
    <input type="hidden" name="version" value={preview?.version??""}/>
    <section className="admin-card component-form-section" aria-labelledby="component-movement-type">
      <h2 id="component-movement-type">01 — Movement Type</h2>
      <input type="hidden" name="movement" value={movement}/>
      <div className="component-movement-tiles" role="group" aria-label="Movement type">
        {movementTiles.map(([id,label,icon])=><button key={id} type="button" aria-pressed={movement===id} onClick={()=>changeMovement(id)}>
          <StoreIcon name={icon}/>{label}
        </button>)}
        <Link href="/admin/transfers/new?purpose=Stock+Move"><StoreIcon name="transfer"/>Transfer</Link>
        <Link href="/admin/stock/in?category=Spare+Parts"><StoreIcon name="box"/>Stock IN</Link>
      </div>
      <div className="component-form-pair">
        <DateInput className="admin-field" label="Date" name="date" defaultValue={initial?.date||today} required onDateChange={()=>setDirty(true)}/>
        <label className="admin-field">Location<select name="location" value={location} onChange={(e)=>{setLocation(e.target.value);setToken("");setDonor("");setCustomerJob("");}}>
          {locations.map((site)=><option key={site}>{site}</option>)}
        </select></label>
      </div>
      <fieldset className="component-category"><legend>Component Category</legend>
        <div>{categories.map((name)=><button type="button" aria-pressed={category===name} key={name} onClick={()=>{
          setCategory(category===name?"":name);setPart("");setDirty(true);
        }}>{name}</button>)}</div>
      </fieldset>
      <details className="component-more-movements" open={!movementTiles.some(([id])=>id===movement)||undefined}>
        <summary>More movements</summary>
        <label className="admin-field">Movement<select value={movement} onChange={(e)=>changeMovement(e.target.value)}>
          {actions.map(([id,label])=><option key={id} value={id}>{label}</option>)}
        </select></label>
      </details>
    </section>
    <section className="admin-card component-form-section" aria-labelledby="component-movement-details">
      <h2 id="component-movement-details">02 — Component Details</h2>
      {linked && movement!=="swap" && <label className="admin-field">Related Transaction<select name="ownership" value={ownership} onChange={(event)=>{
        setOwnership(event.target.value==="customer"?"customer":"company");
      }}>
        <option value="company">Company stock / Internal Service</option><option value="customer">Customer service job</option>
      </select></label>}
      {customer && <>
        <label className="admin-field">Customer service job<select name="job" required value={customerJob} onChange={(event)=>setCustomerJob(event.target.value)}>
          <option value="">Select service job</option>{customerJobs.filter((job)=>job.location===location).map((job)=><option key={job.id} value={job.id}>{job.id} · {job.model}</option>)}
        </select></label>
        {needsCurrent && <label className="admin-field">Verified current capacity<input name="currentInstalled" placeholder="For example, 8 GB or None" maxLength={80} defaultValue={initial?.currentInstalled} required/></label>}
      </>}
      {linked && !customer && <>
        <label className="admin-field">{movement==="swap"?"Receiving laptop token":"Laptop Token Number"}
          <input name="token" list="component-laptop-tokens" autoComplete="off" required value={token}
            placeholder="Search existing token or model" onChange={(e)=>setToken(e.target.value)}/>
        </label>
        <datalist id="component-laptop-tokens">{local.map((laptop)=><option key={laptop.token} value={laptop.token} label={laptop.model}/>)}</datalist>
        <label className="admin-field">Internal service job<select name="job" key={token} defaultValue={initial?.job}>
          <option value="">No linked job</option>{jobs.filter((job)=>job.token.toLowerCase()===token.toLowerCase()).map((job)=><option key={job.id}>{job.id}</option>)}
        </select></label>
        {movement==="swap" && <label className="admin-field">Donor token<select name="donor" required value={donor} onChange={(e)=>setDonor(e.target.value)}>
          <option value="">Select donor</option>{local.filter((laptop)=>laptop.token!==selected?.token).map((laptop)=><option key={laptop.token} value={laptop.token}>{laptop.token} · {laptop.model}</option>)}
        </select></label>}
      </>}
      {configuration.filter((item)=>item!==undefined).map((item)=><div className="component-configuration" key={item.token||("id" in item?item.id:item.model)}>
        <small>Existing configuration</small><strong>{item.model}</strong><p>RAM {item.RAM||"—"} · SSD {item.SSD||"—"}</p>
      </div>)}
      <label className="admin-field">Search components<input value={search} onChange={(e)=>setSearch(e.target.value)} placeholder="Product ID, capacity or type"/></label>
      {movement==="replace" && <label className="admin-field">Component Being Removed<select name="removed" required defaultValue={initial?.removed}>
        <option value="">Select installed SKU</option>{products.filter((item)=>(partCategory||category)?item.category===(partCategory||category):["RAM","SSD"].includes(item.category)).map((item)=><option key={item.id} value={item.id}>{productLabel(item)}</option>)}
      </select></label>}
      <label className="admin-field">{movement==="replace"?"New Component to Install":"Component"}<select name="product" value={part} onChange={(e)=>setPart(e.target.value)} required>
        <option value="">Select component</option>{matching.map((item)=><option key={item.id} value={item.id}>{productLabel(item)}</option>)}
      </select></label>
      {removal && <label className="admin-field">Removed component destination<select name="destination" key={String(customer)} defaultValue={initial?.destination||(customer?"customer":"faulty")}>
        {customer&&<option value="customer">Returned to customer</option>}
        <option value="faulty">Faulty stock</option><option value="usable">Usable stock after testing</option>
        <option value="external">External repair</option><option value="disposal">Authorized disposal</option>
      </select></label>}
      {exit && <label className="admin-field">Stock condition<select name="bucket" defaultValue={initial?.bucket||"faulty"}>
        <option value="faulty">Faulty</option><option value="usable">Usable</option>
      </select></label>}
      <label className="admin-field">Quantity<input name="quantity" type="number" min="1" max="10000" defaultValue={initial?.quantity||1} required/></label>
      <label className="admin-field">Reason<input name="reason" maxLength={500} defaultValue={initial?.reason} required/></label>
      <label className="admin-field">{movement==="restore"?"Test result and approval":"Remarks"}<textarea name="remarks" placeholder="Mention the reason for component movement…" maxLength={1500} defaultValue={initial?.remarks} required={movement==="restore"}/></label>
    {(linked||movement==="restore") && <label className="admin-check"><input name="verified" type="checkbox" value="yes" defaultChecked={initial?.verified} required/>
      {linked?(customer?"I verified the installed parts, available slots, compatibility and customer authorization.":"I verified the installed parts, available slots and compatibility."):"I confirm the faulty component passed testing and was approved for usable stock."}
    </label>}
    </section>
    <section className="admin-card component-form-section" aria-labelledby="component-movement-preview">
      <h2 id="component-movement-preview">03 — Movement Preview</h2>
      {result.error && <p role="alert">{result.error}</p>}
      {result.saved && <p role="status">{result.saved==="draft"?"Draft saved.":"Movement posted."} {result.saved==="posted"&&<Link href={`/admin/components?view=history&entry=${result.id}`}>View transaction history</Link>}</p>}
      {preview && <>
        {preview.units.map((unit)=><div className="component-preview-change" key={unit.token}>
          <div><small>{unit.field} before</small><strong>{unit.before||"None"}</strong></div><span aria-hidden="true">→</span>
          <div><small>{unit.field} after</small><strong>{unit.after||"None"}</strong></div>
        </div>)}
        {preview.entries.length ? <ul className="component-preview-impact">{preview.entries.map((entry)=><li key={entry.product+entry.bucket}>
          <span>{products.find((product)=>product.id===entry.product)?.name||entry.product} · {entry.bucket} stock</span>
          <strong className={entry.delta>0?"credit":"debit"}>{entry.delta>0?"+":""}{entry.delta}</strong>
        </li>)}</ul> : <p>No loose stock impact.</p>}
        <dl className="component-preview-meta">
          <div><dt>Location</dt><dd>{location}</dd></div>
          <div><dt>Date</dt><dd>{displayDate(preview.date)}</dd></div>
          <div><dt>Quantity</dt><dd>{preview.quantity}</dd></div>
          <div><dt>Handled by</dt><dd>{actor}</dd></div>
          <div><dt>Reason</dt><dd>{preview.reason}</dd></div>
        </dl>
      </>}
      {result.saved!=="posted" && <div className="component-form-actions">
        <button type="submit" name="intent" value="preview" disabled={pending}>{preview?"Refresh Preview":"Preview Movement"}</button>
        <button type="submit" name="intent" value="draft" formNoValidate disabled={pending}>Save as Draft</button>
        {canConfirm&&<button type="submit" name="intent" value="confirm" className="admin-primary" disabled={!preview||pending}>Confirm Movement</button>}
      </div>}
    </section>
  </form>;
}

export function ComponentCorrection({id}: {id:string}) {
  const [result,action,pending]=useActionState(reverseComponentMovement,{});
  return <details><summary>Reverse or move to draft</summary>
    <ConfirmForm action={action} className="component-form" confirmation="reverse this component movement and restore its recorded quantities and configuration">
      <input type="hidden" name="id" value={id}/>
      <label className="admin-field">Correction reason<input name="reason" required maxLength={500}/></label>
      {result.error&&<p role="alert">{result.error}</p>}
      {result.saved&&<p role="status">Movement corrected.</p>}
      <div className="admin-pagination">
        <button disabled={pending} name="mode" value="reverse">Reverse movement</button>
        <button disabled={pending} name="mode" value="draft">Move to editable draft</button>
      </div>
    </ConfirmForm>
  </details>;
}
