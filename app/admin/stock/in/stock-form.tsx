"use client";
import { isRupeeField } from "@/lib/amount-format";
import { AmountInput } from "@/app/components/amount-input";

import { laptopTokenError,parseLaptopTokenRange,planLaptopTokens } from "@/lib/laptop-token-plan.mjs";
import { processorBrand,processorGeneration } from "@/lib/processor-generation.mjs";
import { useUnsavedEntry } from "@/app/admin/unsaved-entry";

import { WhatsAppShare } from "@/app/admin/components/whatsapp-share";
import { WorkspaceTable } from "@/app/admin/workspace-table";
import { displayDate } from "@/lib/date-format";
import { DateInput } from "@/app/components/date-input";
import Link from "next/link";
import { startTransition, useActionState, useEffect, useRef, useState } from "react";
import { confirmAdminAction } from "@/app/admin/confirm-form";
import { StoreIcon } from "../../../store-icon";
import type { FieldLayout } from "../../administration/general/category-drawer";
import { confirmStockIn, type StockResult } from "./actions";

type Values = Record<string, string>;
type Product = { id: string; category: string; name: string; specifications: Values; balances: Record<string, number>; faulty: Record<string, number> };

const categoryIcons = { Laptop: "laptop", Monitor: "monitor", CPU: "specs", RAM: "memory", SSD: "box" } as const;
const laptopIdentityFields = ["brand", "series", "model", "variant", "processor", "processorBrand"];
const stockOptionKey = (value: string | undefined) => (value ?? "").trim().toLowerCase();

function configurationSearchKey(value: string) {
  return value.toLowerCase().replace(/[″“”'"]/g,"").replace(/[^a-z0-9]+/g," ").trim();
}

function matchesConfigurationSearch(query: string, ...values: string[]) {
  const search=configurationSearchKey(query);
  const text=configurationSearchKey(values.join(" "));
  return search.split(" ").every(term=>text.includes(term))||
    text.replaceAll(" ","").includes(search.replaceAll(" ",""));
}

function matchesConfiguration(configuration: Values, values: Values, fields: string[]) {
  return fields.every((field) => (field==="processor"&&Boolean(stockOptionKey(values.variant))) ||
    !stockOptionKey(values[field]) || stockOptionKey(configuration[field])===stockOptionKey(values[field]));
}
const yesNo = ["YES", "NO"];
const laptopSelectOptions: Record<string, string[]> = {
  processorBrand: ["AMD", "Intel"],
  ram: ["8GB DDR4", "16GB DDR4", "32GB DDR4", "8GB DDR5", "16GB DDR5"],
  ramUpgrade: yesNo,
  ssd: ["256 GB", "512 GB"],
  screen: ["13.3", "14"],
  resolution: ["1920 X 1080", "1920 X 1200"],
  touch: yesNo,
  backlight: yesNo,
};
const laptopSelectLabels: Record<string, string> = {touch:"Touch",backlight:"Keyboard Backlight"};

function laptopSelectValue(key: string, label: string) {
  if (key === "screen") return `${label}"`;
  if (key === "resolution") return label.replaceAll(" ", "").toLowerCase();
  if (key === "ssd") return label.replaceAll(" ", "");
  return label;
}

const componentOptions: Record<string, string[]> = {
  "RAM Type": ["DDR3", "DDR4", "DDR5"],
  "SSD Type": ["SATA", "NVMe"],
};

function locationLabel(location: string) {
  return location === "Bangalore store" ? "BLR Store" : location === "Chennai store" ? "Chennai Store" : location;
}

function ConfigurationSearch({label,query,onChange,options,onSelect,onClear}:{
  label:string;query:string;onChange:(query:string)=>void;
  options:{id:string;name:string;details:string}[];onSelect:(id:string)=>void;onClear?:()=>void;
}) {
  const [open,setOpen]=useState(false);
  const search=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    if(!open)return;
    const close=(event:PointerEvent)=>{
      if(event.target instanceof Node&&!search.current?.contains(event.target))setOpen(false);
    };
    document.addEventListener("pointerdown",close);
    return ()=>document.removeEventListener("pointerdown",close);
  },[open]);
  return <div ref={search} className="admin-receipt-wide stock-configuration-search" onBlur={(event)=>{
    if(!event.currentTarget.contains(event.relatedTarget))setOpen(false);
  }}>
    <div className="stock-configuration-controls">
      <div className="admin-field"><span>{label}</span>
        <input aria-label={label} type="search" value={query} placeholder="Search by model or specification" autoComplete="off"
          onFocus={()=>setOpen(true)} onChange={(event)=>{onChange(event.target.value);setOpen(true);}}
          onKeyDown={(event)=>{
            if(event.key==="Escape"){setOpen(false);return;}
            if(event.key!=="Enter")return;
            event.preventDefault();
            if(open&&options.length===1){onSelect(options[0].id);setOpen(false);}
          }}/>
      </div>
      {onClear&&<button type="button" onClick={()=>{onClear();setOpen(false);}}>Enter manually</button>}
    </div>
    {open&&query.trim()&&(options.length?<ul className="stock-configuration-results" aria-label={label+" matches"}>
      {options.slice(0,24).map(({id,name,details})=><li key={id}>
        <button type="button" onClick={()=>{onSelect(id);setOpen(false);}}>
          <strong>{name}</strong>{details&&<span>{details}</span>}
        </button>
      </li>)}
    </ul>:<p role="status">No matching configuration. You can enter the specifications below.</p>)}
  </div>;
}

