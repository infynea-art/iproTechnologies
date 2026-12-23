"use client";

import { DeleteDraftButton } from "@/app/admin/delete-draft-button";
import { AmountInput } from "@/app/components/amount-input";

import { useUnsavedEntry } from "@/app/admin/unsaved-entry";

import { DateInput } from "@/app/components/date-input";
import { displayDate, displayDatesInText } from "@/lib/date-format";
import Link from "next/link";
import { componentCapacity, knownComponentCapacity, laptopPartCompatible } from "@/lib/component-capacity.mjs";
import { replacementReturnQuantity, replacementReturnStock, salePartSpecifications } from "@/lib/sale-component-changes.mjs";
import { ConfirmForm } from "../confirm-form";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useRef, useState, useTransition, type FormEvent } from "react";
import {
  serviceDescriptions, locationLabel, componentActions, intakeFields, custodyFields, externalFields,
  operationLabels, serviceQcFields, correctionFields, stageFields, issueOutcomes, laptopPartActions, laptopPartTypes, moneyLabel,
  type Component, type Field, type Job, type Operation, type ServiceEvent, type ServiceIssue, type ServiceType, type Values,
} from "@/lib/service-workflow";
import { changeServiceAction, deleteServiceAction, findServiceDevices, findServicePartSource, receiveServiceAction,saveServiceIntakeDraft,saveServiceWorkDraft } from "./actions";

export type ProductOption = { id:string; name:string; category:string; available:number; specifications?:Record<string,string> };
export type AccountOption = { id:number; name:string; method:string };
type Found = Awaited<ReturnType<typeof findServiceDevices>>[number];

export function ServiceInput({ field, value, suggestions }: { field:Field; value?:string; suggestions?:string[] }) {
  const { name,label,kind,required,options } = field;
  if (kind === "date") return <DateInput className="admin-field" label={label} name={name} defaultValue={value} required={required} />;
  return <label className={`admin-field ${kind === "long" ? "service-wide" : ""}`}>{label}
    {kind === "long" ? <textarea name={name} defaultValue={value} required={required} maxLength={3000} rows={2} />
      : kind === "choice" ? <select name={name} defaultValue={value ?? ""} required={required}>
        <option value="">Select</option>{options?.map((option) => <option key={option} value={option}>{name === "location" ? locationLabel(option) : name === "result" ? option === "Pass" ? "Yes · Passed" : "No · Return to service" : option}</option>)}
      </select>
      : kind==="money" ? <AmountInput name={name} defaultValue={value} required={required} min={0} max={99999999.99} />
      : <><input name={name} list={suggestions?.length?`service-options-${name}`:undefined} type="text" defaultValue={value}
        required={required} maxLength={200} />{suggestions?.length?<datalist id={`service-options-${name}`}>{suggestions.map((option)=><option key={option} value={option}/>)}</datalist>:null}</>}
  </label>;
}

function Inputs({ fields, defaults, suggestions }: { fields:readonly Field[]; defaults?:Values;suggestions?:Record<string,string[]> }) {
  return <div className="service-grid">{fields.map((field) => <ServiceInput key={field.name} field={field} value={defaults?.[field.name]} suggestions={suggestions?.[field.name]} />)}</div>;
}

