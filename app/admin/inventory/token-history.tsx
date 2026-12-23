import { CustomerReturnShare } from "@/app/admin/components/whatsapp-share";
import { serviceAndQCLabel } from "@/lib/service-workflow";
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
  "serial number", "serial no.", "remarks", "service issues", "condition", "current condition", "location", "current location", "status", "received date", "sold amount",
  ...priceLabels.map((label) => label.toLowerCase()),
]);

export function TokenOverview({ token, unit, events, children, serviceIssues }: {
  token: string; unit?: Unit; events: InventoryEvent[]; children?: ReactNode; serviceIssues?:{issues:string[];remarks:string};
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
  const remarks=serviceIssues?.remarks ?? unit?.remarks;
  if(remarks)specifications.push(["Remarks",remarks]);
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
      ] as const).map(([label, value, icon]) => <div key={label}
        data-condition={icon==="condition"&&value?.trim().toLowerCase()==="service"?"service":undefined}>
        <dt><span className="token-current-icon"><StoreIcon name={icon}/></span>{label}</dt>
        <dd>{recorded(value)}</dd>
      </div>)}
    </dl>
    {Boolean(serviceIssues?.issues.length)&&<section className="token-service-issues" aria-labelledby="token-issues-heading">
      <h3 id="token-issues-heading">Service issues</h3>
      <ul>{serviceIssues?.issues.map(issue=><li key={issue}
        data-qc-pending={issue.trim().toLowerCase()==="qc pending"?true:undefined}>{issue}</li>)}</ul>
    </section>}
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

export function InventoryTransactionSummary({event,expandable=false}:{event:InventoryEvent;expandable?:boolean}) {
  const fields = new Map(Object.entries(event.details ?? {}).map(([key,value])=>[key.toLowerCase(),recorded(value)]));
  const read = (...keys:string[]) => keys.map(key=>fields.get(key.toLowerCase())).find(Boolean);
  const componentUpgrade = (part:string) => read(part+" Upgrade") ||
    (event.after?.[part] && event.before?.[part]!==event.after[part] && /component|upgrade|service done/i.test(event.type)
      ? [event.before?.[part],event.after[part]].filter(Boolean).join(" → ") : undefined);
  const payments = event.payments?.length ? event.payments : simplePayment(read("Payment Details"));
  const accounts = [...new Set(payments.map(payment=>recorded(payment.account)).filter(Boolean))];
  const sale = activityTitle(event.type)==="Sale";
  const location = activityLocation(event.type,event.from,event.to);
  const displayedLocation = location.split(" → ").map(locationLabel).join(" → ") || read("Location") || (sale ? read("Selling Location","Customer Location") : undefined);
  const changed = (part:string) => {
    const before = recorded(event.before?.[part]);
    const after = recorded(event.after?.[part]);
    return after && before.toLowerCase()!==after.toLowerCase() ? (before ? before+" → "+after : after) : undefined;
  };
  const componentFields = (part:string):Field => [
    Object.hasOwn(event.before ?? {},part) ? part+" Change" : part,
    Object.hasOwn(event.before ?? {},part) ? changed(part) : event.after?.[part],
  ];
  const combined=event.type===serviceAndQCLabel;
  const qc = combined||/^QC (Completion|Failed)$/i.test(event.type);
  const pending = /^(QC Pending|Pending QC)$/i.test(event.type) || read("QC Status")==="Pending";
  const stockIn = /^Stock IN$/i.test(event.type);
  const move = /^(?:Stock Transfer|Stock Move|Service Stock Move|Service Move|Transfer Received)$/i.test(event.type);
  const summary:Field[] = sale ? [
    ["Customer Name",read("Customer Name","Customer")],
    ["Phone Number",read("Phone Number","Phone","Contact Number")],
    ["RAM Upgrade",componentUpgrade("RAM")],
    ["SSD Upgrade",componentUpgrade("SSD")],
    ["Amount",amount(event.amount) || read("Sale Amount","Sold Amount","Amount")],
    ["Payment Account",accounts.join(" / ") || read("Payment Account","Receiving Account")],
    ["Reference",read("Customer Reference","Referral","Reference")],
    ["Bargain",read("Bargaining Category","Bargain","Bargaining")],
    ["Location",displayedLocation],
    ...(read("Original sale token")?([["Original sale token",read("Original sale token")]] as Field[]):[]),
  ] : qc ? [
    ...(combined?([["Service Done By",read("Service Done By")],["Service Issues",read("Identified Problems")]] as Field[]):[]),
    ["QC Done By",read("QC Done By","QC Checked By","Inspector") || event.actor],
    ["QC result",read("Result") || (event.type==="QC Failed"?"Fail":"Pass")],
    ["Condition After QC",event.after?.condition || event.condition],
    componentFields("RAM"),
    componentFields("SSD"),
    ["OS Installation",read("OS Installation")],
    ["Location",displayedLocation],
    ["Remarks",event.notes],
  ] : pending ? [
    ["QC Status","Pending"],
    ["OS Installation",read("OS Installation")],
    ["Recorded By",event.actor],
    ["Location",displayedLocation],
    ["Service Issues",read("Identified Problems","Problem","Issue")],
    ["Remarks",event.notes],
  ] : stockIn ? [
    ["Received By",read("Received By","Receiving By") || event.actor],
    ["Receiving Location",event.to ? locationLabel(event.to) : read("Location")],
    ["Source",event.from ? locationLabel(event.from) : read("Supplier","Source")],
    ["Quantity",event.qty?.toString()],
    ["Processor",event.processor],
    ["RAM",event.ram],
    ["SSD",event.ssd],
    ["Condition",event.condition],
    ["Remarks",event.notes],
  ] : move ? [
    ["From",event.from ? locationLabel(event.from) : undefined],
    ["To",event.to ? locationLabel(event.to) : undefined],
    ["Destination",read("Destination")],
    ["Purpose",read("Purpose")],
    ["Quantity",event.qty?.toString()],
    ["Sent through",read("Sent through")],
    ["Carrier",read("Carrier","Carrier Name")],
    ["Received By",read("Received by")],
    ["Remarks",event.notes],
  ] : [
    ["Recorded By",event.actor],
    ["Location",displayedLocation],
    ["Quantity",event.qty?.toString()],
    ["Condition",event.condition],
    ["RAM Change",changed("RAM")],
    ["SSD Change",changed("SSD")],
    ["Remarks",event.notes],
  ];
  const visible = sale ? summary : summary.filter(([,value])=>recorded(value));
  if (!visible.length) return null;
  const content=<dl className="token-history-fields transaction-summary-fields">
    {visible.map(([label,value])=><div key={label}><dt>{label}</dt><dd className={label==="Service Issues"?"transaction-service-issues":undefined}>{recorded(value) || "-"}</dd></div>)}
  </dl>;
  return expandable?<details open={qc||stockIn||move||undefined}><summary>Transaction summary</summary>{content}</details>:content;
}

