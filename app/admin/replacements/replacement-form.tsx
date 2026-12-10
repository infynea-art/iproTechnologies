"use client";

import { useActionState, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { DateInput } from "@/app/components/date-input";
import { StoreIcon } from "@/app/store-icon";
import { settleReplacement } from "./actions";
import { replacementModes } from "./replacement-modes";

const currency = new Intl.NumberFormat("en-IN", {style:"currency",currency:"INR"});

function minorUnits(value: string) {
  if (!/^\d{1,8}(?:\.\d{1,2})?$/.test(value)) return 0;
  const [whole, fraction = ""] = value.split(".");
  return Number(whole)*100 + Number(fraction.padEnd(2,"0"));
}

type Props = {
  children:ReactNode;
  initialMode:"exchange"|"refund";
  reasons:string[];
  location:string;
  handledBy:string;
  saleTotal:number|null;
  original:{id:number;token:string;date:string;credit:number;canceled:number};
  imported?:{key:string;total:number|null};
  version:string;request:string;today:string;
  laptops:{token:string;label:string}[];
  upgrades:{id:string;category:string;label:string}[];
  accounts:{id:number;name:string;method:string}[];
};

export function ReplacementForm({children,initialMode,location,handledBy,saleTotal,original,imported,version,request,today,laptops,upgrades,accounts,reasons}:Props) {
  const [state, action, pending] = useActionState(settleReplacement,{});
  const [mode,setMode] = useState(initialMode);
  const [reason,setReason]=useState("");
  const [reviewing,setReviewing] = useState(false);
  const [replacementSearch,setReplacementSearch] = useState("");
  const [showLaptops,setShowLaptops] = useState(false);
  const [highlightedLaptop,setHighlightedLaptop] = useState(-1);
  const laptopField = useRef<HTMLInputElement>(null);
  const laptopListId = useId();
  const [replacementToken,setReplacementToken] = useState("");
  const searchTerms = replacementSearch.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matchingLaptops = searchTerms.length ? laptops.filter(({token,label}) => {
    const searchable = `${token} ${label}`.toLowerCase();
    return searchTerms.every((term) => searchable.includes(term));
  }) : laptops;
  const selectedLaptop = laptops.find((laptop) => laptop.token === replacementToken);
  const [price,setPrice] = useState("");
  const [components,setComponents] = useState({RAM:{id:"",price:""},SSD:{id:"",price:""}});
  const [originalTotal,setOriginalTotal] = useState("");
  const [originalPaid,setOriginalPaid] = useState("");
  const originalPrice = imported ? imported.total ?? minorUnits(originalTotal) : saleTotal;
  const credit = imported ? minorUnits(originalPaid) : original.credit;
  const canceled = imported ? Math.max(0,(originalPrice ?? 0)-credit) : original.canceled;
  const validImported = !imported || (originalPrice !== null && originalPrice > 0 && originalPaid !== "" && credit <= originalPrice);
  const exchange = mode === "exchange";
  const total = exchange ? minorUnits(price) + Object.values(components).reduce((sum,item) => sum + (item.id ? minorUnits(item.price) : 0),0) : 0;
  const due = Math.max(0,total-credit);
  const refund = Math.max(0,credit-total);
  const accountOptions = accounts.map((account) => <option key={account.id} value={account.id}>{account.name} · {account.method}</option>);

  useEffect(() => {
    laptopField.current?.setCustomValidity(replacementSearch.trim() && !selectedLaptop ? "Choose an available laptop from the matches." : "");
  }, [exchange,replacementSearch,selectedLaptop]);

  function chooseLaptop(token: string) {
    setReplacementSearch(token);
    setReplacementToken(token);
    setShowLaptops(false);
    setHighlightedLaptop(-1);
    setReviewing(false);
  }

  return <form action={action} className="replacement-workflow" onChange={() => setReviewing(false)} onSubmit={(event) => {
    if (!reviewing) event.preventDefault();
  }}>
    <fieldset className="replacement-modes" aria-label="Resolution">
      {replacementModes.map((option) => <label key={option.value} className="replacement-mode" data-selected={mode === option.value}>
        <input type="radio" name="mode" value={option.value} checked={mode === option.value} onChange={() => setMode(option.value)}/>
        <StoreIcon name={option.icon}/>
        <strong>{option.title}</strong>
        <span>{option.description}</span>
      </label>)}
    </fieldset>
    <input type="hidden" name="sale" value={original.id}/>
    <input type="hidden" name="token" value={original.token}/>
    <input type="hidden" name="version" value={version}/>
    <input type="hidden" name="request" value={request}/>
    <input type="hidden" name="credit" value={credit}/>
    <input type="hidden" name="canceled" value={canceled}/>
    <input type="hidden" name="total" value={total}/>
    <section className="replacement-panel" aria-labelledby="replacement-transaction">
      <h2 id="replacement-transaction">01 — Transaction Details</h2>
      <div className="replacement-grid">
        <DateInput className="admin-field" name="date" label="Transaction date" defaultValue={today} min={original.date} onDateChange={() => setReviewing(false)} required/>
        <label className="admin-field">Receiving location<input readOnly value={location}/></label>
      </div>
      <label className="admin-field">Handled by<input readOnly value={handledBy}/></label>
    </section>

    <section className="replacement-panel" aria-labelledby="replacement-original">
      <h2 id="replacement-original">02 — Customer &amp; Original Sale</h2>
      {children}
      {imported && <>
        <input type="hidden" name="imported" value={imported.key}/>
        {imported.total === null ? <label className="admin-field">Original sale price
          <input name="originalTotal" type="number" min="0.01" max="99999999.99" step="0.01" required value={originalTotal} onChange={(event) => setOriginalTotal(event.target.value)}/>
        </label> : <p>Original sale price {currency.format(imported.total/100)}</p>}
        <label className="admin-field">Amount the customer actually paid
          <input name="originalPaid" type="number" min="0" max={((originalPrice ?? 0)/100).toFixed(2)} step="0.01" required value={originalPaid} onChange={(event) => setOriginalPaid(event.target.value)}/>
        </label>
      </>}
    </section>

    <section className="replacement-panel" aria-labelledby="replacement-return">
      <h2 id="replacement-return">03 — Returning Laptop</h2>
      {reasons.length>0&&<label className="admin-field">Suggested Reason<select value="" onChange={(event)=>{if(event.target.value){setReason(event.target.value);setReviewing(false);}}}>
        <option value="">Choose a reason</option>{reasons.map((item)=><option key={item}>{item}</option>)}
      </select></label>}
      <label className="admin-field">Reason for return and reported problem
        <textarea name="reason" value={reason} onChange={(event)=>{setReason(event.target.value);setReviewing(false);}} maxLength={500} required placeholder="Describe the issue with the returned laptop"/>
      </label>
      <div className="replacement-grid">
        <label className="admin-field">Receiving condition<input readOnly value="Service"/></label>
        <label className="admin-field">Next status<input readOnly value="Inspection Pending"/></label>
      </div>
      <div className="replacement-amount"><span>Return credit</span><strong>{currency.format(credit/100)}</strong></div>
    </section>
    {exchange && <section className="replacement-panel" aria-labelledby="replacement-laptop">
      <h2 id="replacement-laptop">04 — Replacement Laptop</h2>
      <div className="replacement-token-picker">
        <label className="admin-field">Select new token
          <input ref={laptopField} role="combobox" autoComplete="off" aria-autocomplete="list"
            aria-expanded={showLaptops && matchingLaptops.length > 0}
            aria-controls={showLaptops && matchingLaptops.length ? laptopListId : undefined}
            aria-activedescendant={showLaptops && matchingLaptops[highlightedLaptop] ? `${laptopListId}-${highlightedLaptop}` : undefined}
            required value={replacementSearch} placeholder="Type a token number or model name"
            onFocus={() => setShowLaptops(true)} onBlur={() => {
              setShowLaptops(false);
              setHighlightedLaptop(-1);
            }}
            onChange={(event) => {
              const query = event.target.value;
              const exact = laptops.find(({token}) => token.toLowerCase() === query.trim().toLowerCase());
              setReplacementSearch(query);
              setReplacementToken(exact?.token ?? "");
              setShowLaptops(true);
              setHighlightedLaptop(-1);
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape" && showLaptops) {
                event.preventDefault();
                setShowLaptops(false);
                setHighlightedLaptop(-1);
              } else if (["ArrowDown","ArrowUp"].includes(event.key) && matchingLaptops.length) {
                event.preventDefault();
                const next = event.key === "ArrowDown"
                  ? Math.min(highlightedLaptop + 1,matchingLaptops.length - 1)
                  : Math.max(0,(highlightedLaptop === -1 ? matchingLaptops.length : highlightedLaptop) - 1);
                setShowLaptops(true);
                setHighlightedLaptop(next);
                requestAnimationFrame(() => document.getElementById(`${laptopListId}-${next}`)?.scrollIntoView({block:"nearest"}));
              } else if (event.key === "Enter" && showLaptops) {
                event.preventDefault();
                const match = matchingLaptops[highlightedLaptop] ?? (matchingLaptops.length === 1 ? matchingLaptops[0] : undefined);
                if (match) chooseLaptop(match.token);
              }
            }}/>
        </label>
        <input type="hidden" name="replacement" value={replacementToken}/>
        {showLaptops && matchingLaptops.length > 0 && <ul className="replacement-token-options" id={laptopListId} role="listbox" aria-label="Available replacement laptops">
          {matchingLaptops.map((item,index) => <li key={item.token} id={`${laptopListId}-${index}`} role="option"
            aria-selected={replacementToken === item.token} data-highlighted={index === highlightedLaptop}
            onPointerDown={(event) => event.preventDefault()} onClick={() => chooseLaptop(item.token)}>
            <strong>{item.token}</strong><span>{item.label}</span>
          </li>)}
        </ul>}
        {showLaptops && !matchingLaptops.length && <p role="status" className="replacement-no-matches">No available laptops match that token or model.</p>}
      </div>
      {selectedLaptop && <div className="replacement-device">
        <StoreIcon name="history"/><div><small>Token {selectedLaptop.token}</small><strong>{selectedLaptop.label}</strong></div>
      </div>}
      <label className="admin-field">New selling price (₹)<input name="price" required inputMode="decimal" pattern="[0-9]{1,8}([.][0-9]{1,2})?" value={price} onChange={(event) => setPrice(event.target.value)}/></label>
      <div className="replacement-grid">
        {(["RAM","SSD"] as const).map((category) => <div className="replacement-upgrade" key={category}>
          <label className="admin-field">Installed {category} upgrade<select name={category} value={components[category].id} onChange={(event) => {
            const id = event.target.value;
            setComponents((items) => ({...items,[category]:{id,price:""}}));
          }}>
            <option value="">No upgrade</option>
            {upgrades.filter((item) => item.category === category).map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select></label>
          {components[category].id && <label className="admin-field">{category} upgrade price
            <input name={category+"Price"} required inputMode="decimal" pattern="[0-9]{1,8}([.][0-9]{1,2})?" value={components[category].price} onChange={(event) => {
              const amount = event.target.value;
              setComponents((items) => ({...items,[category]:{...items[category],price:amount}}));
            }}/>
          </label>}
        </div>)}
      </div>
    </section>}
    <section className="replacement-panel" aria-labelledby="replacement-summary">
      <h2 id="replacement-summary">{exchange ? "05" : "04"} — Financial Summary</h2>
      <dl className="replacement-summary" aria-live="polite">
        {originalPrice !== null && <div><dt>Original sale amount</dt><dd>{currency.format(originalPrice/100)}</dd></div>}
        <div><dt>Return credit</dt><dd>{currency.format(credit/100)}</dd></div>
        {exchange && <div><dt>Replacement selling price</dt><dd>{currency.format(total/100)}</dd></div>}
        {canceled > 0 && <div><dt>Unpaid balance canceled</dt><dd>{currency.format(canceled/100)}</dd></div>}
        <div className="replacement-balance"><dt>{refund > 0 || !exchange ? "Refund to customer" : "Additional payment"}</dt><dd>{currency.format((refund || due)/100)}</dd></div>
      </dl>
      <div className="replacement-payment-fields">
        {due > 0 && <label className="admin-field">Receiving account<select name="paymentAccount" required defaultValue="">
          <option value="">Choose an account</option>{accountOptions}
        </select></label>}
        {refund > 0 && <label className="admin-field">Refund account<select name="refundAccount" required defaultValue="">
          <option value="">Choose the account paying the refund</option>{accountOptions}
        </select></label>}
        <label className="admin-field">Payment reference<input name="reference" maxLength={150} placeholder="Enter payment or refund reference"/></label>
      </div>
    </section>
    {reviewing && <section className="replacement-panel replacement-review" aria-live="polite">
      <h2>{exchange ? "Review replacement" : "Review refund"}</h2>
      <p>Return token {original.token}{exchange && selectedLaptop ? ` and issue token ${selectedLaptop.token}` : ""}.</p>
      <p>{refund > 0 || !exchange ? "Refund to customer" : "Additional payment"} {currency.format((refund || due)/100)}.</p>
      <button type="button" onClick={() => setReviewing(false)}>Back to editing</button>
    </section>}
    {state.error && <p role="alert" className="replacement-error">{state.error}</p>}
    <button type={reviewing ? "submit" : "button"} className="admin-primary replacement-submit" onClick={(event) => {
      if (!reviewing && event.currentTarget.form?.reportValidity()) setReviewing(true);
    }} disabled={pending || !validImported || (exchange && !laptops.length)}>
      {pending ? "Recording…" : reviewing ? (exchange ? "Confirm exchange" : "Confirm return and refund") : (exchange ? "Preview replacement" : "Preview refund")}
    </button>
  </form>;
}
