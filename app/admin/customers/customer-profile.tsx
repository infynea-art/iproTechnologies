import { paymentDisplayLookup,recordPayments } from "@/lib/record-payments";
import { RecordPaymentList } from "@/app/admin/record-payment-list";
import { recordDetails } from "@/lib/record-display";
import { componentActions } from "@/lib/workspace-components";
import Link from "next/link";
import { StoreIcon } from "@/app/store-icon";
import { displayDate, parseDisplayDate } from "@/lib/date-format";
import { dateToday, locationLabel, type ServiceEvent } from "@/lib/service-workflow";
import { customerLocation, customerPurchaseDetails, customerServiceHistory, type CustomerProfile, type CustomerPayment } from "@/lib/customer-details";

const currency = new Intl.NumberFormat("en-IN", {
  style: "currency", currency: "INR", minimumFractionDigits: 0, maximumFractionDigits: 2,
});
const dayLabel = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const workspaceDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Kolkata" });
const money = (amount: number) => currency.format(amount / 100);
const missing = "Not recorded";
type Purchase = CustomerProfile["purchases"][number];
type Icon = Parameters<typeof StoreIcon>[0]["name"];
type HistoryEntry = { key: string; date: string; time: number; title: string; description: string; icon: Icon; tone: string; href: string; purchase?: Purchase };
type PurchasedProduct = { key: string; purchaseKey: string; name: string; description: string; date: string;
  amount: number | null; quantity: number | null; warranty?: string; href: string; icon: Icon };

function formatDay(date: string) {
  const iso = parseDisplayDate(displayDate(date));
  return iso ? dayLabel.format(new Date(iso + "T00:00:00Z")) : missing;
}

const serviceLabels: Partial<Record<ServiceEvent["action"], { title: string; icon: Icon; tone: string }>> = {
  receive: { title: "Service Received", icon: "box", tone: "service" },
  inspect: { title: "Inspection", icon: "condition", tone: "service" },
  work: { title: "Service Work", icon: "tools", tone: "service" },
  send: { title: "Sent to Outside Service", icon: "transfer", tone: "service" },
  return: { title: "Received from Outside Service", icon: "transfer", tone: "service" },
  complete: { title: "Service Done", icon: "tools", tone: "service" },
  qc: { title: "QC Result", icon: "condition", tone: "service" },
  bill: { title: "Service Bill", icon: "wallet", tone: "service" },
  pay: { title: "Service Payment", icon: "wallet", tone: "complete" },
  deliver: { title: "Laptop Delivered", icon: "box", tone: "complete" },
};

function warrantyLabel(warranty: string | undefined, today: string) {
  if (!warranty) return "";
  const date = /^(?:(?:warranty\s+)?(?:until|expires|expiry|expiration)\s+)?(\d{4}-\d{2}-\d{2}|\d{1,2}[/-]\d{1,2}[/-]\d{4})$/i.exec(warranty.trim())?.[1];
  const expiry = date && parseDisplayDate(displayDate(date));
  if (!expiry) return warranty;
  return expiry >= today ? "Warranty Active" : "Warranty Expired";
}

function stockHref(id: string, kind: string) {
  return "/admin/inventory?" + new URLSearchParams({ [kind === "laptop" ? "token" : "product"]: id });
}

function purchasedProducts(customer: CustomerProfile, lines: ReturnType<typeof customerPurchaseDetails>["lines"]): PurchasedProduct[] {
  return customer.purchases.flatMap((purchase): PurchasedProduct[] => {
    const { sale, fields } = purchase;
    if (sale) return lines.filter((line) => line.sale_id === sale.id).map((line,index) => {
      const item = JSON.parse(line.snapshot) as {name?:string;configuration?:string;serial?:string;warranty?:string;installedOn?:string;};
      const laptop = line.kind === "laptop";
      return {
        key: `${purchase.key}-${index}`, purchaseKey: purchase.key, name: item.name || line.stock_id,
        date: purchase.date, amount: line.unit_price * line.quantity, quantity: line.quantity,
        description: [`${laptop ? "Token" : "Product"} ${line.stock_id}`, item.configuration?.replaceAll(" / ", " · "),
          item.serial && `Serial ${item.serial}`, item.installedOn && `Installed on token ${item.installedOn}`, line.quantity > 1 && `Qty ${line.quantity}`].filter(Boolean).join(" · "),
        warranty: item.warranty, href: stockHref(line.stock_id,line.kind), icon: laptop ? "laptop" : "box",
      };
    });
    const token = fields["Token NO."] || fields["Token No."];
    const product = fields["Product ID"];
    const recordedQty = Number(fields.QTY || fields.Quantity || fields.Qty);
    const tokens = token?.split(/[,;\n]/).map((value) => value.trim()).filter(Boolean) ?? [];
    const quantity = Number.isInteger(recordedQty) && recordedQty > 0 ? recordedQty : tokens.length || null;
    return [{
      key: purchase.key, purchaseKey: purchase.key,
      name: fields["Model / Product"] || [fields.Brand,fields.Series,fields.Model].filter(Boolean).join(" ") || fields["Product Name"] || product || token || "Purchased item",
      date: purchase.date, amount: purchase.total, quantity,
      description: [token ? `Token ${token}` : product && `Product ${product}`, fields.Processor,fields.RAM,fields.SSD].filter(Boolean).join(" · "),
      warranty: fields["Warranty Until"] || fields["Warranty Expiry"] || fields.Warranty,
      href: purchase.href, icon: token ? "laptop" : "box",
    }];
  });
}