function savedTokenRange(fields:URLSearchParams) {
  return fields.get("tokenRange") ?? [fields.get("tokenRangeFrom"),fields.get("tokenRangeTo")].filter(Boolean).join(" To ");
}

export function StockForm({ canConfirm,request, date, locations, nextToken, laptopFields, quantityFields, products, configurations, initial, customCategories, fieldLayouts, accounts, masterSpecifications, productConditions, conditionLabels,qcChecklists }: {
  masterSpecifications:Record<string,string[]>;productConditions:string[];conditionLabels:Record<string,string>;qcChecklists:Record<string,{id:string;label:string;required:boolean}[]>;
  canConfirm:boolean; accounts:{id:number;name:string;location:string;shared:boolean}[];
  request: string; initial: [string, string][]; date: string; locations: string[]; nextToken: number; laptopFields: [string, string][];
  quantityFields: Record<string, string[]>; fieldLayouts: Record<string, FieldLayout>; customCategories: { name: string; icon: string; conditions: string[];
    fields: { label: string; type: string; required: boolean; options: string[] }[] }[]; products: Product[]; configurations: Values[];
}) {
  const [result, confirm, pending] = useActionState(confirmStockIn, {} as StockResult);
  const markUnsaved=useUnsavedEntry(result.saved||result.reference&&!result.error?result:undefined);
  const [receiptRequest]=useState(request);
  const [modelDefaults,setModelDefaults]=useState(initial);
  const defaults = new URLSearchParams(modelDefaults);
  const [queuedModels,setQueuedModels]=useState<[string,string][][]>(()=>{
    const saved=new URLSearchParams(initial).get("additionalModels");
    return saved?JSON.parse(saved):[];
  });
  const [modelVersion,setModelVersion]=useState(0);
  const [category, setCategory] = useState(defaults.get("category") ?? "");
  const [values, setValues] = useState<Values>(() => Object.fromEntries([...new Set(initial.map(([key]) => key))].map((key) => [key, defaults.getAll(key).join(", ")])));
  const [receivedOn, setDate] = useState(defaults.get("date") ?? date);
  const [location, setLocation] = useState(defaults.get("location") ?? locations[0]);
  const [quantity, setQuantity] = useState(defaults.get("quantity") ?? "1");
  const [condition, setCondition] = useState(defaults.get("condition") ?? "");
  const serviceCondition=(conditionLabels[condition]||condition)==="Service";
  const [configurationSearch,setConfigurationSearch]=useState("");
  const [productId, setProduct] = useState(defaults.get("product") ?? "");
  const [tokenRange,setTokenRange]=useState(()=>savedTokenRange(defaults));
  const [unitTokens,setUnitTokens] = useState<string[]>(() => defaults.getAll("unitToken"));
  const [serials, setSerials] = useState<string[]>(() => defaults.getAll("unitSerial"));
  const [bulk, setBulk] = useState(defaults.get("bulk") ?? "");
  const [paid,setPaid]=useState(defaults.get("recordPurchasePayment")==="yes");
  const [qc, setQc] = useState(defaults.get("qc") === "on");
  const definition = customCategories.find((item) => item.name === category);
  const laptop = category === "Laptop";
  const layout = fieldLayouts[category];
  const extraFields = layout?.fields ?? [];
  const memoryPart = category === "RAM" || category === "SSD";
  const component = memoryPart || category === "Spare Parts";
  const number = Number(quantity);
  const validQuantity = Number.isInteger(number) && number > 0 && number <= (laptop ? 100 : 10000);
  const enteredTokens=laptop&&validQuantity?unitTokens.slice(0,number).map(token=>token.trim()):[];
  const queuedFields=queuedModels.map((model)=>new URLSearchParams(model));
  const reservedTokens=queuedFields.flatMap((model)=>model.getAll("unitToken").map(token=>token.trim())).concat(enteredTokens);
  const tokenError=laptop&&!parseLaptopTokenRange(tokenRange)
    ?"Enter a token number or a range of up to 100, such as 313 To 319."
    :laptopTokenError(reservedTokens);
  const queuedTokenPlans: string[][]=[];
  let nextModelToken=nextToken;
  for(const model of queuedFields){
    const quantity=Number(model.get("quantity"));
    const assigned=Number.isInteger(quantity)&&quantity>=1&&quantity<=100
      ? planLaptopTokens(model.getAll("unitToken").map(token=>token.trim()),quantity,nextModelToken,reservedTokens)
      : [];
    queuedTokenPlans.push(assigned);
    nextModelToken=Math.max(nextModelToken,...assigned.map(token=>Number(token)+1));
  }
  const proposedTokens=laptop&&validQuantity?planLaptopTokens(enteredTokens,number,nextModelToken,reservedTokens):[];
  const selected = products.find((product) => product.id === productId && product.category === category);
  const knownProcessor = laptop && values.variant ? configurations.find((configuration) =>
    configuration.processor && matchesConfiguration(configuration, values, laptopIdentityFields.slice(0,-1)))?.processor : "";
  const inferredProcessor = laptop ? processorGeneration(values.variant ?? "") || knownProcessor || "" : "";
  const generation=values.processor||inferredProcessor;
  const displayedValues = laptop ? { ...values, processor:generation,
    processorBrand:values.processorBrand||processorBrand(generation)||processorBrand(values.variant??"") }
    : selected ? { ...values, ...selected.specifications } : values;
  const quantitySpecs = definition?.fields.map(({ label }) => label) ?? (quantityFields[category] ?? []).filter((field) => !layout?.hidden.includes(field));
  const exactMatch = !laptop && !selected ? products.find((product) => product.category === category && (!definition || product.name.toLowerCase() === (values.productName ?? "").trim().toLowerCase()) &&
    [...(definition ? quantitySpecs : (quantityFields[category] ?? [])).map((label) => [label, layout?.hidden.includes(label) ? "" : values[label]]),
      ...extraFields.map(({ label }) => [label, values[`extra:${label}`]])].filter(([label]) => label !== "Health Percentage")
      .every(([label, value]) => (product.specifications[label] ?? "").trim().toLowerCase() === (value ?? "").trim().toLowerCase())) : undefined;
  const matching = selected ?? exactMatch;
  const categoryProducts=laptop?[]:products.filter(product=>product.category===category);
  const configurationOptions=laptop
    ? configurations.flatMap((item,index)=>{
      const name=[item.brand,item.series,item.model].filter(Boolean).join(" ");
      const details=[item.variant||item.processor,item.ram,item.ssd,item.screen,item.resolution,
        item.touch&&`Touch: ${item.touch}`,item.graphics].filter(Boolean).join(" · ");
      return matchesConfigurationSearch(configurationSearch,name,details)?
        [{id:String(index),name,details}]:[];
    })
    : categoryProducts.flatMap(product=>{
      const {specifications:specs}=product;
      const details=[product.id,...Object.values(specs).filter(Boolean)].join(" · ");
      return matchesConfigurationSearch(configurationSearch,product.name,product.category,details)?
        [{id:product.id,name:product.name,details}]:[];
    });

  function selectConfiguration(id:string) {
    if(laptop){
      const item=configurations[Number(id)];
      if(!item)return;
      setValues((previous)=>({
        ...previous,...item,
        processor:processorGeneration(item.variant??"")||item.processor,
        processorBrand:processorBrand(item.variant??"")||processorBrand(item.processor??"")||item.processorBrand,
        "Offer Price":item["Offer Price"]||"NONE",
        "Final Price":item["Final Price"]||"NONE",
      }));
      setConfigurationSearch([item.brand,item.series,item.model].filter(Boolean).join(" "));
    }else{
      const product=categoryProducts.find(item=>item.id===id);
      if(!product)return;
      setProduct(id);
      setValues(previous=>({...previous,"Offer Price":product.specifications["Offer Price"]||"NONE",
        "Final Price":product.specifications["Final Price"]||"NONE"}));
      setConfigurationSearch(product.name);
    }
    markUnsaved();
  }

  const ready = validQuantity && receivedOn && (laptop
    ? values.brand?.trim() && values.model?.trim() && values.variant?.trim()
    : selected || (definition ? values.productName?.trim() && definition.fields.every((field) => !field.required || values[field.label]?.trim()) : category==="Toys" ? values.Model?.trim() && values["Toy Category"]?.trim() : memoryPart ? values.Capacity?.trim() && values["Form Factor"]?.trim() && values[category === "RAM" ? "RAM Type" : "SSD Type"]?.trim() : values.Brand?.trim() && values.Model?.trim()));
  const trimmedSerials = serials.slice(0, number).map((serial) => serial.trim()).filter(Boolean);
  const validSerials = !laptop || (
    serials.slice(number).every((serial) => !serial.trim()) &&
    new Set(trimmedSerials.map((serial) => serial.toLowerCase())).size === trimmedSerials.length &&
    trimmedSerials.every((serial) => serial !== "-" && serial.length <= 80) &&
    (serviceCondition || (trimmedSerials.length === number && qc))
  );
  const validExtra = extraFields.every(({ label, required }) => !required || values[`extra:${label}`]?.trim());
  const current = (component && condition !== "Usable" ? matching?.faulty[location] : matching?.balances[location]) ?? 0;
  const workflow = laptop && serviceCondition ? "QC Pending" : laptop ? "On hand" : condition;

  function loadModel(model:[string,string][],shared:[string,string][]) {
    const fields=new URLSearchParams(model);
    setConfigurationSearch("");
    setModelDefaults([...model,...shared]);
    setValues(Object.fromEntries([...new Set(fields.keys())].map(key=>[key,fields.getAll(key).join(", ")])));
    setQuantity(fields.get("quantity")??"1");
    setCondition(fields.get("condition")??productConditions.find(option=>(conditionLabels[option]||option)==="Service")??"");
    setSerials(fields.getAll("unitSerial"));
    setUnitTokens(fields.getAll("unitToken"));
    setTokenRange(savedTokenRange(fields));
    setBulk(fields.get("bulk")??"");
    setQc(fields.get("qc")==="on");
    setModelVersion((previous)=>previous+1);
    markUnsaved();
  }

  function addMore(form:HTMLFormElement) {
    if (!ready || !validSerials || !validExtra || tokenError || !form.reportValidity()) return;
    const entries = Array.from(new FormData(form),([key,value]):[string,string]=>[key,String(value)]);
    const model=entries.filter(([key])=>!["request","date","location","recordPurchasePayment","purchaseAccount","purchaseDate","purchaseAmount","purchasePaymentReference"].includes(key));
    setQueuedModels((previous)=>[...previous,model]);
    loadModel([],entries.filter(([key])=>key.startsWith("purchase")&&key!=="purchaseCost"));
  }

  function changeCategory(next: string) {
    if(next===category)return;
    if(queuedModels.length&&!window.confirm("Discard the added laptop models and change category?"))return;
    setQueuedModels([]);
    setConfigurationSearch("");
    markUnsaved();
    setCategory(next);
    setValues({});
    setCondition(customCategories.find((item) => item.name === next)?.conditions[0] ?? (next === "RAM" || next === "SSD" ? "Usable" : next === "Laptop" ? "Service" : "Good"));
    setProduct("");
    setSerials([]);
    setUnitTokens([]);
    setTokenRange("");
    setBulk("");
    setQc(false);
    if (next === "Laptop") setQuantity((value) => Number(value) > 100 ? "1" : value);
  }

  function laptopOptions(key: string, label: string) {
    const index = laptopIdentityFields.indexOf(key);
    const parents = index < 0 ? laptopIdentityFields : laptopIdentityFields.slice(0, index);
    const filtered = parents.some((parent) => stockOptionKey(values[parent]));
    const known = configurations
      .filter((configuration) => matchesConfiguration(configuration, values, parents))
      .map((configuration) => configuration[key]?.trim());
    const options = [...(filtered ? [] : masterSpecifications[label] ?? []), ...known].filter(Boolean);
    return [...new Map(options.map((option) => [stockOptionKey(option), option])).values()]
      .sort((left,right)=>left.localeCompare(right,"en",{numeric:true}));
  }

  function updateSpecification(key: string, value: string) {
    setValues((previous) => {
      const next = { ...previous, [key]: value };
      if (!laptop || stockOptionKey(previous[key]) === stockOptionKey(value)) return next;
      const index = laptopIdentityFields.indexOf(key);
      if (index < 0) return next;
      const downstream = index < 3
        ? laptopFields.map(([field]) => field).filter((field) => !laptopIdentityFields.slice(0, index + 1).includes(field))
        : laptopIdentityFields.slice(index + 1);
      for (const field of downstream) delete next[field];
      return next;
    });
  }

  function applyTokenRange(value:string) {
    const tokens=parseLaptopTokenRange(value);
    if(!tokens)return;
    setUnitTokens(tokens);
    if(tokens.length)setQuantity(String(tokens.length));
  }

  const quantityField=<div className="admin-field"><span>Quantity</span><input aria-label="Quantity" name="quantity" type="number" value={quantity} onChange={(event) => {setTokenRange("");setQuantity(event.target.value);}} min={1} max={laptop ? 100 : 10000} step={1} required /></div>;
  const priceFields=["Offer Price","Final Price"].map(label=><div className="admin-field" key={label}><span>{label}</span>
    <AmountInput aria-label={label} name={label} value={values[label]??"NONE"} onValueChange={value=>updateSpecification(label,value)} placeholder="NONE" allowNone min={0} max={99999999.99}/>
  </div>);
  const receivedTokens=result.tokens??[];
  const tokenSummary=receivedTokens.length>0
    ? result.first!==undefined&&result.last!==undefined&&result.last-result.first+1===receivedTokens.length&&receivedTokens.length>1
      ? `${result.first}–${result.last}` : receivedTokens.join(", ")
    : String(result.first??"");
  if (result.reference) return <section className="admin-card" role="status">
    <h2>Stock received successfully</h2>
    <p>{result.category} · {result.quantity} received · {locationLabel(result.location ?? "")} · {displayDate(result.date)}</p>
    {result.receiptNumber&&<p><strong>{result.receiptNumber}</strong></p>}
    <p>{result.productId ? `Product ID ${result.productId}` : `Assigned tokens ${tokenSummary}`} · Confirmed</p>
    <div className="admin-pagination">
      <Link href={result.productId ? "/admin/inventory?"+new URLSearchParams({product:result.productId}) :
        result.first&&result.first===result.last?"/admin/inventory?"+new URLSearchParams({token:String(result.first)}):"/admin/inventory"}>View received stock</Link>
      {!result.productId && serviceCondition && <Link href="/admin/inventory?status=qc">View QC Pending</Link>}
      <Link href={result.href??`/admin/stock/in/${result.reference}`}>View or print receipt</Link>
      {result.whatsappMessage && <WhatsAppShare message={result.whatsappMessage}/>}
      <Link href={result.href?result.href+"&edit=1#receipt-editor":`/admin/stock/in/${result.reference}?edit=1#receipt-editor`}>Edit Receipt</Link>
      <Link href={result.href?result.href+"&delete=1#receipt-delete":`/admin/stock/in/${result.reference}?delete=1#receipt-delete`}>Delete Receipt</Link>
      <Link href={`/admin/stock/in?new=${encodeURIComponent(result.reference)}`}>Start New Stock IN</Link>
    </div>
  </section>;

  return <>
    <section className="admin-card">
      <h2>Select Category</h2>
      <div className="admin-stock-categories">
        {["Laptop", ...Object.keys(quantityFields), ...customCategories.map(({ name }) => name)].map((name) => {
          const custom = customCategories.find((item) => item.name === name);
          const icon = categoryIcons[name as keyof typeof categoryIcons] ?? (custom?.icon as "box" | "monitor" | "memory" | "specs" | undefined) ?? "box";
          return <button key={name} type="button" aria-pressed={category === name} disabled={pending} onClick={() => changeCategory(name)}>
            <StoreIcon name={icon} />{name}
          </button>;
        })}
      </div>
    </section>
    {category && <form key={`${category}:${modelVersion}`} onChange={markUnsaved} onSubmit={(event) => {
      event.preventDefault();
      const submitter = (event.nativeEvent as SubmitEvent).submitter;
      const saveDraft = submitter?.getAttribute("value") === "draft";
      if ((!saveDraft && (!ready || !validSerials || !validExtra || tokenError)) || pending) return;
      if (initial.length && !confirmAdminAction(saveDraft ? "save changes to this stock draft" : "post this stock draft")) return;
      const data = new FormData(event.currentTarget);
      if (saveDraft) data.set("intent", "draft");
      if (queuedModels.length) data.set("additionalModels", JSON.stringify(queuedModels));
      if (category === "Laptop" && !ready) {
        for (const token of unitTokens) data.append("unitToken", token ?? "");
        for (const serial of serials) data.append("unitSerial", serial);
      }
      startTransition(() => confirm(data));
    }}>
      <input type="hidden" name="request" value={receiptRequest} />
      <input type="hidden" name="category" value={category} />
      {laptop&&["supplier","reference","purchaseCost"].map(key=>defaults.has(key)?
        <input key={key} type="hidden" name={key} value={defaults.get(key)??""}/>:null)}

      <section className="admin-card">
        <h2>Receiving Details</h2>
        <div className="admin-stock-fields">
          <DateInput passiveLabel className="admin-field" label="Transaction date" name="date" value={receivedOn} onDateChange={(date) => {markUnsaved();setDate(date);}} required />
          <div className="admin-field"><span>Receiving location</span><select aria-label="Receiving location" name="location" value={location} onChange={(event) => setLocation(event.target.value)}>{locations.map((item) => <option key={item} value={item}>{locationLabel(item)}</option>)}</select></div>
          {!laptop&&priceFields}
          {!laptop&&quantityField}
        </div>
      </section>
      <section className="admin-card" id="stock-specifications">
        <h2>{category} Specifications</h2>
        <div className={laptop?"admin-stock-fields stock-laptop-specifications":"admin-stock-fields"}>
          <ConfigurationSearch key={category} label={laptop?"Existing laptop configuration":"Existing product configuration"}
            query={configurationSearch} onChange={setConfigurationSearch} options={configurationOptions} onSelect={selectConfiguration}
            onClear={selected?()=>{setProduct("");setConfigurationSearch("");markUnsaved();}:undefined}/>
          {laptop?<>
            {quantityField}
            <div className="admin-field"><span>Token number</span><input aria-label="Token number" maxLength={32}
              name="tokenRange" value={tokenRange} onChange={(event)=>{
                const value=event.target.value;
                setTokenRange(value);
                if(!value.trim())setUnitTokens([]);
              }}
              onBlur={(event)=>{if(event.target.value.trim())applyTokenRange(event.target.value);}}
              onKeyDown={(event)=>{if(event.key==="Enter"){event.preventDefault();event.currentTarget.blur();}}}
              placeholder="313 or 313 To 319"/></div>
            {tokenError&&<p className="admin-receipt-wide" role="alert">{tokenError}</p>}
          </>:<input type="hidden" name="product" value={productId}/>}
          {definition && !selected && <div className="admin-field"><span>Product name</span><input aria-label="Product name" name="productName" value={values.productName ?? ""} onChange={(event) => setValues({ ...values, productName: event.target.value })} maxLength={150} required /></div>}
          {[...(laptop ? laptopFields.filter(([, label]) => !layout?.hidden.includes(label)) : quantitySpecs.map((field) => [field, field])),
            ...extraFields.map(({ label }) => [`extra:${label}`, label])].map(([key, label]) => {
            const laptopChoices = laptop ? laptopSelectOptions[key] : undefined;
            if (laptopChoices) {
              const current = displayedValues[key] ?? "";
              const compare = (value: string) => stockOptionKey(value).replace(/["\s]/g, "").replaceAll("×","x");
              const options = laptopChoices.map((name) => ({name,value:laptopSelectValue(key,name)}));
              const known = options.find((option) => compare(option.value) === compare(current));
              return <div key={key} className="admin-field"><span>{laptopSelectLabels[key] ?? label}</span>
                <select aria-label={laptopSelectLabels[key]??label} name={key} value={known?.value ?? current}
                  onChange={(event) => updateSpecification(key,event.target.value)}>
                  <option value="">Select</option>
                  {current&&!known&&<option value={current}>{current}</option>}
                  {options.map(({name,value}) => <option key={value} value={value}>{name}</option>)}
                </select>
              </div>;
            }
            const componentValues = key === "Form Factor" && memoryPart
              ? (category === "RAM" ? ["Laptop RAM", "Desktop RAM", "SO-DIMM", "DIMM"] : ["M.2", "2.5-inch"])
              : componentOptions[key] ?? [];
            const productOptions = !laptop && !key.startsWith("extra:") ? categoryProducts
              .filter(product=>matchesConfiguration(product.specifications,values,["Brand","Model"].filter(field=>field!==key)))
              .map(product=>product.specifications[label]).filter(Boolean) : [];
            const options = laptop && !key.startsWith("extra:") ? laptopOptions(key, label)
              : [...new Set([...(masterSpecifications[label] ?? []), ...componentValues, ...productOptions])];
            const extra = key.startsWith("extra:");
            const custom = (extra ? extraFields : definition?.fields)?.find((field) => field.label === label);
            if (custom && (!selected || extra) && ["select", "boolean", "multiple"].includes(custom.type)) {
              const multiple = custom.type === "multiple";
              return <div key={key} className="admin-field"><span>{label}</span>
                <select aria-label={label} name={key} required={custom.required} multiple={multiple}
                  defaultValue={multiple ? defaults.getAll(key) : defaults.get(key) ?? ""}
                  onChange={(event) => {
                    const value = [...event.target.selectedOptions].map((option) => option.value).sort().join(", ");
                    setValues((old) => ({ ...old, [key]: value }));
                  }}>
                  {!multiple && <option value="">Select</option>}
                  {(custom.type === "boolean" ? ["Yes", "No"] : custom.options).map((option) => <option key={option}>{option}</option>)}
                </select>
              </div>;
            }
            const caption=key==="variant"?"Exact processor / variant":key==="processor"&&laptop?"Processor generation":label;
            if(custom?.type==="number"&&isRupeeField(label))return <div className="admin-field" key={key}><span>{caption}</span>
              <AmountInput aria-label={caption} name={key} value={displayedValues[key] ?? ""}
                required={custom.required&&(!selected||extra)} readOnly={Boolean(selected&&!extra)}
                onValueChange={value=>updateSpecification(key,value)}/>
            </div>;
            return <div className="admin-field" key={key}><span>{caption}</span>
              <input aria-label={caption} name={key} list={options.length ? `stock-${key.replaceAll(" ", "-")}` : undefined}
                type={key === "Health Percentage" || custom?.type === "number" ? "number" : "text"} min={key === "Health Percentage" ? 0 : undefined} max={key === "Health Percentage" ? 100 : undefined} step={custom?.type === "number" ? "any" : undefined} required={custom?.required && (!selected || extra)} maxLength={150}
                readOnly={Boolean(selected && !extra && key !== "Health Percentage")} value={displayedValues[key] ?? ""}
                onChange={(event) => updateSpecification(key,event.target.value)} />
              {!!options.length && <datalist id={`stock-${key.replaceAll(" ", "-")}`}>{options.map((value) => <option key={value} value={value} />)}</datalist>}
            </div>;
          })}
          {laptop&&priceFields}
          <div className="admin-field"><span>Condition</span><select aria-label="Condition" name="condition" value={condition} onChange={(event) => { setCondition(event.target.value); setQc(false); }}>
            <option value="" disabled>Select condition</option>
            {(definition?.conditions ?? (component ? ["Usable", "Faulty", ...(category === "SSD" ? ["Low Health"] : [])] : productConditions)).map((item) => <option key={item}>{item}</option>)}
          </select></div>
          {laptop && <>
            <div className="admin-receipt-wide stock-laptop-models">
              <div className="stock-bulk-serial-actions">
                <div className="admin-field"><span>Bulk serial numbers</span><textarea aria-label="Bulk serial numbers" name="bulk" value={bulk} placeholder="Separate serials with commas or line breaks" onChange={(event) => {
                  setBulk(event.target.value);
                  setSerials(event.target.value ? event.target.value.split(/[,\n]/).map((serial) => serial.trim()) : []);
                }} /></div>
                <button type="button" disabled={!ready || !validSerials || !validExtra || Boolean(tokenError) || pending}
                  onClick={(event)=>{if(event.currentTarget.form)addMore(event.currentTarget.form);}}>+ Add More</button>
              </div>
              {queuedModels.length>0&&<section className="stock-added-models">
                <h3>Models added</h3>
                <div className="admin-stock-table" role="region" aria-label="Added laptop models" tabIndex={0}><WorkspaceTable compact>
                  <thead><tr>{["Token number","Model","Processor","RAM","SSD","Qty","Actions"].map(label=><th key={label} scope="col">{label}</th>)}</tr></thead>
                  <tbody>{queuedModels.map((model,index)=>{
                    const fields=queuedFields[index];
                    const tokens=queuedTokenPlans[index];
                    const contiguous=tokens.length>1&&tokens.every((token,row)=>Number(token)===Number(tokens[0])+row);
                    return <tr key={index}>
                      <td>{contiguous?`${tokens[0]}–${tokens.at(-1)}`:tokens.join(", ")}</td>
                      <td>{[fields.get("brand"),fields.get("model")].filter(Boolean).join(" ")}</td>
                      <td>{fields.get("variant")||fields.get("processor")||"—"}</td>
                      <td>{fields.get("ram")||"—"}</td>
                      <td>{fields.get("ssd")||"—"}</td>
                      <td>{fields.get("quantity")}</td>
                      <td><div className="admin-receipt-actions stock-added-model-actions">
                        <button type="button" disabled={pending} onClick={(event)=>{
                          if((values.brand||values.model||values.variant)&&!window.confirm("Discard the current model and edit this one?"))return;
                          const form=event.currentTarget.form;
                          const shared=form ? Array.from(new FormData(form),([key,value]):[string,string]=>[key,String(value)])
                            .filter(([key])=>key.startsWith("purchase")&&key!=="purchaseCost") : [];
                          setQueuedModels((previous)=>previous.filter((_,row)=>row!==index));
                          loadModel(model,shared);
                        }}>Edit</button>
                        <button type="button" disabled={pending} onClick={()=>{
                          setQueuedModels((previous)=>previous.filter((_,row)=>row!==index));
                          markUnsaved();
                        }}>Remove</button>
                      </div></td>
                    </tr>;
                  })}</tbody>
                </WorkspaceTable></div>
              </section>}
            </div>
            {serviceCondition && <p className="admin-receipt-wide">Each laptop will be queued for OS Installation and QC.</p>}
            {!serviceCondition && <label className="admin-check admin-receipt-wide">
              <input name="qc" type="checkbox" checked={qc} onChange={(event) => setQc(event.target.checked)} />QC completed and condition verified
            </label>}
          </>}
          {(qc||!laptop&&["Excellent","Good","Fair"].includes(condition))&&qcChecklists[category]?.length>0&&
            <fieldset className="admin-receipt-wide"><legend>QC Checklist</legend>
              {qcChecklists[category].map((item)=><label className="admin-check" key={item.id}>
                <input name={`check:${item.id}`} type="checkbox" value="yes" defaultChecked={defaults.get(`check:${item.id}`)==="yes"} required={item.required}/>{item.label}
              </label>)}
            </fieldset>}
          <div className="admin-field admin-receipt-wide"><span>Remarks</span><textarea aria-label="Remarks" name="remarks" defaultValue={defaults.get("remarks") ?? ""} maxLength={2000} /></div>
        </div>
      </section>
      {ready && <section className="admin-card">
        <h2>Stock Preview</h2>
        <div className="admin-stock-table">
          {laptop ? <WorkspaceTable>
            <thead><tr>{["Token number", "Brand", "Series", "Model", "Processor", "RAM", "SSD", "Condition", "Location", "Unit remarks", "No.", "Serial number"].map((label) => <th key={label} scope="col">{label}</th>)}</tr></thead>
            <tbody>{Array.from({ length: number }, (_, index) => <tr key={index}>
              <td><input aria-label={`Token number for row ${index+1}`} name="unitToken" inputMode="numeric"
                pattern="[1-9][0-9]{0,8}" maxLength={9} placeholder={proposedTokens[index]}
                value={unitTokens[index]??""} onChange={(event)=>{
                  const token=event.target.value;
                  setTokenRange("");
                  setUnitTokens((previous)=>Array.from({length:Math.max(previous.length,index+1)},(_,row)=>
                    row===index?token:previous[row]??""));
                }}/></td>
              {["brand", "series", "model", "variant", "ram", "ssd"].map((key) => <td key={key}>{values[key] || "—"}</td>)}
              <td>{condition}</td>
              <td>{locationLabel(location)}</td>
              <td><input aria-label={`Remarks for row ${index + 1}`} name="unitRemarks" defaultValue={defaults.getAll("unitRemarks")[index] ?? ""} maxLength={2000} /></td>
              <td>{index + 1}</td>
              <td><input aria-label={`Serial number for row ${index + 1}`} name="unitSerial" value={serials[index] ?? ""} maxLength={80} onChange={(event) => {
                const serial = event.target.value;
                setSerials((previous) => Array.from({ length: Math.max(previous.length, index + 1) }, (_, position) => position === index ? serial : previous[position] ?? ""));
              }} /></td>
            </tr>)}</tbody>
          </WorkspaceTable> : <WorkspaceTable>
            <thead><tr>{["Product ID", "Category", "Description", "Current stock", "Incoming", "Updated stock", "Condition", "Location"].map((label) => <th key={label} scope="col">{label}</th>)}</tr></thead>
            <tbody><tr><td>{matching?.id ?? "Assigned on confirmation"}</td><td>{category}</td>
              <td>{matching?.name ?? (definition ? values.productName : memoryPart ? [values.Capacity, values["RAM Type"], values["SSD Type"], values["Form Factor"]].filter(Boolean).join(" ") : values.Model)}</td>
              <td>{current}</td><td>+{number}</td><td>{current + number}</td><td>{condition}</td><td>{locationLabel(location)}</td></tr></tbody>
          </WorkspaceTable>}
        </div>
        <p className="admin-stock-summary">{category} · {receivedOn} · {locationLabel(location)} · {number} units · {workflow}</p>
        {laptop && <p>Enter a token number for any laptop, or leave it blank to assign one automatically.</p>}
        {!validSerials && <p role="status">Check that serials are unique, fit the quantity, and are complete for QC-verified stock.</p>}
        <div className="admin-receipt-actions"><a href="#stock-specifications">Edit Details</a></div>
      </section>}
      {result.error && <p role="alert">{result.error}</p>}
      {result.saved && <p role="status">Draft saved.</p>}
      <div className="admin-receipt-actions">
        <button type="submit" value="draft" formNoValidate disabled={pending}>Save as Draft</button>
        {accounts.length>0&&<label className="admin-check"><input type="checkbox" name="recordPurchasePayment" value="yes" checked={paid} onChange={(event)=>setPaid(event.target.checked)}/>Record supplier payment</label>}
        {paid&&accounts.length>0&&<div className="admin-stock-fields">
          <div className="admin-field"><span>Payment Account</span><select aria-label="Payment Account" name="purchaseAccount" defaultValue={defaults.get("purchaseAccount")??""} required>
            <option value="">Select account</option>
            {accounts.filter((account)=>account.shared||account.location===location).map((account)=><option key={account.id} value={account.id}>{account.name}</option>)}
          </select></div>
          <DateInput passiveLabel className="admin-field" name="purchaseDate" label="Payment Date" defaultValue={defaults.get("purchaseDate")??receivedOn} required/>
          <label className="admin-field">Amount Paid<AmountInput name="purchaseAmount" min=".01" max="99999999.99" defaultValue={defaults.get("purchaseAmount")??""} required/></label>
          <label className="admin-field">Payment Reference<input name="purchasePaymentReference" maxLength={150} defaultValue={defaults.get("purchasePaymentReference")??""}/></label>
        </div>}
        {canConfirm&&<button className="admin-primary" disabled={!ready || !validSerials || !validExtra || Boolean(tokenError) || pending}>{pending ? "Confirming…" : "Confirm Stock IN"}</button>}
      </div>
    </form>}
  </>;
}
