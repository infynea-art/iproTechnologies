"use client";
import { componentCapacity, laptopPartCompatible } from "@/lib/component-capacity.mjs";
import { cardSwipeCharge,isSwipeReceivingAccount } from "@/lib/card-swipe-charge.mjs";
import { AmountInput } from "@/app/components/amount-input";

import { ReceivingAccountOptions } from "../receiving-account-options";

import { replacementReturnStock,salePartSpecifications,saleItemsWithComponentCharges,type SaleComponentChange } from "@/lib/sale-component-changes.mjs";
import { customerReferenceLabel } from "@/lib/customer-reference.mjs";
import { useUnsavedEntry } from "@/app/admin/unsaved-entry";

import { recordHref } from "@/lib/record-display";
import { displayDate } from "@/lib/date-format";
import { DateInput } from "@/app/components/date-input";
import Link from "next/link";
import { startTransition, useActionState, useEffect, useRef, useState } from "react";
import { confirmAdminAction } from "@/app/admin/confirm-form";
import { StoreIcon } from "../../../store-icon";
import { confirmSale, lookupSaleCustomer, lookupSaleLocations } from "./actions";

type Laptop = { token: string; serial: string; fields: Record<string, string | null> };
type Product = { id: string; name: string; category: string; specifications: Record<string, string>; balances: Record<string, number> };
type Account = { id: number; name: string; method: string; location: string; shared?:boolean; allowedLocations?:string[]; requiresRemarks?:boolean };
type Item = { kind: "laptop" | "quantity"; id: string; quantity: number; price: string; installedOn?:string; compatibilityVerified?:boolean; componentChanges?:Partial<Record<"RAM"|"SSD",SaleComponentChange>> };
type Payment = { key: number; originalLine?:number; account: number; method: string; amount: string; date: string; remarks: string };
const formatAmount = (value: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(value / 100);
const paise = (value: string) => /^\d{1,8}(?:\.\d{1,2})?$/.test(value.trim()) ? Math.round(Number(value) * 100) : 0;
const storeLabel = (location: string) => location === "Bangalore store" ? "BLR Store" : location === "Chennai store" ? "Chennai Store" : location;
const suggestedPrice=(value:string|null|undefined)=>{
  const amount=(value ?? "").replace(/[₹,\s]/g,"");
  return paise(amount)>0?amount:"";
};
const priceLabels = ["Offer Price", "Final Price", "Sale Between"] as const;
const excludedSpecs = new Set<string>([...priceLabels, "Remarks", "Token NO.", "Serial Number", "Circle Price", "Circle Final Price"]);

function inventoryPrice(value: string | null | undefined) {
  const recorded = value?.trim();
  if (!recorded || recorded === "-") return "—";
  if (/^\d+(?:\.\d{1,2})?$/.test(recorded)) return formatAmount(Math.round(Number(recorded) * 100));
  return recorded;
}

const none = "__none__";
const customerInitial = { name: "", phone: "", location: "", email: "", reference: "", otherReference: "", bargaining: "", remarks: "" };

type Draft = { date: string; location: string; items: Item[]; payments: Payment[]; customer: typeof customerInitial & { noContact?: boolean;category?:string };
  expectedDate: string; outstandingReason: string; salesperson?:string; b2bContact?:number; b2bNegotiation?:string };

export function SaleForm({ canConfirm,request:initialRequest, date, salesperson:defaultSalesperson, defaultLocation, locations, laptops, products, references, bargainingCategories, methods, accounts, recentAccounts, initial, correction, initialToken, initialProduct, b2bContacts,initialB2B,b2bPrices }: {
  canConfirm:boolean; request: string; date: string; salesperson: string; defaultLocation: string; initialToken?:string; initialProduct?:string; locations: string[];
  b2bContacts:{id:number;name:string;category:string;mobile:string;email:string;address:string}[];initialB2B?:number;
  b2bPrices:{id:string;location:string;kind:string;group:string;rules:{category:string;quantity:number;price:number}[]}[];
  laptops: Record<string, Laptop[]>; products: Product[]; references: string[]; bargainingCategories: string[]; methods: string[]; accounts: Account[]; recentAccounts:Record<string,number[]>; initial?: Draft; correction?:{id:number;version:string};
}) {
  const [request]=useState(initialRequest);
  const [result, confirm, pending] = useActionState(confirmSale, {});
  const [attemptedConfirmation, setAttemptedConfirmation] = useState(false);
  const [invalidField, setInvalidField] = useState(false);
  const [soldOn, setSoldOn] = useState(initial?.date ?? date);
  const [location, setLocation] = useState(initial?.location ?? defaultLocation);
  const [category, setCategory] = useState("");
  const [search, setSearch] = useState("");
  const [stockError, setStockError] = useState("");
  const [items, setItems] = useState<Item[]>(initial?.items ?? (initialToken ? [{kind:"laptop",id:initialToken,quantity:1,price:suggestedPrice(laptops[defaultLocation]?.find(unit=>unit.token===initialToken)?.fields["Offer Price"])}]
    : initialProduct ? [{kind:"quantity",id:initialProduct,quantity:1,price:suggestedPrice(products.find(item=>item.id===initialProduct)?.specifications["Offer Price"])}] : []));
  const chosenContact=b2bContacts.find(row=>row.id===(initial?.b2bContact??initialB2B));
  const [b2bContact,setB2BContact]=useState<number|undefined>(chosenContact?.id);
  const [customerCategory,setCustomerCategory]=useState(chosenContact?.category||(initial?.customer.category==="Company customer"?"Company customer":"Retail"));
  const usesB2BContact=customerCategory==="B2B Dealer"||customerCategory==="B2B Company";
  const [b2bNegotiation,setB2BNegotiation]=useState(initial?.b2bNegotiation||"");
  const [customer, setCustomer] = useState({
    ...customerInitial, ...initial?.customer,
    reference: customerReferenceLabel(initial?.customer.reference ?? ""),
    phone: initial?.customer.noContact && !initial.customer.phone ? none : initial?.customer.phone ?? "",
    ...(!initial&&chosenContact?{name:chosenContact.name,phone:chosenContact.mobile,email:chosenContact.email||none,location:chosenContact.address.slice(0,150),reference:none}:{}),
  });
  const [payments, setPayments] = useState<Payment[]>(() => (initial?.payments ?? []).map((payment) => {
    const method = ["UPI", "Bank Transfer"].includes(payment.method) ? "Bank Accounts" : payment.method;
    const cash = method === "Cash" ? accounts.find((account) => account.method === "Cash" && account.location === initial?.location) : undefined;
    return { ...payment, method, account: cash?.id ?? payment.account };
  }));
  const [salesperson,setSalesperson]=useState(initial?.salesperson??defaultSalesperson);
  const [expectedDate, setExpectedDate] = useState(initial?.expectedDate || initial?.date || date);
  const [outstandingReason, setOutstandingReason] = useState(initial?.outstandingReason ?? "");
  const [matchedCustomer,setMatchedCustomer]=useState<Awaited<ReturnType<typeof lookupSaleCustomer>>[number]>();
  const [lookupName,setLookupName]=useState("");
  const [lookupLocation,setLookupLocation]=useState("");
  const filled=useRef<Partial<typeof customerInitial>>({});
  const matches=useCustomerSuggestions(lookupName,lookupSaleCustomer);
  const locationMatches=useCustomerSuggestions(lookupLocation,lookupSaleLocations);

  function applyCustomer(match: (typeof matches)[number]) {
    const details = {
      phone: match.phone, location: match.location, email: match.email, bargaining: match.bargaining,
      reference: references.includes(match.reference) ? match.reference : match.reference ? "Other" : "",
      otherReference: match.reference && !references.includes(match.reference) ? match.reference : "",
    };
    setMatchedCustomer(match);
    setLookupName("");
    setLookupLocation("");
    setCustomer((current) => {
      const next = { ...current, name:match.name };
      for (const key of Object.keys(details) as (keyof typeof details)[]) {
        if (details[key] && current[key] !== none) {
          next[key] = details[key];
          filled.current[key] = details[key];
        }
      }
      return next;
    });
  }

  const localLaptops = laptops[location] ?? [];
  const [recentChoices,setRecentChoices]=useState(recentAccounts);
  const localAccounts = accounts.filter((account) => (account.location===location||account.shared)&&(!account.allowedLocations?.length||account.allowedLocations.includes(location)));
  const otherAccount=methods.includes("Other")?localAccounts.find(account=>account.requiresRemarks):undefined;
  const term = search.trim().toLowerCase();
  const selectedTokens = new Set(items.filter((item) => item.kind === "laptop").map((item) => item.id));
  const selectedProducts = new Set(items.filter((item) => item.kind === "quantity").map((item) => item.id));
  const visibleLaptops = localLaptops.filter((unit) => !selectedTokens.has(unit.token) &&
    [unit.token, unit.serial, unit.fields.Brand, unit.fields.Series, unit.fields.Model, unit.fields.Processor, unit.fields.Variant, unit.fields.RAM, unit.fields.SSD]
      .some((value) => value?.toLowerCase().includes(term)));
  const visibleProducts = products.filter((product) => product.category === category && (product.balances[location] ?? 0) > 0 &&
    !selectedProducts.has(product.id) && [product.id, product.name, ...Object.values(product.specifications)].some((value) => value.toLowerCase().includes(term)));
  const chargeableItems=saleItemsWithComponentCharges(items);
  const subtotal = chargeableItems.reduce((sum, item) => sum + item.quantity * paise(item.price), 0);
  const received = payments.reduce((sum, payment) => sum + paise(payment.amount), 0);
  const swipeReceived=payments.reduce((sum,payment)=>sum+(payment.method==="Card"&&isSwipeReceivingAccount(
    localAccounts.find(account=>account.id===payment.account))?paise(payment.amount):0),0);
  const swipeCharge=cardSwipeCharge(subtotal,received,swipeReceived);
  const total=subtotal+swipeCharge;
  const outstanding = total - received;
  const priced = items.length > 0 && chargeableItems.every((item) => paise(item.price) > 0 && Number.isInteger(item.quantity) && item.quantity > 0 &&
    (item.kind === "laptop" ? localLaptops.some((unit) => unit.token === item.id)
      : item.quantity <= (products.find((product) => product.id === item.id)?.balances[location] ?? 0)));
  const needsDelayReason = Boolean(expectedDate && expectedDate !== soldOn);
  const validationError =
    !soldOn || !location ? "Enter the sale date and selling location." :
    !items.length ? "Add a product or laptop to the sale." :
    items.some((item)=>item.installedOn && (!item.compatibilityVerified || !selectedTokens.has(item.installedOn))) ? "Verify compatibility for the components installed in this sale." :
    items.some(item=>Object.values(item.componentChanges ?? {}).some(change=>!change?.verified)) ? "Verify each RAM or SSD change before confirming." :
    !priced ? "Check that every item is available and enter a valid selling price and quantity." :
    usesB2BContact&&!b2bContact ? "Choose an existing B2B contact." :
    !customer.name.trim() ? "Enter a customer name or choose None." :
    customer.phone !== none && !/^\d{10}$/.test(customer.phone) ? "Enter a 10-digit contact number or choose None." :
    !customer.reference ? "Select a customer reference or choose None." :
    customer.reference === "Other" && !customer.otherReference.trim() ? "Enter the customer reference." :
    payments.some(payment=>payment.account===otherAccount?.id&&!payment.remarks.trim()) ? "Enter the receiving account name in Remarks for Other." :
    payments.some((payment) => !payment.account || paise(payment.amount) <= 0 || !payment.date) ? "Check the account, amount and date for each payment." :
    outstanding < 0 ? "Payments exceed the sale total." :
    outstanding > 0 && (!expectedDate || expectedDate < soldOn) ? "Enter a payment date on or after the sale date." :
    outstanding > 0 && needsDelayReason && !outstandingReason.trim() ? "Enter a delay reason when the payment date differs from the sale date." :
    "";

  function withApprovedPrices(rows:Item[],kind=customerCategory) {
    return rows.map(item=>{
      const stock=b2bPrices.find(row=>row.id===item.id&&row.kind===item.kind&&row.location===location);
      if(!stock)return item;
      const quantity=rows.reduce((total,row)=>total+(row.kind===item.kind&&
        b2bPrices.some(entry=>entry.location===location&&entry.id===row.id&&entry.kind===row.kind&&entry.group===stock.group)?row.quantity:0),0);
      const rule=stock.rules.find(rule=>rule.category===kind&&rule.quantity<=quantity);
      return rule?{...item,price:(rule.price/100).toFixed(2)}:item;
    });
  }
  function selectB2B(id:number) {
    const contact=b2bContacts.find(row=>row.id===id&&row.category===customerCategory);
    setB2BContact(contact?.id);
    if(!contact)return;
    setCustomer({...customerInitial,name:contact.name,phone:contact.mobile,email:contact.email||none,location:contact.address.slice(0,150),reference:none});
    setItems(current=>withApprovedPrices(current,contact.category));
  }

  function addTokens(tokens: string[]) {
    const normalized = [...new Set(tokens.map((token) => token.toLowerCase()))];
    const matched = normalized.map((token) => localLaptops.find((unit) => unit.token.toLowerCase() === token));
    if (matched.some((unit) => !unit || selectedTokens.has(unit.token)) || normalized.length !== tokens.length) {
      setStockError("One or more tokens are duplicated or unavailable at this location. Check their stock status and location.");
      return;
    }
    setItems(withApprovedPrices([...items, ...matched.map((unit): Item => ({ kind: "laptop", id: unit!.token, quantity: 1, price: suggestedPrice(unit!.fields["Offer Price"]) }))]));
    setStockError("");
    setSearch("");
    setCategory("");
  }

  function updateItem(id: string, kind: Item["kind"], change: Partial<Item>) {
    setItems((current) => {
      const next=current.map(item=>item.id===id&&item.kind===kind?{...item,...change}:item);
      return change.quantity!==undefined&&b2bContact?withApprovedPrices(next):next;
    });
  }

  function updatePayment(key: number, change: Partial<Payment>) {
    setPayments((current) => current.map((payment) => payment.key === key ? { ...payment, ...change } : payment));
  }

  const [correctionReason,setCorrectionReason]=useState("");
  function submission(intent?: "draft") {
    if (correction && !confirmAdminAction("save changes to this sale"))return;
    if (!correction && initial && !confirmAdminAction(intent ? "save changes to this sales draft" : "post this sales draft")) return;
    const form = new FormData();
    form.set("sale", JSON.stringify({ request, date: soldOn, location, items, customer:{...customer,category:customerCategory}, payments, expectedDate, salesperson,b2bContact,b2bNegotiation, outstandingReason: needsDelayReason ? outstandingReason : "" }));
    if(correction){
      form.set("editSale",String(correction.id));
      form.set("editVersion",correction.version);
      form.set("editReason",correctionReason);
    }
    if (intent) form.set("intent", intent);
    startTransition(() => confirm(form));
  }

  useUnsavedEntry(result.saved?result:undefined,JSON.stringify([
    soldOn,location,items,customer,payments,expectedDate,salesperson,b2bContact,b2bNegotiation,customerCategory,outstandingReason,correctionReason,
  ]));
  return <form className="admin-sale-layout" noValidate onChange={() => setInvalidField(false)} onSubmit={(event) => {
    event.preventDefault();
    if (pending || !canConfirm) return;
    setAttemptedConfirmation(true);
    const valid = event.currentTarget.reportValidity();
    setInvalidField(!valid);
    if (valid && !validationError) submission();
  }}>
    <div className="admin-sale-main">
      <section className="admin-card">
        <h2>Sale Date and Location</h2>
        <div className="admin-stock-fields">
          <DateInput className="admin-field" label="Sale date" value={soldOn} onDateChange={(nextDate) => {
            if(expectedDate===soldOn)setExpectedDate(nextDate);
            setSoldOn(nextDate);
          }} required />
          <label className="admin-field">Selling location<select value={location} disabled={Boolean(correction)||items.length > 0 || pending} onChange={(event) => { setLocation(event.target.value); setPayments([]); setSearch(""); setStockError(""); }}>
            <option value="">Select location</option>{locations.map((store) => <option key={store} value={store}>{storeLabel(store)}</option>)}
          </select></label>
          <label className="admin-field">Salesperson<input value={salesperson} maxLength={150} required onChange={(event)=>setSalesperson(event.target.value)} /></label>
        </div>
      </section>
      {location && <section className="admin-card">
        <h2 id="sale-add-product" tabIndex={-1}>Product Selection</h2>
        <div className="admin-stock-categories">
          {["Laptop", "Monitor", "CPU", "RAM", "SSD", "Keyboard", "Mouse", "Accessories", "Spare Parts", ...new Set(products.map((item) => item.category).filter((name) =>
            !["Laptop", "Monitor", "CPU", "RAM", "SSD", "Keyboard", "Mouse", "Accessories", "Spare Parts"].includes(name)))].map((name) => (
            <button key={name} type="button" aria-pressed={category === name} onClick={() => { setCategory(name); setSearch(""); setStockError(""); }}>{name}</button>
          ))}
        </div>
        {category && <div className="admin-sale-lookup">
          <label className="admin-field">Find {category === "Laptop" ? "laptops" : category}<input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={category === "Laptop" ? "Token, serial, model or comma-separated tokens" : "Product ID, model or configuration"} /></label>
          {category === "Laptop" && term && <button className="admin-sale-secondary" type="button" onClick={() => addTokens(search.split(",").map((token) => token.trim()).filter(Boolean))}>Add by token</button>}
          {stockError && <p role="alert">{stockError}</p>}
          <ul className="admin-sale-results">
            {category === "Laptop" ? visibleLaptops.slice(0, 12).map((unit) => <li key={unit.token}>
              <button className="admin-sale-result" type="button" onClick={() => addTokens([unit.token])}>
                <StoreIcon name="laptop" />
                <span><strong>{unit.fields.Brand} {unit.fields.Model}</strong><small>Token {unit.token} · {[unit.fields.Variant, unit.fields.RAM, unit.fields.SSD].filter(Boolean).join(" · ")}</small></span>
                <span className="admin-sale-result-add">+ Add</span>
              </button>
            </li>) : visibleProducts.slice(0, 12).map((product) => <li key={product.id}>
              <button className="admin-sale-result" type="button" onClick={() => {
                setItems(withApprovedPrices([...items, { kind: "quantity", id: product.id, quantity: 1, price: suggestedPrice(product.specifications["Offer Price"]) }]));
                setCategory("");
                setSearch("");
              }}>
                <StoreIcon name="box" />
                <span><strong>{product.name}</strong><small>{product.id} · {product.balances[location]} available</small></span>
                <span className="admin-sale-result-add">+ Add</span>
              </button>
            </li>)}
          </ul>
          {!(category === "Laptop" ? visibleLaptops.length : visibleProducts.length) && <p>No eligible stock matches this search at {storeLabel(location)}.</p>}
        </div>}
      </section>}
      {!!items.length && <>
        <section className="admin-card">
          <h2>Selected Products and Selling Prices</h2>
          {items.map((item) => {
            const laptop = item.kind === "laptop" ? localLaptops.find((unit) => unit.token === item.id) : undefined;
            const product = item.kind === "quantity" ? products.find((unit) => unit.id === item.id) : undefined;
            const fields = laptop?.fields ?? product?.specifications ?? {};
            const specs = Object.entries(fields).filter(([label, value]) => value && !excludedSpecs.has(label) && (product?.category!=="Toys"||label==="Toy Category"));
            const title = laptop ? [laptop.fields.Brand, laptop.fields.Model].filter(Boolean).join(" ") : product?.name;
            return <article key={`${item.kind}:${item.id}`} className="admin-sale-product">
              <header className="admin-sale-product-header">
                <StoreIcon name={item.kind === "laptop" ? "laptop" : "box"} />
                <div><h3>{title || item.id}</h3><p>{item.kind === "laptop" ? `Token ${item.id}` : item.id} · {storeLabel(location)}</p></div>
                <button type="button" className="admin-sale-remove" aria-label={`Remove product ${item.id}`}
                  onClick={() => setItems((current) => current.filter((entry) => entry.kind !== item.kind || entry.id !== item.id).map((entry)=>entry.installedOn===item.id?{...entry,installedOn:"",compatibilityVerified:false}:entry))}>Remove product</button>
              </header>
              <div className="admin-sale-product-details">
                <section>
                  <h4>Specifications</h4>
                  <dl className="admin-sale-specs">
                    {specs.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
                    {laptop && <div><dt>Serial number</dt><dd>{laptop.serial || "—"}</dd></div>}
                    {!laptop && !specs.length && <div><dt>Configuration</dt><dd>—</dd></div>}
                  </dl>
                </section>
                <section className="admin-sale-inventory-prices">
                  <h4>Inventory prices</h4>
                  <dl>{(product?.category==="Toys"?["Offer Price","Final Price","Wholesale Price"]:priceLabels).map((label) => <div key={label}><dt>{product?.category==="Toys"&&label==="Offer Price"?"Retail Price":label}</dt><dd>{inventoryPrice(fields[label])}</dd></div>)}</dl>
                </section>
              </div>
              <div className="admin-stock-fields">
                {product && <label className="admin-field">Quantity ({product.balances[location]} available)<input type="number" min={1} max={product.balances[location]} value={item.quantity || ""} onChange={(event) => updateItem(item.id, item.kind, { quantity: Number(event.target.value), compatibilityVerified:false })} required /></label>}
                {product?.category==="Toys"&&<label className="admin-field">Use catalogue price
                  <select value="" onChange={event=>{if(event.target.value)updateItem(item.id,item.kind,{price:suggestedPrice(fields[event.target.value])});}}>
                    <option value="">Choose a price</option>
                    {[["Offer Price","Retail"],["Wholesale Price","Wholesale"],["Final Price","Final"],["Circle Listing Price","Circle"]].map(([key,label])=>
                      suggestedPrice(fields[key])?<option key={key} value={key}>{label} · {inventoryPrice(fields[key])}</option>:null)}
                  </select>
                </label>}
                <label className="admin-field">Negotiated unit price (INR)<AmountInput value={item.price} onValueChange={price=>updateItem(item.id,item.kind,{price})} required /></label>
              </div>
              {laptop?.fields["Service Issues"]&&<p role="note"><strong>Known issues</strong> · {laptop.fields["Service Issues"]}</p>}
              {(laptop||product?.category==="CPU")&&<SaleComponentEditor
                changes={item.componentChanges??{}} location={location} products={products} fields={fields} desktop={!laptop} quantity={item.quantity}
                onChange={(part,change)=>{
                  const componentChanges={...item.componentChanges};
                  if(change)componentChanges[part]=change;
                  else delete componentChanges[part];
                  updateItem(item.id,item.kind,{componentChanges});
                }}/>}
              {product && ["RAM","SSD"].includes(product.category) && selectedTokens.size>0 && <>
                <label className="admin-field">Install on laptop<select value={item.installedOn??""} onChange={(event)=>updateItem(item.id,item.kind,{installedOn:event.target.value,compatibilityVerified:false})}>
                  <option value="">Sell separately</option>{[...selectedTokens].map((token)=><option key={token}>{token}</option>)}
                </select></label>
                {item.installedOn&&<label className="admin-check"><input type="checkbox" checked={item.compatibilityVerified===true}
                  onChange={(event)=>updateItem(item.id,item.kind,{compatibilityVerified:event.target.checked})} required/> Verified installed parts, available slots and compatibility</label>}
              </>}
            </article>;
          })}
          <button type="button" className="admin-sale-secondary admin-sale-add-another" onClick={() => {
            setCategory("");
            setSearch("");
            setStockError("");
            document.getElementById("sale-add-product")?.focus();
          }}>+ Add another product</button>
        </section>
        <section className="admin-card admin-sale-customer">
          <h2>Customer Details</h2>
          {matchedCustomer && <div className="admin-sale-customer-match">
            {matchedCustomer.sales.length > 0 && <ul>{matchedCustomer.sales.map((sale) => <li key={sale.id}>
              <Link className="admin-sale-secondary" href={`/admin/sales/${sale.id}`}>SALE-{sale.id}</Link> · {displayDate(sale.date)} · {formatAmount(sale.total)}
            </li>)}</ul>}
            {matchedCustomer.historical.length > 0 && <ul>{matchedCustomer.historical.map((record) => <li key={`${record.sheet}:${record.row}`}>
              <Link className="admin-sale-secondary" href={recordHref(record.batch,record.sheet,record.row)}>View sale</Link> · {displayDate(record.date)} · {formatAmount(record.amount*100)}
            </li>)}</ul>}
          </div>}
          <div className="admin-stock-fields admin-sale-customer-fields">
            <label className="admin-field">Customer category<select value={customerCategory} onChange={event=>{
              setCustomerCategory(event.target.value);setB2BContact(undefined);setB2BNegotiation("");
              setItems(current=>withApprovedPrices(current,event.target.value));
              if(b2bContact)setCustomer(customerInitial);
              setMatchedCustomer(undefined);setLookupName("");setLookupLocation("");
            }}>
              {["Retail","Company customer",...(!correction?["B2B Dealer","B2B Company"]:[])].map(kind=><option key={kind}>{kind}</option>)}
            </select></label>
            <CustomerField label="Customer name" value={customer.name} maxLength={150} required
              suggestions={matches.map(match=>({label:[match.name,match.phone||match.location].filter(Boolean).join(" · "),select:()=>applyCustomer(match)}))}
              onChange={(name) => {
              const previous = filled.current;
              filled.current = {};
              setMatchedCustomer(undefined);
              setLookupName(name === none ? "" : name.trim());
              setCustomer((current) => {
                const next = { ...current, name };
                for (const key of ["phone", "location", "email", "bargaining", "reference", "otherReference"] as const) {
                  if (previous[key] && current[key] === previous[key]) next[key] = "";
                }
                return next;
              });
            }} />
            <CustomerField label="Contact number" type="tel" value={customer.phone} required maxLength={10}
              onChange={(phone) => setCustomer({ ...customer, phone: phone === none ? none : phone.replace(/\D/g, "").slice(0, 10) })} />
            <CustomerField label="Customer location" value={customer.location} maxLength={150}
              suggestions={locationMatches.map(location=>({label:location,select:()=>{
                setLookupLocation("");
                setCustomer(current=>({...current,location}));
              }}))}
              onChange={(location) => {
                setLookupLocation(location===none?"":location.trim());
                setCustomer(current=>({...current,location}));
              }} />
            <label className="admin-field">Customer reference<select value={customer.reference} onChange={(event) => setCustomer({ ...customer, reference: event.target.value })} required>
              <option value="">Select reference</option><option value={none}>None</option>{references.map((ref) => <option key={ref}>{ref}</option>)}</select></label>
            <label className="admin-field">Bargaining category (internal)<select value={customer.bargaining} onChange={(event) => setCustomer({ ...customer, bargaining: event.target.value })}><option value="">Unclassified</option><option value={none}>None</option>{bargainingCategories.map((option) => <option key={option}>{option}</option>)}</select></label>
            {customer.reference === "Other" && <div className="admin-sale-custom-reference">
              <CustomerField label="Custom reference" value={customer.otherReference} required
                onChange={(otherReference) => setCustomer({ ...customer, otherReference })} />
            </div>}
          </div>
          {usesB2BContact&&<div className="admin-stock-fields admin-sale-b2b-fields">
            <label className="admin-field">B2B Contact<select value={b2bContact??""} onChange={event=>selectB2B(Number(event.target.value))}>
              <option value="">Select existing B2B contact</option>
              {b2bContacts.filter(row=>row.category===customerCategory).map(row=><option key={row.id} value={row.id}>{row.name} · {row.mobile}</option>)}
            </select></label>
            <label className="admin-field">Negotiated Price Reason<input value={b2bNegotiation} onChange={event=>setB2BNegotiation(event.target.value)} maxLength={500}/></label>
            {b2bContact&&<button type="button" onClick={()=>setItems(current=>withApprovedPrices(current))}>Apply approved B2B prices</button>}
          </div>}
        </section>
        <section className="admin-card">
          <h2>Payment Details</h2>
          <Link className="admin-sale-secondary" href="/admin/administration/payments">Payment Accounts</Link>
          {payments.map((payment, index) => <fieldset key={payment.key} className="admin-sale-item">
            <legend>Payment {index + 1}</legend>
            <div className="admin-stock-fields">
              <label className="admin-field">Payment method<select value={payment.method} onChange={(event) => {
                const method = event.target.value;
                const matching = localAccounts.filter((account) => account.method === method);
                updatePayment(payment.key, { method, account: matching.length === 1 ? matching[0].id : 0 });
              }} required>
                <option value="">Select method</option>{methods.map((method) => <option key={method}>{method}</option>)}</select></label>
              <label className="admin-field">Receiving account<select value={payment.account || ""} onChange={(event) => {
                const account=Number(event.target.value);
                updatePayment(payment.key,{account});
                if(account)setRecentChoices(previous=>({...previous,[location]:[account,...(previous[location] ?? []).filter(id=>id!==account)]}));
              }} required>
                <option value="">Select account</option>
                <ReceivingAccountOptions recent={recentChoices[location] ?? []}
                  accounts={localAccounts.filter(account=>account.method===payment.method)}/>
              </select></label>
              <label className="admin-field">Amount (INR)<AmountInput value={payment.amount} onValueChange={amount=>updatePayment(payment.key,{amount})} required /></label>
              <DateInput className="admin-field" label="Payment date" value={payment.date} onDateChange={(date) => updatePayment(payment.key, { date })} required />
              <label className="admin-field">Remarks<input required={payment.account===otherAccount?.id} placeholder={payment.account===otherAccount?.id?"Enter account name":undefined} value={payment.remarks} onChange={(event) => updatePayment(payment.key, { remarks: event.target.value })} maxLength={500} /></label>
            </div>
            <button className="admin-sale-remove" type="button" onClick={() => setPayments(payments.filter((entry) => entry.key !== payment.key))}>Remove payment</button>
          </fieldset>)}
          <button className="admin-sale-secondary" type="button" disabled={!localAccounts.length || payments.length >= 30} onClick={() => setPayments([...payments, {
            key: (payments.at(-1)?.key ?? 0) + 1, method: "Cash", account: localAccounts.find((account) => account.method === "Cash")?.id ?? 0, amount: "", date: soldOn, remarks: "",
          }])}>+ Add payment</button>
          {outstanding > 0 && <div className="admin-stock-fields">
            <DateInput className="admin-field" label="Payment date" value={expectedDate} min={soldOn} onDateChange={(date) => setExpectedDate(date)} required />
            {needsDelayReason && <label className="admin-field">Delay reason<input value={outstandingReason} onChange={(event) => setOutstandingReason(event.target.value)} maxLength={500} required /></label>}
          </div>}
        </section>
      </>}
    </div>
    <section className="admin-card admin-sale-preview" id="sale-preview" aria-labelledby="sale-summary-heading">
      <h2 id="sale-summary-heading">Sale Summary</h2>
      {location && <p>{storeLabel(location)} · {salesperson}</p>}
      {customer.name && <p>{[customer.name === none ? "Customer details unavailable" : customer.name, customer.phone === none ? "" : customer.phone].filter(Boolean).join(" · ")}</p>}
      <ul className="admin-sale-preview-items">
        {chargeableItems.map((item,index) => {
          const laptop = item.kind === "laptop" ? localLaptops.find((unit) => unit.token === item.id) : undefined;
          const model = item.kind === "laptop"
            ? [laptop?.fields.Brand, laptop?.fields.Model].filter(Boolean).join(" ")
            : products.find((product) => product.id === item.id)?.name;
          return <li key={`${item.kind}:${item.id}:${index}`}>
            <span>{model || "Model unavailable"} <small>× {item.quantity}</small></span>
            <strong>{formatAmount(item.quantity * paise(item.price))}</strong>
          </li>;
        })}
      </ul>
      <dl>
        {swipeCharge>0&&<div><dt>Card swipe charge</dt><dd>{formatAmount(swipeCharge)}</dd></div>}
        <div><dt>Sale total</dt><dd>{formatAmount(total)}</dd></div>
        <div><dt>Received</dt><dd>{formatAmount(received)}</dd></div>
        <div><dt>Outstanding</dt><dd>{formatAmount(Math.max(0, outstanding))}</dd></div>
      </dl>
      {attemptedConfirmation && (validationError || invalidField) && <p role="alert">
        {validationError || "Check the highlighted field before confirming the sale."}
      </p>}
      {result.error && <p role="alert">{result.error}</p>}
      {result.saved && <p role="status">Draft saved.</p>}
      <label className="admin-field admin-sale-overall-remarks">
        Overall remarks
        <textarea value={customer.remarks === none ? "" : customer.remarks}
          onChange={(event) => setCustomer({ ...customer, remarks: event.target.value })} maxLength={2000} />
      </label>
      <div className="admin-sale-preview-actions">
        {correction?<label className="admin-field">Reason for correction<input required maxLength={500} value={correctionReason}
          onChange={event=>setCorrectionReason(event.target.value)}/></label>:
          <button className="admin-sale-secondary" type="button" disabled={pending} onClick={() => submission("draft")}>Save Draft</button>}
        {canConfirm&&<button className="admin-primary" disabled={pending}>{pending ? "Saving…" : correction ? "Save Sale Changes" : "Confirm Sale"}</button>}
      </div>
    </section>
  </form>;
}


function SaleComponentEditor({changes,location,products,fields,desktop,quantity,onChange}:{
  changes:Partial<Record<"RAM"|"SSD",SaleComponentChange>>;location:string;products:Product[];
  fields:Laptop["fields"];desktop:boolean;quantity:number;onChange:(part:"RAM"|"SSD",change:SaleComponentChange|undefined)=>void;
}) {
  return <fieldset className="admin-sale-item">
    <legend>RAM and SSD changes</legend>
    {desktop&&quantity>1&&<p>These changes apply to each of the {quantity} CPUs on this line. Enter part quantities per CPU.</p>}
    {(["RAM","SSD"] as const).map(part=>{
      const change=changes[part];
      const choices=products.filter(product=>product.category===part).map(product=>({
        ...product,specifications:salePartSpecifications(product),
      }));
      const compatibleChoices=choices.filter(product=>
        componentCapacity(product.specifications.Capacity ?? "")&&(desktop||laptopPartCompatible(part,product.specifications)));
      const replacing=change?.action==="replace";
      const installChoices=compatibleChoices.filter(product=>(product.balances[location] ?? 0)>0);
      const selectedReturn=replacing?replacementReturnStock(part,fields[part] ?? "",compatibleChoices,change.removed):undefined;
      const update=(patch:Partial<SaleComponentChange>)=>{
        if(change)onChange(part,{...change,verified:false,...patch});
      };
      return <div key={part} className="admin-stock-fields">
        <label className="admin-field">{part}{fields[part]?` · Current: ${fields[part]}`:""}
          <select value={change?.action ?? ""} onChange={event=>{
            const action=event.target.value as SaleComponentChange["action"]|"";
            onChange(part,action?{action,install:"",installQty:1,price:"",removed:"",removeQty:1,destination:"",verified:false}:undefined);
          }}><option value="">No change</option><option value="add">Add</option><option value="replace">Replace</option><option value="remove">Remove</option></select>
        </label>
        {replacing&&!selectedReturn&&<p>A unique stock item matching the current {part} is needed to record the return.</p>}
        {change?.action==="remove"&&<>
          <label className="admin-field">Remove {part}<select required value={change.removed} onChange={event=>update({removed:event.target.value})}>
            <option value="">Select installed part</option>{compatibleChoices.map(product=><option key={product.id} value={product.id}>{product.name} · {product.id}</option>)}
          </select></label>
          <label className="admin-field">Quantity removed<input type="number" min={1} max={100} required value={change.removeQty||""} onChange={event=>update({removeQty:Number(event.target.value)})}/></label>
        </>}
        {change&&change.action!=="add"&&<label className="admin-field">Removed {part} destination<select required value={change.destination==="customer"?"":change.destination}
          onChange={event=>update({destination:event.target.value as SaleComponentChange["destination"]})}>
          <option value="">Choose destination</option><option value="usable">Return to usable stock</option><option value="faulty">Faulty stock</option>
        </select></label>}
        {change&&change.action!=="remove"&&<>
          <label className="admin-field">Install {part}<select required value={change.install} onChange={event=>{
            const install=event.target.value;
            update({install,price:suggestedPrice(installChoices.find(product=>product.id===install)?.specifications["Offer Price"])});
          }}>
            <option value="">{installChoices.length?"Select stock part":`No compatible ${part} in stock at this location`}</option>{installChoices.map(product=>
              <option key={product.id} value={product.id}>{product.name} · {product.id} ({product.balances[location]} available)</option>)}
          </select></label>
          <label className="admin-field">Quantity installed<input type="number" min={1} max={100} required value={change.installQty||""} onChange={event=>update({installQty:Number(event.target.value)})}/></label>
          <label className="admin-field">Unit price (INR)<AmountInput required min=".01" max="99999999.99" value={change.price} onValueChange={price=>update({price,verified:change.verified})}/></label>
        </>}
        {change&&<label className="admin-check"><input type="checkbox" checked={change.verified} required
          onChange={event=>update({verified:event.target.checked})}/> Verified {part} parts and compatibility</label>}
      </div>;
    })}
  </fieldset>;
}

function useCustomerSuggestions<T>(query:string,lookup:(query:string)=>Promise<T[]>) {
  const [result,setResult]=useState<{query:string;items:T[]}>({query:"",items:[]});
  useEffect(()=>{
    if(!query)return;
    let active=true;
    const timer=setTimeout(async ()=>{
      try {
        const items=await lookup(query);
        if(active)setResult({query,items});
      } catch {
        if(active)setResult({query,items:[]});
      }
    },200);
    return ()=>{active=false;clearTimeout(timer);};
  },[query,lookup]);
  return result.query===query?result.items:[];
}

function CustomerField({ label, value, onChange, type = "text", maxLength, required, suggestions=[] }: {
  label: string; value: string; onChange: (value: string) => void;
  type?: "text" | "tel"; maxLength?: number; required?: boolean;
  suggestions?:{label:string;select:()=>void}[];
}) {
  const [open,setOpen]=useState(false);
  const missing = value === none;
  const control = {
    value: missing ? "" : value, placeholder: missing ? "None" : type === "tel" ? "10-digit mobile number" : undefined,
    readOnly: missing, required: required && !missing, maxLength,
  };
  return <div className="admin-customer-field" onBlur={event=>{
    if(!event.currentTarget.contains(event.relatedTarget))setOpen(false);
  }} onKeyDown={event=>{if(event.key==="Escape"&&open){event.preventDefault();setOpen(false);}}}>
    <label className="admin-field">{label}
      <input {...control} type={type} inputMode={type === "tel" ? "numeric" : undefined}
        pattern={type === "tel" ? "[0-9]{10}" : undefined}
        onFocus={()=>setOpen(true)} onClick={()=>setOpen(true)}
        onChange={(event) => {setOpen(true);onChange(event.target.value);}} />
    </label>
    <button type="button" aria-label={missing ? `Enter ${label.toLowerCase()}` : `Set ${label.toLowerCase()} to None`}
      onClick={() => {setOpen(false);onChange(missing ? "" : none);}}>{missing ? "Enter" : "None"}</button>
    {open&&!missing&&suggestions.length>0&&<ul className="admin-customer-suggestions" aria-label={`${label} suggestions`}>
      {suggestions.map(({label,select},index)=><li key={`${label}:${index}`}>
        <button type="button" onClick={()=>{select();setOpen(false);}}>{label}</button>
      </li>)}
    </ul>}
  </div>;
}