const timelineTransactionTypes = new Set([
  "Stock IN", "Stock Transfer", "Stock Move", "Stock OUT / Sale", "Service Done", serviceAndQCLabel, "QC Completion", "Customer Return", "Service Move", "Service Stock Move",
]);

export function StockTransactionTimeline({ events, q }: { events: InventoryEvent[]; q: InventoryQuery }) {
  const transactions = events.filter((event) => timelineTransactionTypes.has(event.type));
  const oldest = q.historyOrder === "oldest";
  const order = oldest
    ? transactions.filter((event) => event.date).reverse().concat(transactions.filter((event) => !event.date))
    : transactions;
  const self = inventoryUrl({ token: q.token, product: q.product });
  const route = q.product ? { view: "products", product: q.product, module: q.module } : { token: q.token, edit: q.edit };
  return <section id="inventory-history" className="token-history" aria-labelledby="token-history-heading">
    <div className="inventory-panel-title">
      <h2 id="token-history-heading">Transaction History</h2>
      {(transactions.length > 1 || q.txLocation) && <div className="inventory-actions inventory-print-hide" aria-label="Timeline controls">
        {q.txLocation && <Link href={inventoryUrl({ ...route, historyOrder: q.historyOrder }) + "#inventory-history"}>Show all locations</Link>}
        {transactions.length > 1 && <Link href={inventoryUrl({ ...route, txLocation: q.txLocation, historyOrder: oldest ? undefined : "oldest" }) + "#inventory-history"}>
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
            <h3><TransactionType type={event.type} href={event.kind==="laptop"&&event.type==="QC Completion"&&!event.href?.startsWith("/admin/service?qc=1")
              ? "/admin/service?"+new URLSearchParams({qc:"1",q:event.item})
              : event.href!==self ? event.href : undefined}/></h3>
            {event.date && <time dateTime={event.date}>{displayDate(event.date)}</time>}
          </header>
          {recorded(event.actor) && <p className="token-event-employee">Employee: {recorded(event.actor)}</p>}
          {eventDescription(event) && <p className="token-event-description">{eventDescription(event)}</p>}
          <InventoryTransactionSummary event={event} expandable/>
          {event.type==="Customer Return"&&<div className="inventory-actions inventory-print-hide">
            <CustomerReturnShare token={event.item} date={event.date} model={event.itemName} location={event.to} condition={event.condition} reason={event.notes}
              customer={event.details?.Customer} phone={event.details?.Phone} saleDate={event.details?.["Original sale date"]} originalToken={event.details?.["Original sale token"]}/>
          </div>}
        </article>
      </li>)}
    </ol> : <p>{q.txLocation ? `No transactions recorded at ${locationLabel(q.txLocation)}.` : `No transactions have been recorded for this ${q.product ? "product" : "token"}.`}</p>}
  </section>;
}