export function CustomerProfileRecord({ customer }: { customer: CustomerProfile }) {
  const { lines, payments } = customerPurchaseDetails(customer);
  const service = customerServiceHistory(customer);
  const products = purchasedProducts(customer,lines);
  const quantity = products.reduce((sum,item) => sum + (item.quantity ?? 0),0);
  const amounts = customer.purchases.flatMap((purchase) => purchase.total === null ? [] : [purchase.total]);
  const purchaseValue = amounts.length ? money(amounts.reduce((sum,amount) => sum + amount,0)) : missing;
  const outstanding = customer.purchases.reduce((sum, {sale}) => sum + (sale?.outstanding ?? 0),service.outstanding);
  const reference = customer.purchases.find(({sale,fields})=>sale&&fields.reference)?.fields.reference;
  const location = customerLocation(customer);
  const customerCategory = customer.bargaining ? `${customer.bargaining} Customer` : "";
  const today = dateToday();
  const history: HistoryEntry[] = customer.purchases.map((purchase) => ({
    key: purchase.key, date: purchase.date, time: 0, title: "New Purchase", icon: "cart", tone: "purchase",
    description: [products.filter((item) => item.purchaseKey === purchase.key).map(({name}) => name).join(", "),
      purchase.total !== null && money(purchase.total)].filter(Boolean).join(" · "),
    href: purchase.href, purchase,
  }));
  for (const { jobId, device, intake, event } of service.events) {
    const label = serviceLabels[event.action];
    if (!label) continue;
    const received = event.payments?.reduce((sum,payment) => sum + payment.amount,0);
    const deviceName = [device.brand,device.model].filter(Boolean).join(" ");
    const description = event.action === "pay" && received !== undefined
      ? `${money(Math.abs(received))} ${received < 0 ? "refunded" : "received"}`
      : event.action === "receive" ? [deviceName,intake.problem || event.detail.problem].filter(Boolean).join(" · ")
        : event.detail.work || event.detail.resolved || event.detail.remarks || deviceName;
    history.push({ ...label, key: event.id, date: event.detail.date || (event.at ? workspaceDate.format(new Date(event.at)) : ""),
      time: event.at, description, href: "/admin/service?" + new URLSearchParams({job:jobId}) });
  }
  for(const move of service.components) {
    history.push({
      key:move.id,date:move.date,time:move.recorded_at*1000,title:componentActions[move.input.action],icon:"memory",tone:"service",
      description:[move.input.product,...move.units.map((unit)=>`${unit.field} ${unit.before||"None"} → ${unit.after||"None"}`)].join(" · "),
      href:`/admin/components?view=history&entry=${move.id}`,
    });
  }
  history.sort((a,b) => b.date.localeCompare(a.date) || b.time - a.time);

  return <article className="customer-record">
    <section className="customer-profile" aria-labelledby="customer-name">
      <div className="customer-profile-heading">
        <span className="customer-person-icon"><StoreIcon name="profile"/></span>
        <div>
          <h2 id="customer-name">{customer.name || "Unnamed customer"}</h2>
          {(location || reference) && <p>{[location && locationLabel(location),reference].filter(Boolean).join(" · ")}</p>}
          {customerCategory && <p className="customer-category" data-category={customer.bargaining.toLowerCase()}>{customerCategory}</p>}
          {customer.email && <a className="customer-email" href={`mailto:${customer.email}`}>{customer.email}</a>}
        </div>
      </div>
      {customer.phone ? <div className="customer-contact" aria-label="Contact options">
        <a href={`tel:+91${customer.phone}`}><StoreIcon name="phone"/>Call</a>
        <a href={`https://wa.me/91${customer.phone}`} target="_blank" rel="noopener noreferrer"><StoreIcon name="chat"/>WhatsApp</a>
      </div> : <p className="customer-phone-missing">Phone {missing.toLowerCase()}</p>}
      <dl className="customer-metrics">
        <div data-tone="products"><dt>Products Purchased</dt><dd>{quantity || (products.length ? missing : "0")}</dd></div>
        <div data-tone="value"><dt>Purchase Value</dt><dd>{purchaseValue}</dd></div>
        <div data-tone="service"><dt>Service Charges</dt><dd>{money(service.charges)}</dd></div>
        <div data-tone={outstanding > 0 ? "outstanding" : "settled"}><dt>Outstanding</dt><dd>{money(outstanding)}</dd></div>
      </dl>
    </section>

    <section className="customer-products" aria-labelledby="customer-purchases">
      <h2 id="customer-purchases">Purchased Products</h2>
      {products.length ? <ul>{products.map((item) => {
        const warranty = warrantyLabel(item.warranty,today);
        return <li key={item.key}><Link href={item.href} className="customer-product">
          <div className="customer-product-body">
            <StoreIcon name={item.icon}/>
            <div><strong>{item.name}</strong>
              {item.description && <p>{item.description}</p>}
              <p>Purchased: {formatDay(item.date)}</p>
            </div>
            <span className="customer-product-chevron" aria-hidden="true">›</span>
          </div>
          <div className="customer-product-footer">
            <strong>{item.amount === null ? missing : money(item.amount)}</strong>
            {warranty && <span className="customer-warranty" data-active={warranty === "Warranty Active" || undefined}>{warranty}</span>}
          </div>
        </Link></li>;
      })}</ul> : <p>No purchased products recorded.</p>}
    </section>

    <section className="customer-history" aria-labelledby="customer-history-heading">
      <h2 id="customer-history-heading">Customer History</h2>
      {history.length ? <ol className="customer-timeline">{history.map((entry) =>
        <li key={entry.key} data-tone={entry.tone}>
          <span className="customer-timeline-icon"><StoreIcon name={entry.icon}/></span>
          <div>
            <p className="customer-event-date">{formatDay(entry.date)}</p>
            <Link className="customer-event-title" href={entry.href}>{entry.title}</Link>
            {entry.description && <p className="customer-event-description">{entry.description}</p>}
            {entry.purchase && <PurchaseDetails purchase={entry.purchase}
              payments={payments.filter((payment) => payment.sale_id === entry.purchase?.sale?.id)}/>}
          </div>
        </li>)}</ol> : <p>No customer history recorded.</p>}
    </section>
  </article>;
}