function Preview({ data, close, submit, pending }: { data: [string,string][]; close:()=>void; submit:()=>void; pending:boolean }) {
  return <section className="service-preview" aria-label="Confirmation preview">
    <h3>Review before confirming</h3>
    <dl>{data.map(([label,value],index) => <div key={index}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    <div className="service-actions"><button type="button" onClick={close}>Back to edit</button><button type="button" className="admin-primary" disabled={pending} onClick={submit}>{pending ? "Saving…" : "Confirm"}</button></div>
  </section>;
}

function summary(form: FormData, fields: readonly Field[]): [string,string][] {
  return fields.flatMap(({name,label,kind}) => {
    const value = form.get(name);
    return typeof value === "string" && value ? [[label,name === "location" ? locationLabel(value) : kind === "date" ? displayDate(value) : value]] : [];
  });
}

export type ServiceIntakeDraft={id:string;type:ServiceType;search:string;customerName:string;deviceKey?:string;
  deviceSearch?:string;deviceCustomer?:string;fields:Record<string,string>};

export function ReceiveForm({ id:initialId, today, user, location, locations, initialType, categories, initialDevice,draft }: { id:string; today:string; user:string; location:string; locations:string[]; initialType?:ServiceType; categories:readonly ServiceType[]; initialDevice?:Found;draft?:ServiceIntakeDraft }) {
  const router = useRouter();
  const [id]=useState(initialId);
  const [type,setType] = useState<ServiceType | undefined>(draft?.type??initialType);
  const [search,setSearch] = useState(draft?.search??initialDevice?.token??"");
  const [customerName,setCustomerName] = useState(draft?.customerName??"");
  const [results,setResults] = useState<Found[]>([]);
  const [searched,setSearched] = useState(false);
  const [device,setDevice] = useState<Found | undefined>(initialDevice);
  const [searching,startSearch] = useTransition();
  const [,startSubmit] = useTransition();
  const [preview,setPreview] = useState<FormData>();
  const [state,action,pending] = useActionState(receiveServiceAction,{});
  const intakeForm=useRef<HTMLFormElement>(null);
  const [draftFeedback,setDraftFeedback]=useState<{draftSaved?:boolean;error?:string}>();
  const [draftPending,startDraft]=useTransition();
  const markUnsaved=useUnsavedEntry(state.saved?state:draftFeedback?.draftSaved?draftFeedback:undefined);
  const draftFields=draft?.type===type?draft?.fields:undefined;
  function saveDraft() {
    if(!type)return;
    const data=preview??(intakeForm.current?new FormData(intakeForm.current):new FormData());
    const fields=Object.fromEntries([...data].filter((entry):entry is [string,string]=>typeof entry[1]==="string"));
    startDraft(async()=>setDraftFeedback(await saveServiceIntakeDraft(initialType??"",{
      id,type,search,customerName,deviceKey:device?.key,deviceSearch:device?.token||device?.model,deviceCustomer:device?.customer,fields,
    })));
  }
  const internal = type === "Internal Service";
  useEffect(() => {
    if (state.saved) router.replace(`/admin/service?job=${state.saved}${internal ? "&mode=complete" : ""}`);
  },[internal,router,state.saved]);

  const fields = [...intakeFields.map((field)=>field.name==="location"?{...field,options:locations}:field),...(type === "External Customer Service" ? externalFields : []),...custodyFields];
  function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if(draftPending)return;
    if (internal) startSubmit(() => action(form));
    else setPreview(form);
  }
  return <section className="admin-card service-card">
    {(internal || categories.length > 1) && <div className="service-types">{categories.map((kind) => <button key={kind} type="button" aria-pressed={type === kind} disabled={searching || pending} onClick={() => {
      if(kind!==type)markUnsaved();
      setType(kind);setSearch("");setCustomerName("");setResults([]);setDevice(undefined);setSearched(false);setPreview(undefined);
    }}><strong>{kind}</strong><span>{serviceDescriptions[kind]}</span></button>)}</div>}
    {type && type !== "External Customer Service" && <form className={internal ? "service-lookup" : "service-lookup service-lookup-customer"} onSubmit={(event) => {
      event.preventDefault();
      startSearch(async () => {
        setDevice(undefined);
        setResults(await findServiceDevices(type,search,customerName));
        setSearched(true);
      });
    }}>
      <label className="admin-field">{internal ? "Inventory token" : "Model"}
        <input value={search} maxLength={150} required onChange={(event) => {markUnsaved();setSearch(event.target.value);}} />
      </label>
      {!internal && <label className="admin-field">Customer name
        <input value={customerName} maxLength={150} required onChange={(event) => {markUnsaved();setCustomerName(event.target.value);}} />
      </label>}
      <button disabled={searching}>{searching ? "Searching…" : "Search"}</button>
      <div className="service-search-results">{results.map((item) => <button key={item.key} type="button" aria-pressed={device?.key === item.key} onClick={() => { if(device?.key!==item.key)markUnsaved(); setDevice(item);setPreview(undefined); }}>
        {[item.token,item.brand,item.model,item.customer,type === "Existing Customer Service" ? displayDatesInText(item.purchase) : undefined].filter(Boolean).join(" · ")}
      </button>)}</div>
      {searched && !results.length && <p role="status">No matching laptops found.</p>}
    </form>}
    {device && <div className="service-device">
      <strong>{device.brand} {device.model}</strong>
      <p>{[device.specifications,device.condition,type !== "Internal Service" && device.location && locationLabel(device.location)].filter(Boolean).join(" · ")}</p>
      {(device.customer || device.phone) && <p>{[device.customer,device.phone].filter(Boolean).join(" · ")}</p>}
      {type === "Existing Customer Service" && <p>{displayDatesInText(device.purchase) || "Purchase details unavailable"} · Warranty {displayDatesInText(device.warranty) || "not recorded"}</p>}
      {!!device.history.length && <div className="service-actions"><span>Previous service</span>{device.history.map((item) => item.imported
        ? <span className="service-status" key={item.id}>{[displayDate(item.date),item.status,"Imported"].filter(Boolean).join(" · ")}</span>
        : <Link key={item.id} href={`/admin/service?job=${item.id}`}>{displayDate(item.date)} · {item.status}</Link>)}</div>}
    </div>}
    {device?.requiresServiceMove && <div className="service-actions" role="status">
      <span>Use Service Move Others to mark this laptop for service before opening a job.</span>
      <Link href="/admin/transfers/new">Go to Transfers</Link>
    </div>}
    {type && !device?.requiresServiceMove && (device || type === "External Customer Service") && <form ref={intakeForm} key={`${type}:${device?.key ?? ""}`} className="service-form" onChange={markUnsaved} onSubmit={review}>
      <fieldset hidden={!!preview || !!state.saved} disabled={pending||draftPending}>
        <input type="hidden" name="type" value={type}/><input type="hidden" name="id" value={id}/><input type="hidden" name="device" value={device?.key ?? ""}/>
        {internal ? <div className="service-problem-action">
          <ServiceInput field={{name:"problem",label:"Reported problem",kind:"long",required:true}} value={draftFields?.problem??device?.transferIssue} />
          <button type="submit" className="admin-primary">{pending ? "Opening…" : "Service Done"}</button>
        </div> : <>
          <Inputs fields={fields} defaults={{date:today,receiver:user,location,...draftFields}} />
        </>}
        {type === "Existing Customer Service" && <div className="service-grid">
          {!device?.customer && <ServiceInput field={{name:"fallbackCustomer",label:"Customer name",required:true}} value={draftFields?.fallbackCustomer}/>}
          {!device?.phone && <ServiceInput field={{name:"fallbackPhone",label:"Contact number",required:true}} value={draftFields?.fallbackPhone}/>}
        </div>}
        {!internal && <button className="admin-primary">Preview receiving</button>}
      </fieldset>
      {preview && !state.saved && <Preview data={[["Service type",type],...(device ? [["Laptop",[device.token,device.model,device.customer || preview.get("fallbackCustomer"),device.phone || preview.get("fallbackPhone")].filter(Boolean).join(" · ")] as [string,string]] : []),...summary(preview,fields)]}
        close={() => setPreview(undefined)} pending={pending||draftPending} submit={() => startSubmit(() => action(preview))} />}
      {state.error && <p role="alert">{state.error}</p>}
    </form>}
    {type&&!state.saved&&<div className="service-actions">
      <button type="button" disabled={pending||draftPending||searching} onClick={saveDraft}>{draftPending?"Saving draft…":"Save Draft"}</button>
      {draftFeedback?.draftSaved&&<span role="status">Draft saved.</span>}
      {draftFeedback?.error&&<span role="alert">{draftFeedback.error}</span>}
    </div>}
  </section>;
}

export type ServiceWorkDraft={request:string;version:string;entries:[string,string][]};
const draftForm=(entries?:[string,string][])=>{
  const form=new FormData();
  for(const [name,value] of entries??[])form.append(name,value);
  return form;
};
const draftEntry=(form:FormData|undefined,name:string,index:number)=>form?.getAll(name)[index]?.toString()??"";

function RepeatRows({ mode, products, accounts, customer, seed, draft }: { mode:"issues"|"components"|"payments"; products:ProductOption[]; accounts:AccountOption[]; customer:boolean; seed?:ServiceEvent;draft?:FormData }) {
  const [rows,setRows] = useState(() => Array.from({ length:mode === "issues" ? seed?.issues?.length ?? 1 : mode === "payments" ? seed?.payments?.length ?? 1 : draft?.getAll("component").length??seed?.components?.length??0 },(_,index) => index));
  const [next,setNext] = useState(rows.length);
  const title = { issues:"Diagnosed issues",components:"Component movements",payments:"Payment entries" }[mode];
  return <div className="service-repeat">
    <h4>{title}</h4>
    {rows.map((key) => <div className="service-grid service-row" key={key}>
      {mode === "issues" && <>
        <ServiceInput field={{ name:"issue",label:"Identified problem",required:true }} value={seed?.issues?.[key]?.problem} />
        <ServiceInput field={{ name:"repair",label:"Recommended repair" }} value={seed?.issues?.[key]?.repair} />
        <ServiceInput field={{ name:"partsNeeded",label:"Parts required" }} value={seed?.issues?.[key]?.parts} />
      </>}
      {mode === "components" && <ComponentRow initial={draft&&key<draft.getAll("component").length?{
        action:draftEntry(draft,"movement",key),product:draftEntry(draft,"component",key),
        quantity:Number(draftEntry(draft,"quantity",key))||1,notes:draftEntry(draft,"componentNotes",key),
      }:seed?.components?.[key]} products={products} customer={customer} />}
      {mode === "payments" && <>
        <label className="admin-field">Receiving account<select name="account" required defaultValue={seed?.payments?.[key]?.account ?? ""}>
          <option value="">Select an account</option>
          {accounts.map(({id,name,method}) => <option key={id} value={id}>{name}{name === method ? "" : ` · ${method}`}</option>)}
        </select></label>
        <ServiceInput field={{ name:"payAmount",label:"Amount",kind:"money",required:true }} value={seed?.payments?.[key] ? String(Math.abs(seed.payments[key].amount)/100) : ""} />
        <ServiceInput field={{ name:"payReference",label:"Reference" }} value={seed?.payments?.[key]?.reference} />
      </>}
      {(mode !== "issues" || rows.length > 1) && <button type="button" onClick={() => setRows(rows.filter((id) => id !== key))}>Remove row</button>}
    </div>)}
    <button type="button" disabled={rows.length >= 30} onClick={() => { setRows([...rows,next]);setNext(next+1); }}>+ Add {mode === "issues" ? "issue" : mode === "components" ? "component" : "payment"}</button>
  </div>;
}

function ComponentRow({ initial, products, customer }: { initial?:Component; products:ProductOption[]; customer:boolean }) {
  const [movement,setMovement] = useState(initial?.action ?? componentActions[0]);
  const stock = !customer || movement === componentActions[0];
  return <>
    <label className="admin-field">Movement<select name="movement" value={movement} onChange={(event) => setMovement(event.target.value)}>
      {componentActions.filter((_,index) => customer ? index === 0 || index >= 3 : index < 3).map((item) => <option key={item}>{item}</option>)}
    </select></label>
    {stock ? <label className="admin-field">Inventory component<select name="component" required defaultValue={initial?.product ?? ""}>
      <option value="">Select component</option>{products.map((item) => <option key={item.id} value={item.id}>{item.category} · {item.name} · {item.id} ({item.available} usable)</option>)}
    </select></label> : <ServiceInput field={{name:"component",label:"Removed component",required:true}} value={initial?.product} />}
    <label className="admin-field">Quantity<input name="quantity" required type="number" min="1" max="1000" defaultValue={initial?.quantity ?? 1} /></label>
    <ServiceInput field={{name:"componentNotes",label:"Notes / test result / retention authorization",required:movement === componentActions[2] || movement === componentActions[4]}} value={initial?.notes} />
  </>;
}

function QCComponentChoice({part,current,products}:{part:"RAM"|"SSD";current:string;products:ProductOption[]}) {
  const [changing,setChanging]=useState(false);
  const [returnId,setReturnId]=useState("");
  const [destination,setDestination]=useState("");
  const hasInstalled=componentCapacity(current)>0;
  const capacityKnown=knownComponentCapacity(current)||/^(?:no|removed|—)$/i.test(current.trim());
  const stock=products.filter(product=>product.category===part)
    .map(product=>({...product,specifications:salePartSpecifications({...product,specifications:product.specifications ?? {}})}))
    .filter(product=>componentCapacity(product.specifications.Capacity)&&laptopPartCompatible(part,product.specifications));
  const available=stock.filter(product=>product.available>0);
  const returning=stock.filter(product=>replacementReturnQuantity(part,current,product.specifications));
  const oldId=returnId||replacementReturnStock(part,current,returning,"")?.product.id||"";
  const old=returning.find(product=>product.id===oldId);
  const removedQuantity=old?replacementReturnQuantity(part,current,old.specifications):0;
  return <fieldset className="service-repeat">
    <legend>{part}{current?` · Current: ${current}`:""}</legend>
    <div className="service-grid">
      <label className="admin-field">{part} action<select value={changing?"change":""} onChange={event=>setChanging(event.target.value==="change")}>
        <option value="">No change</option><option value="change" disabled={!capacityKnown}>{hasInstalled?"Replace":"Add"} {part}</option>
      </select></label>
      {!capacityKnown&&<p>Verify the recorded {part} capacity before changing it.</p>}
      {changing&&hasInstalled&&<>
        <label className="admin-field">Installed {part} to remove<select name="component" required value={oldId} onChange={event=>setReturnId(event.target.value)}>
          <option value="">{returning.length?"Select installed component":"No matching stock item"}</option>
          {returning.map(product=><option key={product.id} value={product.id}>{product.name} · {product.id}</option>)}
        </select></label>
        <input type="hidden" name="quantity" value={removedQuantity}/>
        <label className="admin-field">Removed {part} destination<select name="movement" required value={destination} onChange={event=>setDestination(event.target.value)}>
          <option value="">Select destination</option><option value={componentActions[2]}>Usable stock</option><option value={componentActions[1]}>Faulty stock</option>
        </select></label>
        <label className="admin-field">Removed {part} test result<input name="componentNotes" required={destination===componentActions[2]} maxLength={500}/></label>
      </>}
      {changing&&<>
        <input type="hidden" name="movement" value={componentActions[0]}/>
        <input type="hidden" name="componentNotes" value=""/>
        <label className="admin-field">Install {part}<select name="component" required defaultValue="">
          <option value="">{available.length?"Select stock component":"No compatible usable stock at this location"}</option>
          {available.map(product=><option key={product.id} value={product.id}>{product.name} · {product.id} ({product.available} available)</option>)}
        </select></label>
        <label className="admin-field">{part} quantity to install<input name="quantity" required type="number" min="1" max="100" defaultValue={1}/></label>
      </>}
    </div>
  </fieldset>;
}

function LaptopPartRows({draft}:{draft?:FormData}) {
  const [rows,setRows] = useState(()=>Array.from({length:draft?.getAll("laptopPart").length??0},(_,index)=>index));
  const [next,setNext] = useState(rows.length);
  return <div className="service-repeat">
    <h4>Laptop part changes</h4>
    {rows.map((key) => <LaptopPartRow key={key} draft={draft} index={key} remove={() => setRows(rows.filter((id) => id !== key))} />)}
    <button type="button" disabled={rows.length >= 30} onClick={() => { setRows([...rows,next]);setNext(next+1); }}>+ Add laptop part change</button>
  </div>;
}

function LaptopPartRow({remove,draft,index}: {remove:()=>void;draft?:FormData;index:number}) {
  const value=(name:string)=>draftEntry(draft,name,index);
  const [part,setPart] = useState(value("laptopPart"));
  const [action,setAction] = useState(value("laptopPartAction"));
  const [token,setToken] = useState(value("donorToken"));
  const [source,setSource] = useState(value("partSource"));
  const [found,setFound] = useState("");
  const [pending,startLookup] = useTransition();
  return <div className="service-grid service-row">
    <label className="admin-field">Part<select name="laptopPart" required value={part} onChange={(event) => setPart(event.target.value)}>
      <option value="">Select</option>{laptopPartTypes.map((value) => <option key={value}>{value}</option>)}
    </select></label>
    {part === "Other" ? <ServiceInput field={{name:"laptopPartName",label:"Part name",required:true}} value={value("laptopPartName")}/> : <input type="hidden" name="laptopPartName" value="" />}
    <label className="admin-field">Change<select name="laptopPartAction" required value={action} onChange={(event) => {
      setAction(event.target.value);
      if (event.target.value === "Removed") { setSource("");setToken("");setFound(""); }
      if (event.target.value === "Swapped") setSource("Inventory laptop");
    }}>
      <option value="">Select</option>{laptopPartActions.map((value) => <option key={value}>{value}</option>)}
    </select></label>
    <ServiceInput field={{name:"laptopPartAfter",label:"Configuration after change",required:action !== "Removed"}} value={value("laptopPartAfter")}/>
    {action === "Removed" || action === "Swapped" ? <input type="hidden" name="partSource" value={source} /> :
      <label className="admin-field">Part source<select name="partSource" value={source} onChange={(event) => {
        setSource(event.target.value);setToken("");setFound("");
      }}>
        <option value="">Component stock / other</option><option>Inventory laptop</option><option>Scrap laptop</option>
      </select></label>}
    {source ? <>
      <label className="admin-field">{source === "Scrap laptop" ? "Scrap laptop token (if tracked)" : "Source laptop token"}
        <input name="donorToken" value={token} maxLength={100} required={source === "Inventory laptop"} onChange={(event) => {
          setToken(event.target.value);setFound("");
        }} />
      </label>
      {!!token.trim() && <button type="button" disabled={pending} onClick={() => startLookup(async () => {
        const match = await findServicePartSource(token);
        setFound(match ? [match.brand,match.model,match.specifications,match.scrap ? "Scrap / parts stock" : ""].filter(Boolean).join(" · ") || match.key : "Token not found.");
      })}>{pending ? "Checking…" : "Look up token"}</button>}
    </> : <input type="hidden" name="donorToken" value="" />}
    {source === "Scrap laptop" ? <ServiceInput field={{name:"sourceReference",label:"Scrap source reference",required:!token.trim()}} value={value("sourceReference")}/> : <input type="hidden" name="sourceReference" value="" />}
    {token.trim() ? <ServiceInput field={{name:"donorAfter",label:"Other laptop configuration after change",required:source !== "Scrap laptop"}} value={value("donorAfter")}/> : <input type="hidden" name="donorAfter" value="" />}
    {found && <small role="status">{found}</small>}
    <button type="button" onClick={remove}>Remove row</button>
  </div>;
}

function IssueOutcomeRows({ issues, allowNew = true, showPerformer = true,draft }: {issues:ServiceIssue[];allowNew?:boolean;showPerformer?:boolean;draft?:FormData}) {
  const draftIds=draft?.getAll("issueId")??[];
  const draftNew=draftIds.flatMap((id,index)=>id?[]:[index]);
  const [added,setAdded] = useState(()=>draftNew.map((_,index)=>index));
  const [next,setNext] = useState(added.length);
  const entries = [...issues.map((issue) => ({key:issue.id,issue})),...added.map((id) => ({key:String(id),issue:undefined}))];
  return <div className="service-repeat">
    <h4>Current issues and outcomes</h4>
    {entries.map(({key,issue}) => {
      const index=issue?draftIds.indexOf(issue.id):draftNew[Number(key)]??-1;
      const outcome=issueOutcomes.find(value=>value===draftEntry(draft,"issueOutcome",index));
      const restored=outcome?{id:key,problem:issue?.problem??"",outcome,notes:draftEntry(draft,"issueNotes",index),
        workedBy:draftEntry(draft,"issueWorkedBy",index)}:issue;
      return <div className="service-grid service-row" key={key}>
      <input type="hidden" name="issueId" value={issue?.id ?? ""} />
      {issue ? <div><strong>{issue.problem}</strong><input type="hidden" name="issueProblem" value="" /></div>
        : <ServiceInput field={{name:"issueProblem",label:"Issue",kind:"long",required:true}} value={draftEntry(draft,"issueProblem",index)} />}
      <IssueResolution issue={restored} showPerformer={showPerformer} />
      {!issue && <button type="button" onClick={() => setAdded(added.filter((id) => String(id) !== key))}>Remove issue</button>}
    </div>;})}
    {allowNew && <button type="button" disabled={added.length >= 20 || entries.length >= 150} onClick={() => {setAdded([...added,next]);setNext(next+1);}}>+ Add issue</button>}
  </div>;
}

function IssueResolution({issue,showPerformer}: {issue?:ServiceIssue;showPerformer:boolean}) {
  const [outcome,setOutcome] = useState<ServiceIssue["outcome"]>(issue?.outcome ?? "Pending");
  return <>
    <label className="admin-field">Done<select name="issueOutcome" value={outcome} onChange={(event) => setOutcome(event.target.value as ServiceIssue["outcome"])}>
      {issueOutcomes.map((value) => <option key={value} value={value}>{value === "Done" ? "Yes" : value === "Partially done" ? "Partially" : "Pending"}</option>)}
    </select></label>
    {showPerformer&&<ServiceInput field={{name:"issueWorkedBy",label:"Done by",required:outcome === "Done"}} value={issue?.workedBy} />}
    <ServiceInput field={{name:"issueNotes",label:"What was done",required:outcome === "Done"}} value={issue?.notes} />
  </>;
}

export function DeleteServiceForm({job,qcWorkspace,qcCompletion}: {job:Job;qcWorkspace:boolean;qcCompletion:boolean}) {
  const [state,action,pending] = useActionState(deleteServiceAction.bind(null,job.id),{});
  return <ConfirmForm action={action} confirmation={qcCompletion?"delete the QC completion and return the laptop to Service":"delete this service record"} className="service-form">
    <input name="version" type="hidden" value={job.version} />
    {qcCompletion&&<p>The laptop will return to Service with QC Pending. Recorded component movements will stay in stock history.</p>}
    <input name="returnTo" type="hidden" value={qcWorkspace?"qc":job.kind==="Internal Service"?"internal":"customer"}/>
    <ServiceInput field={{name:"reason",label:"Reason for deletion",required:true}} />
    {state.error && <p role="alert">{state.error}</p>}
    <button type="submit" disabled={pending}>{pending ? "Deleting…" : "Confirm delete"}</button>
  </ConfirmForm>;
}

export function StageForm({ job, operation, today, user, products, accounts, target, estimate, approval, defaults, request:initialRequest, balance, draft, issues = [], qcChecks = [],masterChoices={},initiallyOpen=false,returnLocations,qcWorkspace=false,completeWithQC=false,canDeleteDraft=false }: {
  job:Job; operation:Operation | "correct"; today:string; user:string; products:ProductOption[]; accounts:AccountOption[];
  initiallyOpen?:boolean;returnLocations?:string[];target?:ServiceEvent; estimate?:ServiceEvent; approval?:ServiceEvent; defaults?:Values; request:string; balance:number; issues?:ServiceIssue[]; qcChecks?:{id:string;label:string;required:boolean}[]; masterChoices?:Record<string,string[]>;qcWorkspace?:boolean;completeWithQC?:boolean;draft?:ServiceWorkDraft;canDeleteDraft?:boolean;
}) {
  const router = useRouter();
  const [state,action,pending] = useActionState(changeServiceAction.bind(null,job.id,operation),{});
  const [request]=useState(draft?.request??initialRequest);
  const [restored]=useState(()=>draft?draftForm(draft.entries):undefined);
  const stageForm=useRef<HTMLFormElement>(null);
  const [draftDeleted,setDraftDeleted]=useState(false);
  const [draftFeedback,setDraftFeedback]=useState<{draftSaved?:boolean;error?:string}>();
  const [draftPending,startDraft]=useTransition();
  const markUnsaved=useUnsavedEntry(state.saved?state:draftFeedback?.draftSaved?draftFeedback:undefined);
  const [preview,setPreview] = useState<FormData>();
  const [decision,setDecision] = useState("");
  const [replace,setReplace] = useState(false);
  const [,startTransition] = useTransition();
  useEffect(() => { if (state.saved) router.refresh(); },[router,state.saved]);
  const customer = job.kind !== "Internal Service";
  const correction = operation === "correct";
  const internalQC = operation === "qc" && !customer;
  const qcSpecs = serviceQcFields(job).filter(field=>!internalQC||
    ["condition","RAM","SSD"].includes(field.name)||
    (field.name==="serial"&&!(defaults?.serial??job.device.serial)?.trim().replace(/^[-—]$/,"")));
  const checks=(internalQC||completeWithQC)?qcChecks.filter(item=>item.required):qcChecks;
  const installation = operation==="qc" && job.intake.stockReceipt ? issues.find(issue=>issue.id==="reported") : undefined;
  const editingExternal = correction && target?.action === "receive" && job.kind === "External Customer Service";
  const fields: readonly Field[] = correction
    ? [{name:"correctionReason",label:"Reason for correction",kind:"long",required:true},...correctionFields(target!.action,customer),...(editingExternal ? externalFields : [])]
    : [...stageFields(operation,customer)
      .filter((field) => internalQC ? field.name==="date"||field.name==="inspector" :
        customer || (operation !== "work" && operation !== "complete") || !["remarks","cost","work","secondPerson"].includes(field.name))
      .map(field=>internalQC&&field.name==="inspector"?{...field,label:"QC done by"}:field),
      ...(returnLocations ? [{name:"returnLocation",label:"Receiving location",kind:"choice" as const,required:true,options:returnLocations}] : [])];
  const trackIssues = !customer && (operation === "work" || operation === "complete");
  const title = !customer && operation === "complete" ? "Service Done" : !customer && operation === "work" ? "Record progress" : correction ? "Authorized correction" : operation === "pay" && job.status === "Rejected" ? "Record advance refund" : operationLabels[operation];
  const mode = operation === "inspect" || (replace && target?.action === "inspect") ? "issues" : operation === "work" || (!customer && operation === "complete") || (replace && target?.action === "work") ? "components"
    : operation === "pay" || (replace && target?.action === "pay") ? "payments" : undefined;
  const shown = { date:today,inspector:user,technician:customer ? job.intake.technician : user,completedBy:user,deliveredBy:user,serial:job.device.serial,...defaults, ...target?.detail, ...(editingExternal ? job.device : {}),...Object.fromEntries(restored??[]) };
  const estimatedTotal = preview && operation === "bill"
    ? ["parts","labour","discount","coverage"].reduce((total,key,index) => total + Math.round(Number(preview.get(key))*100) * (index < 2 ? 1 : -1),0)
    : undefined;
  const previewRows: [string,string][] = preview ? [
    ["Action",title],...(estimatedTotal === undefined ? [] : [["Final service amount",moneyLabel(estimatedTotal)] as [string,string]]),...summary(preview,[...fields,...(internalQC&&preview.get("result")==="Pass" ? qcSpecs : []),{name:"scope",label:"Approved scope"}]),
    ...(internalQC&&preview.get("result")==="Fail" ? [["QC result","Return to service"] as [string,string]] : []),
    ...(preview.get("osInstalled") ? [["OS Installation",preview.get("osInstalled")==="yes"?"Done":"Pending"] as [string,string]] : []),
    ...preview.getAll("issue").map((problem,index): [string,string] => [`Issue ${index+1}`,[problem,preview.getAll("repair")[index],preview.getAll("partsNeeded")[index]].filter(Boolean).join(" · ")]),
    ...preview.getAll("issueId").map((id,index): [string,string] => [
      (correction ? target?.issueUpdates : issues)?.find((issue) => issue.id === id)?.problem || String(preview.getAll("issueProblem")[index]),
      [preview.getAll("issueOutcome")[index],preview.getAll("issueWorkedBy")[index],preview.getAll("issueNotes")[index]].filter(Boolean).join(" · "),
    ]),
    ...preview.getAll("laptopPart").map((part,index): [string,string] => [
      `${preview.getAll("laptopPartAction")[index]} · ${part === "Other" ? preview.getAll("laptopPartName")[index] : part}`,
      [preview.getAll("laptopPartAfter")[index] || "Removed", preview.getAll("donorToken")[index] ?
        `Token ${preview.getAll("donorToken")[index]} ends with ${preview.getAll("donorAfter")[index] || "Removed"}` : "", preview.getAll("partSource")[index] === "Scrap laptop" ? `Scrap laptop ${preview.getAll("sourceReference")[index] || ""}`.trim() : ""].filter(Boolean).join(" · "),
    ]),
    ...preview.getAll("component").map((product,index): [string,string] => [String(preview.getAll("movement")[index]),`${preview.getAll("quantity")[index]} × ${products.find((item) => item.id === product)?.name ?? product} ${preview.getAll("componentNotes")[index] || ""}`]),
    ...preview.getAll("account").map((account,index): [string,string] => [accounts.find((item) => item.id === Number(account))?.name ?? "Account",moneyLabel(Number(preview.getAll("payAmount")[index]) * 100)]),
  ] : [];
  return <details className="service-stage" open={initiallyOpen || correction || (!customer && ["work","complete","qc"].includes(operation)) || undefined}>
    <summary>{operation === "deliver" && job.status === "Rejected" ? "Return without repair" : title}</summary>
    <form ref={stageForm} className="service-form" onChange={markUnsaved} onSubmit={(event) => {
      event.preventDefault();
      if(draftPending)return;
      const form = new FormData(event.currentTarget);
      if(internalQC){
        const submitter=(event.nativeEvent as SubmitEvent).submitter;
        form.set("result",submitter?.getAttribute("value")==="Fail"?"Fail":"Pass");
      }
      if (trackIssues) startTransition(() => action(form));
      else setPreview(form);
    }}>
      <fieldset hidden={!!preview || !!state.saved} disabled={pending||draftPending}>
        <input type="hidden" name="request" value={request} /><input type="hidden" name="version" value={job.version} />
        {qcWorkspace&&<input type="hidden" name="qcWorkspace" value="1"/>}
        {target && <input type="hidden" name="target" value={target.id} />}
        {operation === "approve" && estimate && <p>Current estimate <strong>{moneyLabel(Number(estimate.detail.charge || 0)*100)}</strong></p>}
        {operation === "pay" && job.status !== "Rejected" && <p>Outstanding balance <strong>{moneyLabel(balance)}</strong></p>}
        {operation === "work" && approval?.detail.decision === "Partially Approved" && <label className="admin-check">
          <input type="checkbox" name="withinScope" value="yes" defaultChecked={restored?.get("withinScope")==="yes"} required /> Work is within the approved scope · {approval.detail.scope}
        </label>}
        {trackIssues&&<div className="service-grid">
          {fields.map(field=><ServiceInput key={field.name} field={field} value={shown[field.name as keyof typeof shown]} suggestions={masterChoices[field.name]}/>)}
        </div>}
        {trackIssues&&<IssueOutcomeRows issues={issues} showPerformer={false} draft={restored}/>}
        {completeWithQC&&<input type="hidden" name="completeWithQC" value="yes"/>}
        {!trackIssues&&<div className="service-grid" onChange={(event) => {
          const element = event.target as HTMLInputElement;
          if (element.name === "decision") setDecision(element.value);
        }}>{fields.map((field) => <ServiceInput key={field.name} field={field} value={shown[field.name as keyof typeof shown]} suggestions={masterChoices[field.name]} />)}</div>}
        {completeWithQC&&<h4>QC Done</h4>}
        {(operation==="qc"||completeWithQC)&&checks.length>0&&<fieldset className="service-section"><legend>QC Checklist</legend>
          {checks.map((item)=><label className="admin-check" key={item.id}>
            <input type="checkbox" name={`check:${item.id}`} value="yes" defaultChecked={restored?.get(`check:${item.id}`)==="yes"} required={completeWithQC&&item.required}/>{item.label}{item.required?" · required to pass":""}
          </label>)}
        </fieldset>}
        {operation === "approve" && decision === "Partially Approved" && <ServiceInput field={{name:"scope",label:"Approved work and parts",kind:"long",required:true}} />}
        {(internalQC||completeWithQC)&&<div className="service-grid service-qc-specs"><label className="admin-field">OS Installation
          <select name="osInstalled" defaultValue={restored?.get("osInstalled")?.toString()??(installation?.outcome==="Done"?"yes":"")} required={completeWithQC||Boolean(job.intake.stockReceipt)}>
            {installation?.outcome!=="Done"&&<option value="">Select status</option>}
            <option value="yes">Done</option>
            {installation?.outcome!=="Done"&&<option value="no">Pending</option>}
          </select>
        </label>
          {qcSpecs.filter(field=>!completeWithQC||field.name==="condition"||field.name==="serial"&&!(defaults?.serial??job.device.serial)?.trim().replace(/^[-—]$/,"")).map(field=>field.name==="RAM"||field.name==="SSD"
            ? <label className="admin-field" key={field.name}>{field.label}
                <input value={shown[field.name as keyof typeof shown] || ""} readOnly/>
              </label>
            : <ServiceInput key={field.name} field={{...field,required:true}} value={shown[field.name as keyof typeof shown]}/>)}
        </div>}
        {correction && target && ["inspect","work","pay"].includes(target.action) && <label className="admin-check">
          <input type="checkbox" name="replace" value="yes" checked={replace} onChange={(event) => setReplace(event.target.checked)} />
          Replace recorded {target.action === "inspect" ? "diagnosed issues" : target.action === "work" ? "component movements" : "payments"}
        </label>}
        {correction && !!target?.issueUpdates?.length && <IssueOutcomeRows issues={target.issueUpdates} allowNew={false} />}
        {trackIssues && <LaptopPartRows draft={restored}/>}
        {internalQC&&<div className="service-repeat">
          <h4>RAM and SSD changes</h4>
          {(["RAM","SSD"] as const).map(part=><QCComponentChoice key={part} part={part} current={defaults?.[part] ?? ""} products={products}/>)}
        </div>}
        {mode && <RepeatRows mode={mode} products={products} accounts={accounts} customer={customer} seed={target} draft={restored} />}
        {internalQC?<div className="service-actions">
          <button className="admin-primary" type="submit" value="Pass">Complete QC</button>
          <button type="submit" value="Fail" formNoValidate>Return to service</button>
        </div>:<button className="admin-primary">{trackIssues ? pending ? "Saving…" : operation === "complete" ? completeWithQC?"Save":"Send to QC" : "Save progress" : "Preview changes"}</button>}
      </fieldset>
      {(operation==="work"||operation==="complete")&&!state.saved&&<div className="service-actions">
        <button type="button" disabled={pending||draftPending} onClick={()=>{
          if(!stageForm.current)return;
          const entries=Array.from(preview??new FormData(stageForm.current),([name,value]):[string,string]=>[name,String(value)]);
          startDraft(async()=>{
            const result=await saveServiceWorkDraft(job.id,operation,{request,version:String(job.version),entries});
            setDraftFeedback(result);
            if(result.draftSaved)setDraftDeleted(false);
          });
        }}>{draftPending?"Saving draft…":"Save Draft"}</button>
        {draftFeedback?.draftSaved&&<span role="status">Draft saved.</span>}
        {draftFeedback?.error&&<span role="alert">{draftFeedback.error}</span>}
        {draft&&!draftFeedback&&!draftDeleted&&<span role="status">Saved draft loaded.</span>}
        {canDeleteDraft&&!draftDeleted&&(draft||draftFeedback?.draftSaved)&&<DeleteDraftButton
          scope={`service-work:${job.id}:${operation}`} request={request} disabled={draftPending||pending}
          onDeleted={()=>{setDraftDeleted(true);setDraftFeedback(undefined);}}/>}
        {draftDeleted&&<span role="status">Draft deleted.</span>}
      </div>}
      {preview && !state.saved && <Preview data={previewRows} close={() => setPreview(undefined)} pending={pending||draftPending} submit={() => startTransition(() => action(preview))} />}
      {state.error && <p role="alert">{state.error}</p>}
    </form>
  </details>;
}

export function PrintService({ label = "Print service record" }: { label?:string }) {
  return <button type="button" onClick={() => window.print()}>{label}</button>;
}
