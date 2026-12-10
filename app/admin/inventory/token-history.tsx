import { activityLocation,activityTitle,simplePayment,transactionTone } from "@/lib/record-display";
import { TransactionType } from "@/app/admin/components/transaction-type";
import type { ReactNode } from "react";
import Link from "next/link";
import { StoreIcon } from "@/app/store-icon";
import { displayDate } from "@/lib/date-format";
import { locationLabel } from "@/lib/service-workflow";
import { inventoryUrl, priceLabels, type InventoryEvent, type InventoryQuery, type ProductStock, type Unit } from "@/lib/workspace-inventory";

const currency = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });
type Field = readonly [label: string, value: string | null | undefined];

function recorded(value: Field[1]) {
  const text = value?.trim();
  return text && !/^(?:—|-|unverified(?: location)?|not recorded)$/i.test(text) ? text : "";
}

function amount(value: number | null | undefined) {
  return typeof value === "number" && Number.isFinite(value) ? currency.format(value) : undefined;
}

function recordedPrice(value: string | undefined) {
  return value && /^\d+(?:\.\d+)?$/.test(value) ? amount(Number(value)) : value;
}

function HistoryFields({ fields, highlighted = false }: { fields: Field[]; highlighted?: boolean }) {
  return <dl className="token-history-fields">
    {fields.filter(([,value])=>recorded(value)).map(([label, value]) => <div key={label} data-highlighted={highlighted || undefined}><dt>{label}</dt><dd>{recorded(value)}</dd></div>)}
  </dl>;
}

const excludedSpecifications = new Set([
  "token no.", "token number", "brand", "series", "model", "processor", "variant", "ram", "ssd",
  "serial number", "serial no.", "condition", "current condition", "location", "current location", "status", "received date", "sold amount",
  ...priceLabels.map((label) => label.toLowerCase()),
]);

export function TokenOverview({ token, unit, events, children }: {
  token: string; unit?: Unit; events: InventoryEvent[]; children?: ReactNode;
}) {
  const receipt = [...events].reverse().find((event) => event.type === "Stock IN" && event.countsForAnalysis !== false);
  const effectiveReceiptDate = receipt && (events.find((event) => receipt.href && event.href === receipt.href &&
    event.type === "Stock IN Correction")?.after?.Date || receipt.date);
  const sale = events.find((event) => (event.type === "Stock OUT / Sale" && event.countsForAnalysis !== false) || event.type === "Replacement Issued");
  const specifications: Field[] = [
    ["Serial Number", unit?.serial], ["Current Status", unit?.status],
    ["Received Date", displayDate(effectiveReceiptDate)], ["Final Price", recordedPrice(unit?.prices["Final Price"])],
    ...(unit?.status === "Sold" || (!unit && sale) ? [["Sold Amount", amount(sale?.amount)] as const] : []),
    ...Object.entries(unit?.fields ?? {}).filter(([label]) => !excludedSpecifications.has(label.trim().toLowerCase())),
  ];
  if (unit?.remarks && !specifications.some(([label]) => label.toLowerCase() === "remarks")) specifications.push(["Remarks", unit.remarks]);
  return <section className="token-overview" aria-labelledby="token-overview-heading">
    <h2 id="token-overview-heading">Product Overview</h2>
    <HistoryFields highlighted fields={[
      ["Token Number", token], ["Brand", unit?.brand], ["Series", unit?.series], ["Model", unit?.model],
      ["Processor", unit?.processor], ["RAM", unit?.fields.RAM], ["SSD", unit?.fields.SSD],
      ["Offer Price", recordedPrice(unit?.prices["Offer Price"])],
    ]}/>
    <dl className="token-current-details">
      {([
        ["Current Condition", unit?.condition, "condition"],
        ["Current Location", unit && locationLabel(unit.site), "pin"],
      ] as const).map(([label, value, icon]) => <div key={label}>
        <dt><span className="token-current-icon"><StoreIcon name={icon}/></span>{label}</dt>
        <dd>{recorded(value)}</dd>
      </div>)}
    </dl>
    <details className="token-specifications">
      <summary>View Full Specifications</summary>
      <HistoryFields fields={specifications}/>
    </details>
    {children}
  </section>;
}

export function ProductOverview({ product, quantities, children }: {
  product: ProductStock; quantities: Field[]; children: ReactNode;
}) {
  const fields = Object.entries(product.specifications);
  const primaryLabels = new Set(["brand", "series", "model", "processor", "ram", "ssd", "screen size", "resolution", "capacity", "ram type", "ssd type"]);
  const primary = fields.filter(([label, value]) => primaryLabels.has(label.trim().toLowerCase()) && value.trim());
  const primaryKeys = new Set(primary.map(([label]) => label));
  const offer = fields.find(([label]) => label.trim().toLowerCase() === "offer price")?.[1];
  const final = fields.find(([label]) => label.trim().toLowerCase() === "final price")?.[1];
  const specifications = fields.filter(([label]) =>
    !primaryKeys.has(label) && !["offer price", "final price"].includes(label.trim().toLowerCase()));
  return <section className="token-overview" aria-labelledby="product-overview-heading">
    <h2 id="product-overview-heading">Product Overview</h2>
    <HistoryFields highlighted fields={[
      ["Product ID", product.id], ["Category", product.category], ...primary, ["Offer Price", recordedPrice(offer)], ...quantities,
    ]}/>
    <details className="token-specifications">
      <summary>View Full Specifications</summary>
      <HistoryFields fields={[["Final Price", recordedPrice(final)], ...specifications]}/>
    </details>
    {children}
  </section>;
}

