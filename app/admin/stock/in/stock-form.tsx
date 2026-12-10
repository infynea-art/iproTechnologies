"use client";

import { WhatsAppShare } from "@/app/admin/components/whatsapp-share";
import { WorkspaceTable } from "@/app/admin/workspace-table";
import { displayDate } from "@/lib/date-format";
import { DateInput } from "@/app/components/date-input";
import Link from "next/link";
import { startTransition, useActionState, useState } from "react";
import { confirmAdminAction } from "@/app/admin/confirm-form";
import { StoreIcon } from "../../../store-icon";
import type { FieldLayout } from "../../administration/general/category-drawer";
import { confirmStockIn, type StockResult } from "./actions";

type Values = Record<string, string>;
type Product = { id: string; category: string; name: string; specifications: Values; balances: Record<string, number>; faulty: Record<string, number> };

const categoryIcons = { Laptop: "laptop", Monitor: "monitor", CPU: "specs", RAM: "memory", SSD: "box" } as const;
const configurationKeys = ["brand", "series", "model", "processor", "variant"];
const componentOptions: Record<string, string[]> = {
  "RAM Type": ["DDR3", "DDR4", "DDR5"],
  "SSD Type": ["SATA", "NVMe"],
};

function locationLabel(location: string) {
  return location === "Bangalore store" ? "BLR Store" : location === "Chennai store" ? "Chennai Store" : location;
}

