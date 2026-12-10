"use client";

import { WorkspaceTable } from "@/app/admin/workspace-table";
import { DateInput } from "@/app/components/date-input";
import { startTransition, useActionState, useState } from "react";
import { confirmAdminAction } from "@/app/admin/confirm-form";
import { StoreIcon } from "../../../store-icon";
import { TransferIssues } from "../transfer-issues";
import { submitTransfer } from "./actions";

type Laptop = { token:string;serial:string;status:string;location:string;brand:string;model:string;processor:string;ram:string;ssd:string;condition:string };
type Product = {id:string;name:string;category:string;balances:Record<string,number>;faulty:Record<string,number>;specifications:Record<string,string>};
type Line = {kind:"laptop"|"quantity";id:string;quantity:number;faulty?:boolean};
type Props = {request:string;date:string;source:string;initialPurpose?:string;initialToken?:string;locations:string[];purposes:string[];purposeLabels:Record<string,string>;carrierMethods:string[];laptops:Laptop[];products:Product[]};

function storeLabel(store:string) {
  return store==="Bangalore store" ? "BLR Store" : store==="Chennai store" ? "Chennai Store" : store;
}

export function TransferForm({request,date:today,source:defaultSource,initialPurpose,initialToken,locations,purposes,purposeLabels,carrierMethods,laptops,products}:Props){
  const [purpose,setPurpose]=useState(initialPurpose??"");
  const [date,setDate]=useState(today);
  const [source,setSource]=useState(defaultSource);
  const [destination,setDestination]=useState("");
  const [category,setCategory]=useState(initialToken||initialPurpose==="Service Move"||initialPurpose==="Service Stock Move"?"Laptop":"");
  const [search,setSearch]=useState("");
  const [faulty,setFaulty]=useState(false);
  const [items,setItems]=useState<Line[]>(initialToken?[{kind:"laptop",id:initialToken,quantity:1}]:[]);
  const [issues,setIssues]=useState([""]);
  const [sentThrough,setSentThrough]=useState("");
  const [carrier,setCarrier]=useState("");
  const [result,action,pending]=useActionState(submitTransfer,{});
  const local=purpose==="Service Move";
  const service=local || purpose==="Service Stock Move";
  const target=local?source:destination;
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
    const enabled = service ? ["On hand","Service","Inspection Pending","Pending QC","Unverified","Outside Service"].includes(laptop.status)
      : laptop.status==="On hand"&&["Excellent","Good","Fair"].includes(laptop.condition);
    return enabled?"":`Unavailable (${laptop.status||"status unverified"}).`;
  }

  const candidateLaptops=laptops.filter((item)=>item.location===source && !items.some((line)=>line.kind==="laptop"&&line.id===item.token) &&
    !error({kind:"laptop",id:item.token,quantity:1}) && [item.token,item.serial,item.brand,item.model,item.processor].some((value)=>value.toLowerCase().includes(term)));
  const candidateProducts=products.filter((item)=>item.category===category && ((faulty?item.faulty:item.balances)[source]??0)>0 &&
    [item.id,item.name,...Object.values(item.specifications)].some((value)=>value.toLowerCase().includes(term)) &&
    !items.some((line)=>line.kind==="quantity"&&line.id===item.id&&Boolean(line.faulty)===faulty));
  const ready=purpose&&date&&readyLocations&&items.length>0&&!items.some(error)&&(local||Boolean(sentThrough&&carrier.trim()))&&(!service||issues.every((issue)=>issue.trim()));
  const total=items.reduce((sum,line)=>sum+line.quantity,0);

  function addTokens(value:string){
    const tokens=value.split(/[,\n]+/).map((token)=>token.trim()).filter(Boolean);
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
    setSearch("");
  }

  return <form onSubmit={(event)=>{
    event.preventDefault();
    if(!ready||pending||!confirmAdminAction(local ? `mark ${total} ${total===1?"laptop":"laptops"} for service at ${storeLabel(source)}` : `move ${total} ${total===1?"unit":"units"} to ${storeLabel(target)}`))return;
    const form=new FormData();
    form.set("transfer",JSON.stringify({request,purpose,date,source,destination:target,items,issues,sentThrough,carrier}));
    startTransition(()=>action(form));
  }}>
    {!initialPurpose&&<section className="admin-card">
      <h2>Move Type</h2>
      <div className="admin-stock-categories">{purposes.map((name)=><button type="button" key={name} aria-pressed={purpose===name} onClick={()=>{
        if(purpose===name)return;
        setPurpose(name);setItems([]);setSearch("");setFaulty(false);setCategory(name==="Stock Move"?"":"Laptop");setIssues([""]);setDestination("");
      }}><StoreIcon name={name==="Stock Move"?"transfer":"tools"}/>{purposeLabels[name]||name}</button>)}</div>
    </section>}
    {purpose&&<section className="admin-card">
      <h2>Move Details</h2>
      <div className="admin-stock-fields">
        <DateInput className="admin-field" label="Date" value={date} onDateChange={(date)=>setDate(date)} required />
        <label className="admin-field">{local?"Current location":"From"}<select value={source} onChange={(event)=>{
          setSource(event.target.value);setItems([]);setSearch("");
          if(event.target.value===destination)setDestination("");
        }} required><option value="">Select source</option>{locations.map((place)=><option key={place} value={place}>{storeLabel(place)}</option>)}</select></label>
        {!local && <><label className="admin-field">To<select value={destination} onChange={(event)=>setDestination(event.target.value)} required>
          <option value="">Select destination</option>{locations.filter((place)=>place!==source).map((place)=><option key={place} value={place}>{storeLabel(place)}</option>)}
        </select></label>
        <label className="admin-field">Sent Through<select value={sentThrough} onChange={(event)=>setSentThrough(event.target.value)} required>
          <option value="">Select transport</option>{carrierMethods.map((method)=><option key={method}>{method}</option>)}
        </select></label>
        <label className="admin-field">Carrier Name<input value={carrier} maxLength={150} onChange={(event)=>setCarrier(event.target.value)} required/></label></>}
      </div>
      {service&&<TransferIssues key={purpose} onChange={setIssues}/>}
    </section>}
    {purpose&&readyLocations&&<section className="admin-card">
      <h2>{service?"Select Laptops":"Select Stock"}</h2>
      {!service&&<div className="admin-stock-categories">{categories.map((name)=><button key={name} type="button" aria-pressed={name===category} onClick={()=>{setCategory(name);setSearch("");setFaulty(false);}}>{purposeLabels[name]||name}</button>)}</div>}
      {category&&<div className="admin-transfer-lookup">
        <label className="admin-field">Find {category==="Laptop"?"laptops":category}
          <input value={search} placeholder={category==="Laptop"?"Token, serial, model or comma-separated tokens":"Product ID or model"} onChange={(event)=>setSearch(event.target.value)}/>
        </label>
        {category==="Laptop"&&search.trim()&&<div><button type="button" onClick={()=>addTokens(search)}>Add by Token</button></div>}
        {["RAM","SSD","Spare Parts"].includes(category)&&<label className="admin-field">Stock type<select value={faulty?"Faulty":"Usable"} onChange={(event)=>setFaulty(event.target.value==="Faulty")}><option>Usable</option><option>Faulty</option></select></label>}
        <ul className="admin-stock-categories">{category==="Laptop"
          ? candidateLaptops.slice(0,12).map((item)=><li key={item.token}><button type="button" onClick={()=>addTokens(item.token)}>{item.brand} {item.model} · {item.token}</button></li>)
          : candidateProducts.slice(0,12).map((item)=><li key={item.id}><button type="button" disabled={items.length>=100}
            onClick={()=>setItems((current)=>[...current,{kind:"quantity",id:item.id,quantity:1,faulty}])}>{item.name} · {(faulty?item.faulty:item.balances)[source]} available</button></li>)}</ul>
        {!(category==="Laptop"?candidateLaptops.length:candidateProducts.length)&&<p>No eligible stock matches this search at {storeLabel(source)}.</p>}
      </div>}
      {items.length>0&&<div className="admin-stock-table">
        <WorkspaceTable><thead><tr>{["Token / Product","Model / configuration","Stock type","Quantity","Actions"].map((name)=><th key={name} scope="col">{name}</th>)}</tr></thead>
          <tbody>{items.map((line,index)=>{
            const laptop=line.kind==="laptop"?laptopMap.get(line.id.toLowerCase()):undefined;
            const product=line.kind==="quantity"?productMap.get(line.id):undefined;
            const failure=error(line);
            return <tr key={`${line.kind}:${line.id}:${line.faulty}`}>
              <td>{line.id}</td><td>{laptop?[laptop.brand,laptop.model,laptop.processor,laptop.ram,laptop.ssd].filter(Boolean).join(" · "):product?.name??"—"}
              {failure&&<p role="alert">{failure}</p>}</td>
              <td>{laptop?.condition||(line.faulty?"Faulty":"Usable")}</td>
              <td>{line.kind==="laptop"?1:<input aria-label={`Quantity for ${line.id}`} type="number" min={1} max={10000} value={line.quantity||""}
                onChange={(event)=>{const quantity=Number(event.target.value);setItems((current)=>current.map((item,position)=>position===index?{...item,quantity}:item));}}/>}</td>
              <td><button type="button" onClick={()=>setItems((current)=>current.filter((_,position)=>position!==index))}>Remove</button></td>
            </tr>;
          })}</tbody>
        </WorkspaceTable>
      </div>}
    </section>}
    {items.length>0&&readyLocations&&<div className="admin-receipt-actions">
      <strong>{total} {total===1?"unit":"units"} · {local ? storeLabel(source) : `${storeLabel(source)} → ${storeLabel(target)}`}</strong>
      <button className="admin-primary" disabled={!ready||pending}>{pending?"Moving…":`Confirm ${purpose}`}</button>
    </div>}
    {result.error&&<p role="alert">{result.error}</p>}
  </form>;
}
