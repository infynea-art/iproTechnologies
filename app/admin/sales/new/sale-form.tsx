"use client";

import { recordHref } from "@/lib/record-display";
import { displayDate } from "@/lib/date-format";
import { DateInput } from "@/app/components/date-input";
import Link from "next/link";
import { startTransition, useActionState, useEffect, useRef, useState } from "react";
import { confirmAdminAction } from "@/app/admin/confirm-form";
import { StoreIcon } from "../../../store-icon";
import { confirmSale, lookupSaleCustomer } from "./actions";

type Laptop = { token: string; serial: string; fields: Record<string, string | null> };
type Product = { id: string; name: string; category: string; specifications: Record<string, string>; balances: Record<string, number> };
type Account = { id: number; name: string; method: string; location: string; shared?:boolean; allowedLocations?:string[] };
type Item = { kind: "laptop" | "quantity"; id: string; quantity: number; price: string; installedOn?:string; compatibilityVerified?:boolean };
type Payment = { key: number; account: number; method: string; amount: string; date: string; remarks: string };
const formatAmount = (value: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(value / 100);
const paise = (value: string) => /^\d{1,8}(?:\.\d{1,2})?$/.test(value.trim()) ? Math.round(Number(value) * 100) : 0;
const storeLabel = (location: string) => location === "Bangalore store" ? "BLR Store" : location === "Chennai store" ? "Chennai Store" : location;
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

type Draft = { date: string; location: string; items: Item[]; payments: Payment[]; customer: typeof customerInitial & { noContact?: boolean };
  expectedDate: string; outstandingReason: string; warrantyTerms?:string };

export function SaleForm({ request, date, salesperson, defaultLocation, locations, laptops, products, references, bargainingCategories, methods, accounts, initial, initialToken }: {
  request: string; date: string; salesperson: string; defaultLocation: string; initialToken?:string; locations: string[];
  laptops: Record<string, Laptop[]>; products: Product[]; references: string[]; bargainingCategories: string[]; methods: string[]; accounts: Account[]; initial?: Draft;
}) {
  const [result, confirm, pending] = useActionState(confirmSale, {});
  const [attemptedConfirmation, setAttemptedConfirmation] = useState(false);
  const [invalidField, setInvalidField] = useState(false);
  const [soldOn, setSoldOn] = useState(initial?.date ?? date);
  const [location, setLocation] = useState(initial?.location ?? defaultLocation);
  const [category, setCategory] = useState("");
  const [search, setSearch] = useState("");
  const [stockError, setStockError] = useState("");
  const [items, setItems] = useState<Item[]>(initial?.items ?? (initialToken ? [{kind:"laptop",id:initialToken,quantity:1,price:""}] : []));
  const [customer, setCustomer] = useState({
    ...customerInitial, ...initial?.customer,
    phone: initial?.customer.noContact && !initial.customer.phone ? none : initial?.customer.phone ?? "",
  });
  const [payments, setPayments] = useState<Payment[]>(() => (initial?.payments ?? []).map((payment) => {
    const method = ["UPI", "Bank Transfer"].includes(payment.method) ? "Bank Accounts" : payment.method;
    const cash = method === "Cash" ? accounts.find((account) => account.method === "Cash" && account.location === initial?.location) : undefined;
    return { ...payment, method, account: cash?.id ?? payment.account };
  }));
  const [warrantyTerms,setWarrantyTerms]=useState(initial?.warrantyTerms??"");
  const [expectedDate, setExpectedDate] = useState(initial?.expectedDate || date);
  const [outstandingReason, setOutstandingReason] = useState(initial?.outstandingReason ?? "");
  const [lookup, setLookup] = useState<{ name: string; matches: Awaited<ReturnType<typeof lookupSaleCustomer>> }>({ name: "", matches: [] });
  const [matchedPhone, setMatchedPhone] = useState("");
  const [lookupName, setLookupName] = useState("");
  const filled = useRef<Partial<typeof customerInitial>>({});
  const matches = lookup.name === customer.name.trim() ? lookup.matches : [];
  const matchedCustomer = matches.find((match) => match.phone === matchedPhone);

  function applyCustomer(match: (typeof matches)[number], overwrite = false) {
    const details = {
      phone: match.phone, location: match.location, email: match.email, bargaining: match.bargaining,
      reference: references.includes(match.reference) ? match.reference : match.reference ? "Other" : "",
      otherReference: match.reference && !references.includes(match.reference) ? match.reference : "",
    };
    setMatchedPhone(match.phone);
    setCustomer((current) => {
      const next = { ...current };
      for (const key of Object.keys(details) as (keyof typeof details)[]) {
        if (details[key] && current[key] !== none && (overwrite || !current[key])) {
          next[key] = details[key];
          filled.current[key] = details[key];
        }
      }
      return next;
    });
  }

  useEffect(() => {
    if (!lookupName) return;
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const found = await lookupSaleCustomer(lookupName);
        if (!active) return;
        setLookup({ name: lookupName, matches: found });
        if (found.length === 1) {
          const match = found[0];
          const details = {
            phone: match.phone, location: match.location, email: match.email, bargaining: match.bargaining,
            reference: references.includes(match.reference) ? match.reference : match.reference ? "Other" : "",
            otherReference: match.reference && !references.includes(match.reference) ? match.reference : "",
          };
          setMatchedPhone(match.phone);
          setCustomer((current) => {
            if (current.name.trim() !== lookupName || (current.phone && current.phone !== none && current.phone !== match.phone)) return current;
            const next = { ...current };
            for (const key of Object.keys(details) as (keyof typeof details)[]) {
              if (details[key] && !current[key]) {
                next[key] = details[key];
                filled.current[key] = details[key];
              }
            }
            return next;
          });
        }
      } catch {
        if (active) setLookup({ name: lookupName, matches: [] });
      }
    }, 300);
    return () => { active = false; clearTimeout(timer); };
  }, [lookupName, references]);

  const localLaptops = laptops[location] ?? [];
  const localAccounts = accounts.filter((account) => (account.location===location||account.shared)&&(!account.allowedLocations?.length||account.allowedLocations.includes(location)));
  const term = search.trim().toLowerCase();
  const selectedTokens = new Set(items.filter((item) => item.kind === "laptop").map((item) => item.id));
  const selectedProducts = new Set(items.filter((item) => item.kind === "quantity").map((item) => item.id));
  const visibleLaptops = localLaptops.filter((unit) => !selectedTokens.has(unit.token) &&
    [unit.token, unit.serial, unit.fields.Brand, unit.fields.Series, unit.fields.Model, unit.fields.Processor, unit.fields.Variant, unit.fields.RAM, unit.fields.SSD]
      .some((value) => value?.toLowerCase().includes(term)));
  const visibleProducts = products.filter((product) => product.category === category && (product.balances[location] ?? 0) > 0 &&
    !selectedProducts.has(product.id) && [product.id, product.name, ...Object.values(product.specifications)].some((value) => value.toLowerCase().includes(term)));
  const subtotal = items.reduce((sum, item) => sum + item.quantity * paise(item.price), 0);
  const total = subtotal;
  const received = payments.reduce((sum, payment) => sum + paise(payment.amount), 0);
  const outstanding = total - received;
  const priced = items.length > 0 && items.every((item) => paise(item.price) > 0 && Number.isInteger(item.quantity) && item.quantity > 0 &&
    (item.kind === "laptop" ? localLaptops.some((unit) => unit.token === item.id)
      : item.quantity <= (products.find((product) => product.id === item.id)?.balances[location] ?? 0)));
  const needsDelayReason = Boolean(expectedDate && expectedDate !== date);
  const validationError =
    !soldOn || !location ? "Enter the sale date and selling location." :
    !items.length ? "Add a product or laptop to the sale." :
    items.some((item)=>item.installedOn && (!item.compatibilityVerified || !selectedTokens.has(item.installedOn))) ? "Verify compatibility for the components installed in this sale." :
    !priced ? "Check that every item is available and enter a valid selling price and quantity." :
    !customer.name.trim() ? "Enter a customer name or choose None." :
    customer.phone !== none && !/^\d{10}$/.test(customer.phone) ? "Enter a 10-digit contact number or choose None." :
    !customer.reference ? "Select a customer reference or choose None." :
    customer.reference === "Other" && !customer.otherReference.trim() ? "Enter the customer reference." :
    payments.some((payment) => !payment.account || paise(payment.amount) <= 0 || !payment.date) ? "Check the account, amount and date for each payment." :
    outstanding < 0 ? "Payments exceed the sale total." :
    outstanding > 0 && (!expectedDate || expectedDate < soldOn) ? "Enter a payment date on or after the sale date." :
    outstanding > 0 && needsDelayReason && !outstandingReason.trim() ? "Enter a delay reason when the payment date differs from today." :
    "";

  function addTokens(tokens: string[]) {
    const normalized = [...new Set(tokens.map((token) => token.toLowerCase()))];
    const matched = normalized.map((token) => localLaptops.find((unit) => unit.token.toLowerCase() === token));
    if (matched.some((unit) => !unit || selectedTokens.has(unit.token)) || normalized.length !== tokens.length) {
      setStockError("One or more tokens are duplicated or unavailable at this location. Check their stock status and location.");
      return;
    }
    setItems([...items, ...matched.map((unit): Item => ({ kind: "laptop", id: unit!.token, quantity: 1, price: "" }))]);
    setStockError("");
    setSearch("");
    setCategory("");
  }

  function updateItem(id: string, kind: Item["kind"], change: Partial<Item>) {
    setItems((current) => current.map((item) => item.id === id && item.kind === kind ? { ...item, ...change } : item));
  }

  function updatePayment(key: number, change: Partial<Payment>) {
    setPayments((current) => current.map((payment) => payment.key === key ? { ...payment, ...change } : payment));
  }

  function submission(intent?: "draft") {
    if (initial && !confirmAdminAction(intent ? "save changes to this sales draft" : "post this sales draft")) return;
    const form = new FormData();
    form.set("sale", JSON.stringify({ request, date: soldOn, location, items, customer, payments, expectedDate, warrantyTerms, outstandingReason: needsDelayReason ? outstandingReason : "" }));
    if (intent) form.set("intent", intent);
    startTransition(() => confirm(form));
  }

  return <form className="admin-sale-layout" noValidate onChange={() => setInvalidField(false)} onSubmit={(event) => {
    event.preventDefault();
    if (pending) return;
    setAttemptedConfirmation(true);
    const valid = event.currentTarget.reportValidity();
    setInvalidField(!valid);
    if (valid && !validationError) submission();
  }}>
    <div className="admin-sale-main">
      <section className="admin-card">
        <h2>Sale Date and Location</h2>
        <div className="admin-stock-fields">
          <DateInput className="admin-field" label="Sale date" value={soldOn} onDateChange={(date) => setSoldOn(date)} required />
          <label className="admin-field">Selling location<select value={location} disabled={items.length > 0 || pending} onChange={(event) => { setLocation(event.target.value); setPayments([]); setSearch(""); setStockError(""); }}>
            <option value="">Select location</option>{locations.map((store) => <option key={store} value={store}>{storeLabel(store)}</option>)}
          </select></label>
          <label className="admin-field">Salesperson<input value={salesperson} readOnly /></label>
          <details><summary>Sale-Specific Warranty</summary>
            <label className="admin-field">Warranty Terms (optional)<textarea maxLength={3000} value={warrantyTerms} onChange={(event)=>setWarrantyTerms(event.target.value)}/></label>
          </details>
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
                setItems([...items, { kind: "quantity", id: product.id, quantity: 1, price: "" }]);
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
            const specs = Object.entries(fields).filter(([label, value]) => value && !excludedSpecs.has(label));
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
                  <dl>{priceLabels.map((label) => <div key={label}><dt>{label}</dt><dd>{inventoryPrice(fields[label])}</dd></div>)}</dl>
                </section>
              </div>
              <div className="admin-stock-fields">
                {product && <label className="admin-field">Quantity ({product.balances[location]} available)<input type="number" min={1} max={product.balances[location]} value={item.quantity || ""} onChange={(event) => updateItem(item.id, item.kind, { quantity: Number(event.target.value), compatibilityVerified:false })} required /></label>}
                <label className="admin-field">Negotiated unit price (INR)<input inputMode="decimal" value={item.price} onChange={(event) => updateItem(item.id, item.kind, { price: event.target.value })} required /></label>
              </div>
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
        <section className="admin-card">
          <h2>Customer Details</h2>
          {matches.length > 1 && <div className="admin-sale-customer-match">
            <p>More than one customer has this name. Choose a contact to use their details.</p>
            <ul>{matches.map((match) => <li key={match.phone}>
              <button type="button" className="admin-sale-secondary" onClick={() => applyCustomer(match, true)}>{match.name} · {match.phone}</button>
            </li>)}</ul>
          </div>}
          {matchedCustomer && <div className="admin-sale-customer-match">
            {matchedCustomer.sales.length > 0 && <ul>{matchedCustomer.sales.map((sale) => <li key={sale.id}>
              <Link className="admin-sale-secondary" href={`/admin/sales/${sale.id}`}>SALE-{sale.id}</Link> · {displayDate(sale.date)} · {formatAmount(sale.total)}
            </li>)}</ul>}
            {matchedCustomer.historical.length > 0 && <ul>{matchedCustomer.historical.map((record) => <li key={`${record.sheet}:${record.row}`}>
              <Link className="admin-sale-secondary" href={recordHref(record.batch,record.sheet,record.row)}>View sale</Link> · {displayDate(record.date)} · {formatAmount(record.amount*100)}
            </li>)}</ul>}
          </div>}
          <div className="admin-stock-fields admin-sale-customer-fields">
            <CustomerField label="Customer name" value={customer.name} maxLength={150} required onChange={(name) => {
              const previous = filled.current;
              filled.current = {};
              setMatchedPhone("");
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
            {([["location", "Customer location"], ["email", "Email"]] as const).map(([field, label]) => (
              <CustomerField key={field} label={label} type={field === "email" ? "email" : "text"} value={customer[field]}
                onChange={(value) => setCustomer({ ...customer, [field]: value })} />
            ))}
            <label className="admin-field">Customer reference<select value={customer.reference} onChange={(event) => setCustomer({ ...customer, reference: event.target.value })} required>
              <option value="">Select reference</option><option value={none}>None</option>{references.map((ref) => <option key={ref}>{ref}</option>)}</select></label>
            {customer.reference === "Other" && <CustomerField label="Custom reference" value={customer.otherReference} required onChange={(value) => setCustomer({ ...customer, otherReference: value })} />}
            <label className="admin-field">Bargaining category (internal)<select value={customer.bargaining} onChange={(event) => setCustomer({ ...customer, bargaining: event.target.value })}><option value="">Unclassified</option><option value={none}>None</option>{bargainingCategories.map((option) => <option key={option}>{option}</option>)}</select></label>
          </div>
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
              <label className="admin-field">Receiving account<select value={payment.account || ""} onChange={(event) => updatePayment(payment.key, { account: Number(event.target.value) })} required>
                <option value="">{payment.method && !localAccounts.some((account) => account.method === payment.method) ? "No account configured" : "Select account"}</option>{localAccounts.filter((account) => account.method === payment.method).map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}</select></label>
              <label className="admin-field">Amount (INR)<input inputMode="decimal" value={payment.amount} onChange={(event) => updatePayment(payment.key, { amount: event.target.value })} required /></label>
              <DateInput className="admin-field" label="Payment date" value={payment.date} onDateChange={(date) => updatePayment(payment.key, { date })} required />
              <label className="admin-field">Remarks<input value={payment.remarks} onChange={(event) => updatePayment(payment.key, { remarks: event.target.value })} maxLength={500} /></label>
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
        {items.map((item) => {
          const laptop = item.kind === "laptop" ? localLaptops.find((unit) => unit.token === item.id) : undefined;
          const model = item.kind === "laptop"
            ? [laptop?.fields.Brand, laptop?.fields.Model].filter(Boolean).join(" ")
            : products.find((product) => product.id === item.id)?.name;
          return <li key={`${item.kind}:${item.id}`}>
            <span>{model || "Model unavailable"} <small>× {item.quantity}</small></span>
            <strong>{formatAmount(item.quantity * paise(item.price))}</strong>
          </li>;
        })}
      </ul>
      <dl>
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
        <button className="admin-sale-secondary" type="button" disabled={pending} onClick={() => submission("draft")}>Save as Draft</button>
        <button className="admin-primary" disabled={pending}>{pending ? "Confirming…" : "Confirm Sale"}</button>
      </div>
    </section>
  </form>;
}


function CustomerField({ label, value, onChange, type = "text", maxLength, required }: {
  label: string; value: string; onChange: (value: string) => void;
  type?: "text" | "tel" | "email"; maxLength?: number; required?: boolean;
}) {
  const missing = value === none;
  const control = {
    value: missing ? "" : value, placeholder: missing ? "None" : type === "tel" ? "10-digit mobile number" : undefined,
    readOnly: missing, required: required && !missing, maxLength,
  };
  return <div className="admin-customer-field">
    <label className="admin-field">{label}
      <input {...control} type={type} inputMode={type === "tel" ? "numeric" : undefined}
        pattern={type === "tel" ? "[0-9]{10}" : undefined} onChange={(event) => onChange(event.target.value)} />
    </label>
    <button type="button" aria-label={missing ? `Enter ${label.toLowerCase()}` : `Set ${label.toLowerCase()} to None`}
      onClick={() => onChange(missing ? "" : none)}>{missing ? "Enter" : "None"}</button>
  </div>;
}
