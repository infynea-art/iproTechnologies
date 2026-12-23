"use client";

import { transferCpuDetails } from "@/lib/transfer-items";
import { canMoveFaultyQuantity,isServiceMoveLaptop } from "@/lib/transfer-eligibility.mjs";
import { transportMethodLabel } from "@/lib/record-display";

import { useUnsavedEntry } from "@/app/admin/unsaved-entry";

import { WorkspaceTable } from "@/app/admin/workspace-table";
import { DateInput } from "@/app/components/date-input";
import { startTransition, useActionState, useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { confirmAdminAction } from "@/app/admin/confirm-form";
import { StoreIcon } from "../../../store-icon";
import { TransferIssues } from "../transfer-issues";
import { findMoveIssueSuggestions, saveMoveDraft, submitTransfer } from "./actions";

type Laptop = { token:string;serial:string;status:string;location:string;brand:string;model:string;processor:string;ram:string;ssd:string;condition:string;fields:Record<string,string> };
type Product = {id:string;name:string;category:string;balances:Record<string,number>;faulty:Record<string,number>;issues?:string[];serviceHold?:boolean;specifications:Record<string,string>};
type Line = {kind:"laptop"|"quantity";id:string;quantity:number;faulty?:boolean;issues?:string[];remarks?:string};
export type MoveDraft={request:string;purpose:string;date:string;source:string;destination:string;outsideDestination:string;outsidePurpose:string;items:Line[];sentThrough:string;carrier:string;editingIssues?:{token:string;values:string[]}};
type Props = {request:string;date:string;source:string;initialPurpose?:string;initialToken?:string;initialProduct?:{id:string;category:string;faulty:boolean;issues?:string[];serviceHold?:boolean};locations:string[];purposes:string[];purposeLabels:Record<string,string>;carrierMethods:string[];laptops:Laptop[];products:Product[];draft?:MoveDraft};

function storeLabel(store:string) {
  return store==="Bangalore store" ? "BLR Store" : store==="Chennai store" ? "Chennai Store" : store;
}

const laptopPreviewColumns = ["Token","Brand","Model","Processor","RAM","SSD","Graphics","Touch","Backlight","Condition"];

function MoveLaptopTable({children,label}:{children:ReactNode;label:string}) {
  return <div className="admin-stock-table admin-move-laptop-preview" role="region" aria-label={label} tabIndex={0}>
    <WorkspaceTable compact>
      <thead><tr><th scope="col">Action</th>{laptopPreviewColumns.map((column)=><th key={column} scope="col">{column}</th>)}</tr></thead>
      <tbody>{children}</tbody>
    </WorkspaceTable>
  </div>;
}

function laptopSpecificationCells(laptop?:Laptop,issueAction?:ReactNode) {
  const fields=laptop?.fields;
  const values=[laptop?.brand,laptop?.model,laptop?.processor,laptop?.ram,laptop?.ssd,fields?.Graphics,
    fields?.["Touch / NOn Touch"] || fields?.["Touch / Non Touch"] || fields?.Touch,
    fields?.["Keyboard Backlight"] || fields?.["Keyboard BL"],
    laptop?.status==="Pending QC"?"QC Pending":laptop?.status==="Inspection Pending"?"Inspection Pending":laptop?.condition];
  return values.map((value,index)=><td key={laptopPreviewColumns[index+1]}>{value?.trim() || "—"}{index===values.length-1&&issueAction}</td>);
}

function ProductDetails({product}:{product?:Product}) {
  const cpu=product?.category==="CPU"?transferCpuDetails(product.name,product.specifications):undefined;
  const recorded=cpu?.details ?? Object.entries(product?.specifications ?? {}).filter(([label,value])=>
    value.trim() && !/^[-—]$/.test(value.trim()) &&
    (!/^(?:model(?: \/ product)?|product)$/i.test(label) || value.trim()!==product?.name.trim()));
  return <>
    <strong>{cpu?.title || product?.name || "—"}</strong>
    {product&&<small className="admin-move-preview-category">{[cpu?.series,product.category].filter(Boolean).join(" · ")}</small>}
    {recorded.length>0&&<dl className={cpu?"admin-move-preview-specs admin-move-cpu-specs":"admin-move-preview-specs"}>
      {recorded.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>}
  </>;
}

export function TransferForm({request:initialRequest,date:today,source:defaultSource,initialPurpose,initialToken,initialProduct,locations,purposes,purposeLabels,carrierMethods,laptops,products,draft}:Props){
  const [request]=useState(initialRequest);
  const [purpose,setPurpose]=useState(draft?.purpose??initialPurpose??"");
  const [date,setDate]=useState(draft?.date??today);
  const [source,setSource]=useState(draft?.source??defaultSource);
  const [destination,setDestination]=useState(draft?.destination??"");
  const [outsideDestination,setOutsideDestination]=useState(draft?.outsideDestination??"");
  const [outsidePurpose,setOutsidePurpose]=useState(draft?.outsidePurpose??"");
  const [category,setCategory]=useState(draft?.items[0]?.kind==="laptop"||initialToken||initialPurpose==="Service Move"||initialPurpose==="Service Stock Move"?"Laptop":initialProduct?.category??"");
  const [search,setSearch]=useState("");
  const [laptopResultsOpen,setLaptopResultsOpen]=useState(false);
  const laptopLookup=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    if(!laptopResultsOpen)return;
    function closeOutside(event:PointerEvent) {
      if(event.target instanceof Node&&!laptopLookup.current?.contains(event.target))setLaptopResultsOpen(false);
    }
    document.addEventListener("pointerdown",closeOutside);
    return ()=>document.removeEventListener("pointerdown",closeOutside);
  },[laptopResultsOpen]);
  const [faulty,setFaulty]=useState(Boolean(draft?.items[0]?.faulty??initialProduct?.faulty));
  const [items,setItems]=useState<Line[]>(draft?.items??(initialToken?[{kind:"laptop",id:initialToken,quantity:1}]:initialProduct?[{kind:"quantity",id:initialProduct.id,quantity:1,faulty:initialProduct.faulty,issues:initialProduct.faulty||initialProduct.serviceHold?initialProduct.issues:undefined}]:[]));
  const [issueEditor,setIssueEditor]=useState<{token:string;editing:boolean}|undefined>(draft?.editingIssues?{token:draft.editingIssues.token,editing:true}:undefined);
  const [editingIssues,setEditingIssues]=useState(draft?.editingIssues);
  const issuePanel=useRef<HTMLElement>(null);
  const issueToken=issueEditor?.token;
  useEffect(()=>{
    if(issueToken)issuePanel.current?.focus();
  },[issueToken]);
  const [sentThrough,setSentThrough]=useState(draft?.sentThrough??"");
  const [carrier,setCarrier]=useState(draft?.carrier??"");
  const [result,action,pending]=useActionState(submitTransfer,{});
  const [draftResult,setDraftResult]=useState<{saved?:boolean;error?:string}>();
  const [draftPending,startDraft]=useTransition();
  const draftData={request,purpose,date,source,destination,items,sentThrough,carrier,outsideDestination,outsidePurpose,
    editingIssues:issueEditor?.editing&&editingIssues?.token===issueEditor.token?editingIssues:undefined};
  useUnsavedEntry(draftResult?.saved?draftResult:undefined,JSON.stringify(draftData));
  const serviceMove=purpose==="Service Move";
  const target=serviceMove?(destination||source):destination;
  const local=serviceMove&&target===source;
  const service=serviceMove||purpose==="Service Stock Move";
  const outside=service&&!local&&target==="Other";
  const readyLocations=source && target && (local || source!==target);
  const term=search.trim().toLowerCase();
  const laptopMap=new Map(laptops.map((item)=>[item.token.toLowerCase(),item]));
  const productMap=new Map(products.map((item)=>[item.id,item]));
  const categories=service?["Laptop"]:[...new Set(["Laptop","Monitor","CPU","RAM","SSD","Keyboard","Mouse","Accessories",...products.map((item)=>item.category)])];

  function error(line:Line) {
    if(line.kind==="quantity"){
      const product=productMap.get(line.id);
      const available=(line.faulty?product?.faulty:product?.balances)?.[source]??0;
      return Number.isInteger(line.quantity)&&line.quantity>0&&line.quantity<=available ? "" : `Only ${available} available at source.`;
    }
    const laptop=laptopMap.get(line.id.toLowerCase());
    if(!laptop)return "Token not found.";
    if(laptop.location!==source)return laptop.location?`Currently at ${storeLabel(laptop.location)}.`:`Unavailable (${laptop.status||"location unverified"}).`;
    const serviceStock=purpose==="Stock Move"&&isServiceMoveLaptop(laptop.status,laptop.condition);
    const enabled = service ? ["On hand","Service","Inspection Pending","Pending QC","Unverified","Outside Service"].includes(laptop.status)
      : serviceStock||laptop.status==="On hand"&&["Excellent","Good","Fair"].includes(laptop.condition);
    return enabled?"":`Unavailable (${laptop.status||"status unverified"}).`;
  }

  const candidateLaptops=!laptopResultsOpen?[]:laptops.filter((item)=>item.location===source &&
    !error({kind:"laptop",id:item.token,quantity:1}) && [item.token,item.serial,item.brand,item.model,item.processor,`${item.brand} ${item.model}`].some((value)=>value.toLowerCase().includes(term)));
  const candidateProducts=products.filter((item)=>item.category===category && ((faulty?item.faulty:item.balances)[source]??0)>0 &&
    [item.id,item.name,...Object.values(item.specifications)].some((value)=>value.toLowerCase().includes(term)) &&
    !items.some((line)=>line.kind==="quantity"&&line.id===item.id&&Boolean(line.faulty)===faulty));
  const laptopLines=items.filter((line)=>line.kind==="laptop");
  const serviceLines=service?laptopLines:purpose==="Stock Move"?laptopLines.filter(line=>{
    const laptop=laptopMap.get(line.id.toLowerCase());
    return isServiceMoveLaptop(laptop?.status,laptop?.condition);
  }):[];
  const ready=purpose&&date&&readyLocations&&items.length>0&&!items.some(error)&&(local||Boolean(sentThrough&&carrier.trim()))&&(!outside||Boolean(outsideDestination.trim()&&outsidePurpose.trim()))&&serviceLines.every(line=>line.issues?.length)&&!issueEditor?.editing;
  const issueLookupKey=issueToken&&readyLocations?JSON.stringify([source,purpose,[issueToken]]):"";
  const [issueLookup,setIssueLookup]=useState<{key:string;matches:Awaited<ReturnType<typeof findMoveIssueSuggestions>>}>();
  useEffect(()=>{
    if(!issueLookupKey)return;
    let active=true;
    const [site,operation,tokens]=JSON.parse(issueLookupKey) as [string,string,string[]];
    findMoveIssueSuggestions(tokens,site,operation).then(matches=>{
      if(active)setIssueLookup({key:issueLookupKey,matches});
    }).catch(()=>{if(active)setIssueLookup(undefined);});
    return ()=>{active=false;};
  },[issueLookupKey]);
  const addedTokens=new Set(laptopLines.map((line)=>line.id.toLowerCase()));
  const addableLaptops=candidateLaptops.filter((item)=>!addedTokens.has(item.token.toLowerCase()));
  const hasAddedMatch=addableLaptops.length<candidateLaptops.length;
  const productLines=items.filter((line)=>line.kind==="quantity");
  const editingLine=laptopLines.find(line=>line.id===issueToken);
  function returnToPreview() {
    setIssueEditor(undefined);
    setEditingIssues(undefined);
    setCategory("Laptop");
    setLaptopResultsOpen(true);
    requestAnimationFrame(()=>{
      const searchInput=laptopLookup.current?.querySelector("input");
      searchInput?.focus();
      searchInput?.select();
    });
  }
  const removeLine=(line:Line)=>{
    setItems(current=>current.filter(item=>item!==line));
    if(issueEditor?.token===line.id)setIssueEditor(undefined);
  };
  const total=items.reduce((sum,line)=>sum+line.quantity,0);

  function addTokens(value:string){
    const tokens=value.split(/[,\n]+/).map((token)=>token.trim()).filter(Boolean);
    const single=tokens.length===1?laptopMap.get(tokens[0].toLowerCase()):undefined;
    if(single&&!addedTokens.has(single.token.toLowerCase())&&items.length<100&&(service||purpose==="Stock Move")){
      setIssueEditor(current=>current?.editing?current:{token:single.token,editing:true});
    }
    setItems((current)=>{
      const selected=new Set(current.filter((line)=>line.kind==="laptop").map((line)=>line.id.toLowerCase()));
      const extra:Line[]=[];
      for(const value of tokens){
        const key=value.toLowerCase();
        if(selected.has(key))continue;
        selected.add(key);
        extra.push({kind:"laptop",id:laptopMap.get(key)?.token??value,quantity:1});
      }
      return [...current,...extra].slice(0,100);
    });
  }

  return <form onSubmit={(event)=>{
    event.preventDefault();
    if(!ready||pending||draftPending||!confirmAdminAction(local ? `mark ${total} ${total===1?"laptop":"laptops"} for service at ${storeLabel(source)}` : `move ${total} ${total===1?"unit":"units"} to ${storeLabel(target)}`))return;
    const form=new FormData();
    form.set("transfer",JSON.stringify({request,purpose,date,source,destination:target,items,issuesByToken:true,sentThrough,carrier,...(outside?{outsideDestination,outsidePurpose}:{})}));
    startTransition(()=>action(form));
  }}>
    {!initialPurpose&&<section className="admin-card">
      <h2>Move Type</h2>
      <div className="admin-stock-categories">{purposes.map((name)=><button type="button" key={name} aria-pressed={purpose===name} onClick={()=>{
        if(purpose===name)return;
        setPurpose(name);setItems([]);setSearch("");setLaptopResultsOpen(false);setFaulty(false);setCategory(name==="Stock Move"?"":"Laptop");setIssueEditor(undefined);setDestination("");setOutsideDestination("");setOutsidePurpose("");
      }}><StoreIcon name={name==="Stock Move"?"transfer":"tools"}/>{purposeLabels[name]||name}</button>)}</div>
    </section>}
    {purpose&&<section className="admin-card">
      <h2>Move Details</h2>
      <div className="admin-stock-fields">
        <DateInput className="admin-field" label="Date" value={date} onDateChange={(date)=>setDate(date)} required />
        <label className="admin-field">From<select value={source} onChange={(event)=>{
          setSource(event.target.value);setItems([]);setIssueEditor(undefined);setSearch("");setLaptopResultsOpen(false);
          if(event.target.value===destination)setDestination("");
        }} required><option value="">Select source</option>{locations.map((place)=><option key={place} value={place}>{storeLabel(place)}</option>)}</select></label>
        <label className="admin-field">To<select value={target} onChange={(event)=>setDestination(serviceMove&&event.target.value===source?"":event.target.value)} required>
          <option value="">Select destination</option>
          {locations.filter(place=>serviceMove?place===source||place==="Other":place!==source)
            .map(place=><option key={place} value={place}>{storeLabel(place)}</option>)}
        </select></label>
        {outside&&<>
          <label className="admin-field">Destination<input value={outsideDestination} maxLength={150} onChange={event=>setOutsideDestination(event.target.value)} required/></label>
          <label className="admin-field">Purpose<input value={outsidePurpose} maxLength={300} onChange={event=>setOutsidePurpose(event.target.value)} required/></label>
        </>}
        {!local&&<>
        <label className="admin-field">Sent Through<select value={sentThrough} onChange={(event)=>setSentThrough(event.target.value)} required>
          <option value="">Select transport</option>{carrierMethods.map((method)=><option key={method} value={method}>{transportMethodLabel(method)}</option>)}
        </select></label>
        <label className="admin-field">Carrier Name<input value={carrier} maxLength={150} onChange={(event)=>setCarrier(event.target.value)} required/></label></>}
      </div>
    </section>}
    {purpose&&readyLocations&&<section className="admin-card">
      <h2>{service?"Select Laptops":"Select Stock"}</h2>
      {!service&&<div className="admin-stock-categories">{categories.map((name)=><button key={name} type="button" aria-pressed={name===category} onClick={()=>{setCategory(name);setSearch("");setLaptopResultsOpen(false);setFaulty(false);}}>{purposeLabels[name]||name}</button>)}</div>}
      {category==="Laptop"?<div ref={laptopLookup} className="admin-transfer-lookup" onBlur={(event)=>{
        if(!event.currentTarget.contains(event.relatedTarget))setLaptopResultsOpen(false);
      }} onKeyDown={(event)=>{
        if(event.key==="Escape"){
          setLaptopResultsOpen(false);
          event.preventDefault();
        }
      }}>
        <label className="admin-field">Find laptops
          <input type="search" value={search} placeholder="Token, serial, model or comma-separated tokens"
            onFocus={()=>setLaptopResultsOpen(true)} onClick={()=>setLaptopResultsOpen(true)}
            onChange={(event)=>{setSearch(event.target.value);setLaptopResultsOpen(true);}}
            onKeyDown={(event)=>{if(event.key==="Enter")event.preventDefault();}}/>
        </label>
        {laptopResultsOpen&&<div className="admin-laptop-search-results">
          {search.includes(",")&&<button type="button" onClick={()=>{addTokens(search);setSearch("");}}>Add by Token</button>}
          {hasAddedMatch&&<p role="status">Already added</p>}
          {addableLaptops.length>0&&<MoveLaptopTable label="Find laptops results">
            {addableLaptops.slice(0,12).map((item)=><tr key={item.token}>
              <td><button type="button" aria-label={`Add token ${item.token}`} disabled={items.length>=100} onClick={()=>{
                laptopLookup.current?.querySelector("input")?.focus();
                addTokens(item.token);
              }}>Add</button></td>
              <td>{item.token}</td>
              {laptopSpecificationCells(item)}
            </tr>)}
          </MoveLaptopTable>}
          {!candidateLaptops.length&&<p role="status">No eligible laptops match at {storeLabel(source)}.</p>}
        </div>}
      </div>:category&&<div className="admin-transfer-lookup">
        <label className="admin-field">Find {category}
          <input value={search} placeholder="Product ID or model" onChange={(event)=>setSearch(event.target.value)}/>
        </label>
        {canMoveFaultyQuantity(category)&&<label className="admin-field">Stock type<select value={faulty?"Faulty":"Usable"} onChange={(event)=>setFaulty(event.target.value==="Faulty")}><option>Usable</option><option value="Faulty">Service / Faulty</option></select></label>}
        <ul className="admin-stock-categories">
          {candidateProducts.slice(0,12).map((item)=><li key={item.id}><button type="button" disabled={items.length>=100}
            onClick={()=>setItems((current)=>[...current,{kind:"quantity",id:item.id,quantity:1,faulty,issues:faulty||item.serviceHold?item.issues:undefined}])}>{item.name} · {(faulty?item.faulty:item.balances)[source]} available</button></li>)}
        </ul>
        {!candidateProducts.length&&<p role="status">No eligible stock matches this search at {storeLabel(source)}.</p>}
      </div>}
      {laptopLines.length>0&&<div className="admin-added-laptops"><h3>Added laptops</h3><MoveLaptopTable label="Added laptops">
          {laptopLines.map((line)=>{
            const laptop=laptopMap.get(line.id.toLowerCase());
            const failure=error(line);
            return <tr key={line.id}>
              <td><button type="button" className="admin-stock-delete-button" aria-label={`Remove token ${line.id}`} onClick={()=>removeLine(line)}>Remove</button></td>
              <td>{line.id}
                {failure&&<p role="alert">{failure}</p>}
              </td>
              {laptopSpecificationCells(laptop,<div>
                {!serviceLines.includes(line)&&!!line.issues?.length&&<small>Service on move</small>}
                <button type="button" disabled={Boolean(issueEditor?.editing&&issueEditor.token!==line.id)}
                  onClick={()=>setIssueEditor({token:line.id,editing:false})}>
                  View issues
                </button>
              </div>)}
            </tr>;
          })}
      </MoveLaptopTable></div>}
      {productLines.length>0&&<div className="admin-stock-table admin-move-product-preview">
        <WorkspaceTable><thead><tr>{["Product ID","Item & specifications","Stock type","Quantity","Issues / Remarks","Actions"].map((name)=><th key={name} scope="col">{name}</th>)}</tr></thead>
          <tbody>{productLines.map((line)=>{
            const failure=error(line);
            const product=productMap.get(line.id);
            return <tr key={`${line.id}:${line.faulty}`}>
              <td>{line.id}</td><td><ProductDetails product={product}/>
              {failure&&<p role="alert">{failure}</p>}</td>
              <td>{line.faulty?"Service / Faulty":product?.serviceHold?"Service":"Usable"}</td>
              <td><input aria-label={`Quantity for ${line.id}`} type="number" min={1} max={10000} value={line.quantity||""}
                onChange={(event)=>{const quantity=Number(event.target.value);setItems((current)=>current.map((item)=>item===line?{...item,quantity}:item));}}/></td>
              <td>{(line.faulty||product?.serviceHold)&&<textarea aria-label={`Service issues for ${line.id}`}
                placeholder="One issue per line" rows={3} maxLength={3020} value={line.issues?.join("\n")??""}
                onChange={event=>{const issues=event.target.value.split("\n");
                  setItems(current=>current.map(item=>item===line?{...item,issues}:item));}}/>}
                <textarea aria-label={`Remarks for ${line.id}`}
                placeholder="Optional remarks" rows={2} maxLength={1000} value={line.remarks ?? ""}
                onChange={event=>{const remarks=event.target.value;
                  setItems(current=>current.map(item=>item===line?{...item,remarks}:item));}}/></td>
              <td><button type="button" onClick={()=>removeLine(line)}>Remove</button></td>
            </tr>;
          })}</tbody>
        </WorkspaceTable>
      </div>}
    </section>}
    {editingLine&&readyLocations&&<section ref={issuePanel} tabIndex={-1} className="admin-card" aria-label={`Issues for token ${editingLine.id}`}>
      <h2>Token {editingLine.id} · {[laptopMap.get(editingLine.id.toLowerCase())?.brand,laptopMap.get(editingLine.id.toLowerCase())?.model].filter(Boolean).join(" ")}</h2>
      {issueEditor?.editing?<TokenIssueEditor key={editingLine.id} initial={editingIssues?.token===editingLine.id?editingIssues.values:editingLine.issues}
        onChange={values=>setEditingIssues({token:editingLine.id,values})}
        suggestions={issueLookup?.key===issueLookupKey?issueLookup.matches.filter(match=>match.tokens.includes(editingLine.id)):[]}
        onCancel={returnToPreview} onConfirm={issues=>{
          setItems(current=>current.map(line=>line===editingLine?{...line,issues}:line));
          returnToPreview();
        }}/>:<>
          {editingLine.issues?.length?<ul>{editingLine.issues.map((issue,index)=><li key={index}>{issue}</li>)}</ul>
            :<p>No issues entered.</p>}
          <div className="admin-receipt-actions">
            <button type="button" onClick={()=>setIssueEditor({token:editingLine.id,editing:true})}>{editingLine.issues?.length?"Edit issues":"Add issues"}</button>
            <button type="button" onClick={returnToPreview}>Close</button>
          </div>
        </>}
    </section>}
    {items.length>0&&readyLocations&&<div className="admin-receipt-actions">
      <strong>{total} {total===1?"unit":"units"} · {local ? storeLabel(source) : `${storeLabel(source)} → ${storeLabel(target)}`}</strong>
      {serviceLines.some(line=>!line.issues?.length)&&<span>Confirm issues for each service laptop before moving stock.</span>}
      <button className="admin-primary" disabled={!ready||pending||draftPending}>{pending?"Moving…":`Confirm ${purpose}`}</button>
    </div>}
    {purpose&&<div className="admin-receipt-actions">
      <button type="button" disabled={pending||draftPending} onClick={()=>startDraft(async()=>{
        setDraftResult(await saveMoveDraft(initialPurpose??"",draftData));
      })}>{draftPending?"Saving draft…":"Save Draft"}</button>
      {draftResult?.saved&&<span role="status">Draft saved.</span>}
      {draftResult?.error&&<span role="alert">{draftResult.error}</span>}
    </div>}
    {result.error&&<p role="alert">{result.error}</p>}
  </form>;
}


function TokenIssueEditor({initial,suggestions,onCancel,onConfirm,onChange}:{
  initial?:string[];suggestions:Awaited<ReturnType<typeof findMoveIssueSuggestions>>;onCancel:()=>void;onConfirm:(issues:string[])=>void;onChange:(issues:string[])=>void;
}) {
  const [draft,setDraft]=useState(initial ?? [""]);
  return <>
    <TransferIssues initial={initial} suggestions={suggestions} onChange={issues=>{setDraft(issues);onChange(issues);}}/>
    <div className="admin-receipt-actions">
      <button type="button" className="admin-primary" disabled={!draft.every(issue=>issue.trim())}
        onClick={()=>onConfirm(draft.map(issue=>issue.trim()))}>Confirm issues</button>
      <button type="button" onClick={onCancel}>Cancel</button>
    </div>
  </>;
}