export function StockForm({ request, date, locations, nextToken, laptopFields, quantityFields, products, configurations, initial, customCategories, fieldLayouts, accounts, masterSpecifications, productConditions, conditionLabels,qcChecklists }: {
  masterSpecifications:Record<string,string[]>;productConditions:string[];conditionLabels:Record<string,string>;qcChecklists:Record<string,{id:string;label:string;required:boolean}[]>;
  accounts:{id:number;name:string;location:string;shared:boolean}[];
  request: string; initial: [string, string][]; date: string; locations: string[]; nextToken: number; laptopFields: [string, string][];
  quantityFields: Record<string, string[]>; fieldLayouts: Record<string, FieldLayout>; customCategories: { name: string; icon: string; conditions: string[];
    fields: { label: string; type: string; required: boolean; options: string[] }[] }[]; products: Product[]; configurations: Values[];
}) {
  const [result, confirm, pending] = useActionState(confirmStockIn, {} as StockResult);
  const defaults = new URLSearchParams(initial);
  const [category, setCategory] = useState(defaults.get("category") ?? "");
  const [values, setValues] = useState<Values>(() => Object.fromEntries([...new Set(initial.map(([key]) => key))].map((key) => [key, defaults.getAll(key).join(", ")])));
  const [receivedOn, setDate] = useState(defaults.get("date") ?? date);
  const [location, setLocation] = useState(defaults.get("location") ?? locations[0]);
  const [quantity, setQuantity] = useState(defaults.get("quantity") ?? "1");
  const [condition, setCondition] = useState(defaults.get("condition") ?? "");
  const serviceCondition=(conditionLabels[condition]||condition)==="Service";
  const [productId, setProduct] = useState(defaults.get("product") ?? "");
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
  const selected = products.find((product) => product.id === productId && product.category === category);
  const displayedValues = selected ? { ...values, ...selected.specifications } : values;
  const quantitySpecs = definition?.fields.map(({ label }) => label) ?? (quantityFields[category] ?? []).filter((field) => !layout?.hidden.includes(field));
  const exactMatch = !laptop && !selected ? products.find((product) => product.category === category && (!definition || product.name.toLowerCase() === (values.productName ?? "").trim().toLowerCase()) &&
    [...(definition ? quantitySpecs : (quantityFields[category] ?? [])).map((label) => [label, layout?.hidden.includes(label) ? "" : values[label]]),
      ...extraFields.map(({ label }) => [label, values[`extra:${label}`]])].filter(([label]) => label !== "Health Percentage")
      .every(([label, value]) => (product.specifications[label] ?? "").trim().toLowerCase() === (value ?? "").trim().toLowerCase())) : undefined;
  const matching = selected ?? exactMatch;
  const candidates = configurations.filter((config) => configurationKeys.every((key) => !values[key] || config[key] === values[key]));
  const ready = validQuantity && receivedOn && (laptop
    ? values.brand?.trim() && values.model?.trim() && values.variant?.trim()
    : selected || (definition ? values.productName?.trim() && definition.fields.every((field) => !field.required || values[field.label]?.trim()) : memoryPart ? values.Capacity?.trim() && values["Form Factor"]?.trim() && values[category === "RAM" ? "RAM Type" : "SSD Type"]?.trim() : values.Brand?.trim() && values.Model?.trim()));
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

  function changeCategory(next: string) {
    setCategory(next);
    setValues({});
    setCondition(customCategories.find((item) => item.name === next)?.conditions[0] ?? (next === "RAM" || next === "SSD" ? "Usable" : next === "Laptop" ? "Service" : "Good"));
    setProduct("");
    setSerials([]);
    setBulk("");
    setQc(false);
    if (next === "Laptop") setQuantity((value) => Number(value) > 100 ? "1" : value);
  }

  function optionsFor(key: string) {
    const index = configurationKeys.indexOf(key);
    if (index < 0) return [];
    const parents = configurationKeys.slice(0, index);
    return [...new Set(configurations.filter((item) => parents.every((parent) => !values[parent] || values[parent] === item[parent]))
      .map((item) => item[key]).filter(Boolean))].sort();
  }

  if (result.reference) return <section className="admin-card" role="status">
    <h2>Stock received successfully</h2>
    <p>{result.category} · {result.quantity} received · {locationLabel(result.location ?? "")} · {displayDate(result.date)}</p>
    <p><strong>{result.receiptNumber}</strong></p>
    <p>{result.productId ? `Product ID ${result.productId}` : `Assigned tokens ${result.first}${result.last !== result.first ? `–${result.last}` : ""}`} · Confirmed</p>
    <div className="admin-pagination">
      <Link href={result.productId ? "/admin/inventory?"+new URLSearchParams({product:result.productId}) :
        result.first&&result.first===result.last?"/admin/inventory?"+new URLSearchParams({token:String(result.first)}):"/admin/inventory"}>View received stock</Link>
      {!result.productId && serviceCondition && <Link href="/admin/inventory?status=qc">View QC Pending</Link>}
      <Link href={`/admin/stock/in/${result.reference}`}>View or print receipt</Link>
      {result.whatsappMessage && <WhatsAppShare message={result.whatsappMessage}/>}
      <Link href={`/admin/stock/in/${result.reference}?edit=1#receipt-editor`}>Edit Receipt</Link>
      <Link href={`/admin/stock/in/${result.reference}?delete=1#receipt-delete`}>Delete Receipt</Link>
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
    {category && <form key={category} onSubmit={(event) => {
      event.preventDefault();
      const submitter = (event.nativeEvent as SubmitEvent).submitter;
      const saveDraft = submitter?.getAttribute("value") === "draft";
      if ((!saveDraft && (!ready || !validSerials || !validExtra)) || pending) return;
      if (initial.length && !confirmAdminAction(saveDraft ? "save changes to this stock draft" : "post this stock draft")) return;
      const data = new FormData(event.currentTarget);
      if (saveDraft) data.set("intent", "draft");
      if (category === "Laptop" && !ready) {
        for (const serial of serials) data.append("unitSerial", serial);
      }
      startTransition(() => confirm(data));
    }}>
      <input type="hidden" name="request" value={request} />
      <input type="hidden" name="category" value={category} />
      <section className="admin-card">
        <h2>Receiving Details</h2>
        <div className="admin-stock-fields">
          <DateInput className="admin-field" label="Transaction date" name="date" value={receivedOn} onDateChange={(date) => setDate(date)} required />
          <label className="admin-field">Receiving location<select name="location" value={location} onChange={(event) => setLocation(event.target.value)}>{locations.map((item) => <option key={item} value={item}>{locationLabel(item)}</option>)}</select></label>
          <label className="admin-field">Quantity<input name="quantity" type="number" value={quantity} onChange={(event) => setQuantity(event.target.value)} min={1} max={laptop ? 100 : 10000} step={1} required /></label>
        </div>
      </section>
      <section className="admin-card" id="stock-specifications">
        <h2>{category} Specifications</h2>
        <div className="admin-stock-fields">
          {!laptop && <label className="admin-field admin-receipt-wide">Product configuration<select name="product" value={productId} onChange={(event) => setProduct(event.target.value)}>
            <option value="">Enter a configuration</option>
            {products.filter((item) => item.category === category).map((item) => <option key={item.id} value={item.id}>{item.id} · {item.name}</option>)}
          </select></label>}
          {definition && !selected && <label className="admin-field">Product name<input name="productName" value={values.productName ?? ""} onChange={(event) => setValues({ ...values, productName: event.target.value })} maxLength={150} required /></label>}
          {[...(laptop ? laptopFields.filter(([, label]) => !layout?.hidden.includes(label)) : quantitySpecs.map((field) => [field, field])),
            ...extraFields.map(({ label }) => [`extra:${label}`, label])].map(([key, label]) => {
            const existingOptions = laptop ? optionsFor(key)
              : key === "Form Factor" && memoryPart ? (category === "RAM" ? ["Laptop RAM", "Desktop RAM", "SO-DIMM", "DIMM"] : ["M.2", "2.5-inch"])
                : (componentOptions[key] ?? []);
            const options=[...new Set([...(masterSpecifications[label]??[]),...existingOptions])];
            const extra = key.startsWith("extra:");
            const custom = (extra ? extraFields : definition?.fields)?.find((field) => field.label === label);
            if (custom && (!selected || extra) && ["select", "boolean", "multiple"].includes(custom.type)) {
              const multiple = custom.type === "multiple";
              return <label key={key} className="admin-field">{label}
                <select name={key} required={custom.required} multiple={multiple}
                  defaultValue={multiple ? defaults.getAll(key) : defaults.get(key) ?? ""}
                  onChange={(event) => {
                    const value = [...event.target.selectedOptions].map((option) => option.value).sort().join(", ");
                    setValues((old) => ({ ...old, [key]: value }));
                  }}>
                  {!multiple && <option value="">Select</option>}
                  {(custom.type === "boolean" ? ["Yes", "No"] : custom.options).map((option) => <option key={option}>{option}</option>)}
                </select>
              </label>;
            }
            return <label className="admin-field" key={key}>{key === "variant" ? "Exact processor / variant" : key === "processor" && laptop ? "Processor generation" : label}
              <input name={key} list={options.length ? `stock-${key.replaceAll(" ", "-")}` : undefined}
                type={key === "Health Percentage" || custom?.type === "number" ? "number" : "text"} min={key === "Health Percentage" ? 0 : undefined} max={key === "Health Percentage" ? 100 : undefined} step={custom?.type === "number" ? "any" : undefined} required={custom?.required && (!selected || extra)} maxLength={150}
                readOnly={Boolean(selected && !extra && key !== "Health Percentage")} value={displayedValues[key] ?? ""}
                onChange={(event) => {
                  const value = event.target.value;
                  setValues((previous) => ({ ...previous, [key]: value }));
                }} />
              {!!options.length && <datalist id={`stock-${key.replaceAll(" ", "-")}`}>{options.map((value) => <option key={value} value={value} />)}</datalist>}
            </label>;
          })}
          {laptop && values.model && candidates.length > 0 && <label className="admin-field admin-receipt-wide">Existing configuration
            <select value="" onChange={(event) => {
              const selectedConfig = candidates[Number(event.target.value)];
              if (event.target.value !== "" && selectedConfig) setValues((previous) => ({ ...previous, ...selectedConfig }));
            }}>
              <option value="">Autofill specifications</option>
              {candidates.map((item, index) => <option key={index} value={index}>{[item.variant, item.ram, item.ssd, item.graphics].filter(Boolean).join(" · ")}</option>)}
            </select>
          </label>}
          <label className="admin-field">Condition<select name="condition" value={condition} onChange={(event) => { setCondition(event.target.value); setQc(false); }}>
            <option value="" disabled>Select condition</option>
            {(definition?.conditions ?? (component ? ["Usable", "Faulty", ...(category === "SSD" ? ["Low Health"] : [])] : productConditions)).map((item) => <option key={item}>{item}</option>)}
          </select></label>
          {laptop && <>
            <label className="admin-field admin-receipt-wide">Bulk serial numbers<textarea name="bulk" value={bulk} placeholder="Separate serials with commas or line breaks" onChange={(event) => {
              setBulk(event.target.value);
              setSerials(event.target.value ? event.target.value.split(/[,\n]/).map((serial) => serial.trim()) : []);
            }} /></label>
            {serviceCondition && <p className="admin-receipt-wide">Each laptop will be queued for OS Installation and QC.</p>}
            {!serviceCondition && <label className="admin-check admin-receipt-wide">
              <input name="qc" type="checkbox" checked={qc} onChange={(event) => setQc(event.target.checked)} />QC completed and condition verified
            </label>}
            <details className="admin-receipt-wide"><summary>Purchase details</summary><div className="admin-stock-fields">
              <label className="admin-field">Supplier<input name="supplier" defaultValue={defaults.get("supplier") ?? ""} maxLength={150} /></label>
              <label className="admin-field">Purchase reference<input name="reference" defaultValue={defaults.get("reference") ?? ""} maxLength={150} /></label>
              <label className="admin-field">Unit purchase cost (INR)<input name="purchaseCost" defaultValue={defaults.get("purchaseCost") ?? ""} type="number" min="0" max="99999999.99" step=".01" /></label>
            </div></details>
          </>}
          {(qc||!laptop&&["Excellent","Good","Fair"].includes(condition))&&qcChecklists[category]?.length>0&&
            <fieldset className="admin-receipt-wide"><legend>QC Checklist</legend>
              {qcChecklists[category].map((item)=><label className="admin-check" key={item.id}>
                <input name={`check:${item.id}`} type="checkbox" value="yes" defaultChecked={defaults.get(`check:${item.id}`)==="yes"} required={item.required}/>{item.label}
              </label>)}
            </fieldset>}
          <label className="admin-field admin-receipt-wide">Remarks<textarea name="remarks" defaultValue={defaults.get("remarks") ?? ""} maxLength={2000} /></label>
        </div>
      </section>
      {ready && <section className="admin-card">
        <h2>Stock Preview</h2>
        <div className="admin-stock-table">
          {laptop ? <WorkspaceTable>
            <thead><tr>{["Provisional token", "Brand", "Series", "Model", "Processor", "RAM", "SSD", "Condition", "Location", "Unit remarks", "No.", "Serial number"].map((label) => <th key={label} scope="col">{label}</th>)}</tr></thead>
            <tbody>{Array.from({ length: number }, (_, index) => <tr key={index}>
              <td>{nextToken + index}</td>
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
        {laptop && <p>Token numbers are finalized on confirmation.</p>}
        {!validSerials && <p role="status">Check that serials are unique, fit the quantity, and are complete for QC-verified stock.</p>}
        <div className="admin-receipt-actions"><a href="#stock-specifications">Edit Details</a></div>
      </section>}
      {result.error && <p role="alert">{result.error}</p>}
      {result.saved && <p role="status">Draft saved.</p>}
      <div className="admin-receipt-actions">
        <button type="submit" value="draft" formNoValidate disabled={pending}>Save as Draft</button>
        <label className="admin-check"><input type="checkbox" name="recordPurchasePayment" value="yes" checked={paid} onChange={(event)=>setPaid(event.target.checked)}/>Record supplier payment</label>
        {paid&&<div className="admin-stock-fields">
          <label className="admin-field">Payment Account<select name="purchaseAccount" defaultValue={defaults.get("purchaseAccount")??""} required>
            <option value="">Select account</option>
            {accounts.filter((account)=>account.shared||account.location===location).map((account)=><option key={account.id} value={account.id}>{account.name}</option>)}
          </select></label>
          <DateInput className="admin-field" name="purchaseDate" label="Payment Date" defaultValue={defaults.get("purchaseDate")??receivedOn} required/>
          <label className="admin-field">Amount Paid<input name="purchaseAmount" type="number" min=".01" max="99999999.99" step=".01" defaultValue={defaults.get("purchaseAmount")??""} required/></label>
          <label className="admin-field">Payment Reference<input name="purchasePaymentReference" maxLength={150} defaultValue={defaults.get("purchasePaymentReference")??""}/></label>
        </div>}
        <button className="admin-primary" disabled={!ready || !validSerials || !validExtra || pending}>{pending ? "Confirming…" : "Confirm Stock IN"}</button>
      </div>
    </form>}
  </>;
}