function eventIcon(type: string): Parameters<typeof StoreIcon>[0]["name"] {
  if (/return|replacement issued|reversal/i.test(type)) return "history";
  if (/sale|payment/i.test(type)) return "cart";
  if (/transfer|move/i.test(type)) return "transfer";
  if (/QC|inspection/i.test(type)) return "condition";
  if (/component|RAM|SSD/i.test(type)) return "memory";
  if (/service|work|parts/i.test(type)) return "tools";
  if (/stock in/i.test(type)) return "box";
  if (/price/i.test(type)) return "wallet";
  return "settings";
}

function eventDescription(event: InventoryEvent) {
  const route = activityLocation(event.type,event.from,event.to);
  const text = event.notes || route || (event.amount !== null ? amount(event.amount) : undefined) || "";
  return text.length > 180 ? text.slice(0, 177).trimEnd() + "…" : text;
}

export function InventoryTransactionSummary({event}:{event:InventoryEvent}) {
  const fields = new Map(Object.entries(event.details ?? {}).map(([key,value])=>[key.toLowerCase(),recorded(value)]));
  const read = (...keys:string[]) => keys.map(key=>fields.get(key.toLowerCase())).find(Boolean);
  const componentUpgrade = (part:string) => read(part+" Upgrade") ||
    (event.after?.[part] && event.before?.[part]!==event.after[part] && /component|upgrade|service done/i.test(event.type)
      ? [event.before?.[part],event.after[part]].filter(Boolean).join(" → ") : undefined);
  const payments = event.payments?.length ? event.payments : simplePayment(read("Payment Details"));
  const accounts = [...new Set(payments.map(payment=>recorded(payment.account)).filter(Boolean))];
  const sale = activityTitle(event.type)==="Sale";
  const location = activityLocation(event.type,event.from,event.to);
  const summary:Field[] = [
    ["Customer Name",read("Customer Name","Customer")],
    ["Phone Number",read("Phone Number","Phone","Contact Number")],
    ["RAM Upgrade",componentUpgrade("RAM")],
    ["SSD Upgrade",componentUpgrade("SSD")],
    ["Amount",amount(event.amount) || read("Sale Amount","Sold Amount","Amount")],
    ["Payment Account",accounts.join(" / ") || read("Payment Account","Receiving Account")],
    ["Reference",read("Customer Reference","Referral","Reference") || (!sale && !/^Record \d+$/i.test(event.reference) ? event.reference : "")],
    ["Bargain",read("Bargaining Category","Bargain","Bargaining")],
    ["Location",location.split(" → ").map(locationLabel).join(" → ") || read("Location","Selling Location","Customer Location")],
  ];
  return <dl className="token-history-fields transaction-summary-fields">
    {summary.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{recorded(value) || "-"}</dd></div>)}
  </dl>;
}

export function StockTransactionTimeline({ events, q }: { events: InventoryEvent[]; q: InventoryQuery }) {
  const oldest = q.historyOrder === "oldest";
  const order = oldest ? events.filter((event) => event.date).reverse().concat(events.filter((event) => !event.date)) : events;
  const self = inventoryUrl({ token: q.token, product: q.product });
  const route = q.product ? { view: "products", product: q.product, module: q.module } : { token: q.token, edit: q.edit };
  return <section id="inventory-history" className="token-history" aria-labelledby="token-history-heading">
    <div className="inventory-panel-title">
      <h2 id="token-history-heading">Transaction History</h2>
      {(events.length > 1 || q.txLocation) && <div className="inventory-actions inventory-print-hide" aria-label="Timeline controls">
        {q.txLocation && <Link href={inventoryUrl({ ...route, historyOrder: q.historyOrder }) + "#inventory-history"}>Show all locations</Link>}
        {events.length > 1 && <Link href={inventoryUrl({ ...route, txLocation: q.txLocation, historyOrder: oldest ? undefined : "oldest" }) + "#inventory-history"}>
          {oldest ? "Show latest first" : "Show oldest first"}
        </Link>}
      </div>}
    </div>
    {q.txLocation && <p className="token-event-employee">Location: {locationLabel(q.txLocation)}</p>}
    {order.length ? <ol className="token-timeline">
      {order.map((event) => <li key={event.key} data-transaction-tone={transactionTone(event.type)}>
        <span className="token-timeline-icon"><StoreIcon name={eventIcon(event.type)}/></span>
        <article>
          <header className="token-event-heading">
            <h3><TransactionType type={event.type} href={event.href!==self ? event.href : undefined}/></h3>
            {event.date && <time dateTime={event.date}>{displayDate(event.date)}</time>}
          </header>
          {recorded(event.actor) && <p className="token-event-employee">Employee: {recorded(event.actor)}</p>}
          {eventDescription(event) && <p className="token-event-description">{eventDescription(event)}</p>}
          <details>
            <summary>Transaction summary</summary>
            <InventoryTransactionSummary event={event}/>
          </details>
        </article>
      </li>)}
    </ol> : <p>{q.txLocation ? `No transactions recorded at ${locationLabel(q.txLocation)}.` : `No transactions have been recorded for this ${q.product ? "product" : "token"}.`}</p>}
  </section>;
}