function PurchaseDetails({ purchase, payments }: { purchase: Purchase; payments: CustomerPayment[] }) {
  const { sale, fields } = purchase;
  return <details className="customer-purchase-details">
    <summary>{sale ? "View sale and payment details" : "View original purchase details"}</summary>
    <dl className="customer-detail-fields">
      {sale ? <>
        <div><dt>Invoice</dt><dd><Link href={purchase.href}>{purchase.reference}</Link></dd></div>
        <div><dt>Sale location</dt><dd>{locationLabel(sale.location) || missing}</dd></div>
        <div><dt>Received</dt><dd>{money(sale.received)}</dd></div>
        <div><dt>Outstanding</dt><dd>{money(sale.outstanding)}</dd></div>
        {sale.discount > 0 && <div><dt>Discount</dt><dd>{money(sale.discount)}</dd></div>}
        {sale.outstanding > 0 && <>
          <div><dt>Due date</dt><dd>{formatDay(sale.expected_on || "")}</dd></div>
          <div><dt>Outstanding reason</dt><dd>{sale.outstanding_reason || missing}</dd></div>
        </>}
        <div><dt>Salesperson</dt><dd>{sale.seller || missing}</dd></div>
        {(["name","phone","email","location","reference","bargaining","remarks"] as const).filter((key) => fields[key]).map((key) =>
          <div key={key}><dt>{key[0].toUpperCase()+key.slice(1)}</dt><dd>{fields[key]}</dd></div>)}
      </> : recordDetails(fields,"New Sale").map(([label,value]) =>
        <div key={label}><dt>{label}</dt><dd>{label === "Date" ? formatDay(value) : value}</dd></div>)}
    </dl>
    {sale && <>
      {payments.length ? <ul className="customer-payments">{payments.map((payment,index) => <li key={index}>
        <strong>{money(payment.amount)}</strong>
        <span>{[formatDay(payment.received_on),payment.method,payment.account !== payment.method && payment.account].filter(Boolean).join(" · ")}</span>
        <small>{[payment.reference,payment.employee,payment.remarks].filter(Boolean).join(" · ")}</small>
      </li>)}</ul> : <p>No payments recorded.</p>}
      <Link href={purchase.href + "?tab=payments#sale-payments"}>Open sale payments</Link>
    </>}
    {!sale&&<>
      <RecordPaymentList payments={recordPayments(paymentDisplayLookup(),new URL(purchase.href,"http://localhost").searchParams.get("batch")??"",fields)}/>
      <Link href={purchase.href}>View sale</Link>
    </>}
  </details>;
}
