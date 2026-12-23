import { WhatsAppShare } from "@/app/admin/components/whatsapp-share";
import { stockItemsWhatsAppMessage } from "@/lib/transfer-whatsapp";
import { recordedSaleShareItems } from "@/lib/sale-whatsapp";
import { operationNumber } from "@/lib/operation-references";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { WorkspaceTable } from "@/app/admin/workspace-table";
import { workspaceCheckRecord, workspaceRecordLink } from "@/lib/data-checks";
import { salesHistoryRows, saleDisplayReference } from "@/lib/sales-history";
import { displayDate } from "@/lib/date-format";
import { recordRemarks } from "@/lib/record-display";
import { findRecordedSale, recordedSales, type RecordedSale } from "@/lib/recorded-sales";
import { recordedBill } from "./recorded-bill";
import { BillOfSupply } from "./bill-of-supply";
import { PrintSale } from "./print-sale";
import { saleMoney } from "./sale-record";
import { SaleTabs, type saleTab } from "./sale-tabs";

const money = (amount:number|null) => amount === null ? "" : saleMoney(amount);

export function RecordedSalePage({reference,tab,business}:{
  reference:string;tab:ReturnType<typeof saleTab>;business:string;
}) {
  const sales = recordedSales();
  const index = findRecordedSale(sales,reference);
  const sale = sales[index];
  if (!sale) notFound();
  if (sale.nativeId) redirect(`/admin/sales/${sale.nativeId}${tab === "overview" ? "" : "?tab="+tab}`);
  const {href,date,customer,total,received,outstanding,status,payments} = sale;
  const history = salesHistoryRows();
  const position = history.findIndex(entry => entry.href === href);
  const name = saleDisplayReference(href,history);
  const previous = history[position+1], next = history[position-1];
  const bill = recordedBill(sale,business,name);

  return <main className="admin-inventory sale-workspace">
    <div className="sale-workspace-private">
      <header className="sale-workspace-heading"><div>
        <Link className="sale-workspace-breadcrumb" href="/admin/sales">Sales History</Link>
        <h1>{name}</h1><p className="sale-workspace-customer">{customer}</p>
      </div></header>
      <nav className="sale-workspace-toolbar" aria-label="Sale actions">
        {workspaceCheckRecord(sale) && <Link href={workspaceRecordLink(sale)}>Edit Sale</Link>}
        <PrintSale/><a href={`${href}/pdf`} download>Download PDF</a>
        <WhatsAppShare message={stockItemsWhatsAppMessage(name,date,[
          ["Customer name",customer],["Contact number",sale.phone],["Selling location",sale.location],
          ["Sale amount",total===null?"":money(total)],
          ["Payment details",payments.map(payment=>[payment.amount===null?"":money(payment.amount),payment.account].filter(Boolean).join(" ")).join("\n")],
        ],recordedSaleShareItems(sale),"Items sold")}/>
        <Link href="/admin/sales/new">New Sale</Link>
        <div className="sale-workspace-neighbors">
          {previous ? <Link href={previous.href}>← Previous Sale</Link> : <span aria-disabled="true">← Previous Sale</span>}
          {next ? <Link href={next.href}>Next Sale →</Link> : <span aria-disabled="true">Next Sale →</span>}
        </div>
      </nav>
      <dl className="sale-workspace-financial" aria-label="Financial summary">
        <div><dt>Total Sold Amount</dt><dd>{money(total)}</dd></div>
        <div><dt>Sale date</dt><dd>{displayDate(date)}</dd></div>
        <div><dt>Payment status</dt><dd>{status && <span className="sale-workspace-status" data-paid={status==="Paid"}>{status}</span>}</dd></div>
        <div><dt>Amount Received</dt><dd>{money(received)}</dd></div>
        <div><dt>Outstanding Balance</dt><dd>{money(outstanding)}</dd></div>
      </dl>
      <SaleTabs source={href} tab={tab}/>
      {tab === "overview" && <Overview sale={sale}/>}
      {tab === "payments" && <section className="sale-workspace-panel">
        <h2>Payments</h2>
        {payments.length > 0 && <ul className="sale-workspace-records">{payments.map((payment,index)=><li key={index}>
          <strong>{money(payment.amount)}</strong>
          <p>{[displayDate(payment.date),payment.account,payment.method,payment.reference].filter(Boolean).join(" · ")}</p>
          {payment.remarks && <p>{payment.remarks}</p>}
        </li>)}</ul>}
      </section>}
      {tab === "returns" && <section className="sale-workspace-panel">
        <h2>Returns &amp; Replacements</h2>
        {sale.settlements.length > 0 && <ul className="sale-workspace-records">{sale.settlements.map(entry=><li key={entry.id}>
          <strong>{entry.replacement_sale_id ? "Replacement recorded" : "Return recorded"}</strong>
          <p>{[displayDate(entry.occurred_on),entry.reason].filter(Boolean).join(" · ")}</p>
          <Details fields={[["Returned token",entry.token],["Replacement token",entry.replacement_token ?? ""]]}/>
          {entry.replacement_sale_id && <Link href={`/admin/sales/${entry.replacement_sale_id}?tab=returns`}>{saleDisplayReference(`/admin/sales/${entry.replacement_sale_id}`,history) || operationNumber("Sale",entry.replacement_sale_id)}</Link>}
          {entry.refund_account_id && <p>{[saleMoney(entry.credit-entry.applied),entry.refund_account_name].filter(Boolean).join(" · ")}</p>}
        </li>)}</ul>}
        {sale.returns.length > 0 && <ul className="sale-workspace-records">{sale.returns.map((entry,index)=><li key={index}>
          <strong>{entry.Type}</strong><p>{displayDate(entry.Date)}</p>
          <Details fields={["Original Token","Returned New Token","Replacement Token"].map(key=>[key,entry[key]])}/>
          {recordRemarks(entry.Remarks) && <p>{recordRemarks(entry.Remarks)}</p>}
        </li>)}</ul>}
      </section>}
      {tab === "activity" && <section className="sale-workspace-panel">
        <h2>Activity History</h2>
        <ol className="sale-workspace-records">
          {[{title:"Sale recorded",date,detail:sale.employee},
            ...payments.map(payment=>({title:"Payment received",date:payment.date,detail:[money(payment.amount),payment.account].filter(Boolean).join(" · ")})),
            ...sale.settlements.map(entry=>({title:entry.replacement_sale_id ? "Replacement recorded" : "Return recorded",date:entry.occurred_on,detail:entry.reason})),
            ...sale.returns.map(entry=>({title:entry.Type,date:entry.Date,detail:recordRemarks(entry.Remarks)}))]
            .sort((a,b)=>(b.date??"").localeCompare(a.date??"")).map((event,index)=><li key={index}>
              <strong>{event.title}</strong>
              <p>{[displayDate(event.date),event.detail].filter(Boolean).join(" · ")}</p>
            </li>)}
        </ol>
      </section>}
    </div>
    <div className="sale-workspace-receipt" data-screen-visible={tab==="receipt"}><BillOfSupply bill={bill}/></div>
  </main>;
}

function Details({fields}:{fields:[string,string][]}) {
  return <dl className="sale-workspace-details">{fields.filter(([,value])=>value).map(([label,value])=>
    <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}

function Overview({sale}:{sale:RecordedSale}) {
  return <div className="sale-workspace-overview">
    <section className="sale-workspace-panel">
      <h2>Sale information</h2>
      <Details fields={[
        ["Customer",sale.customer],["Contact",sale.phone],["Email",sale.email],["Customer location",sale.customerLocation],
        ["Salesperson",sale.employee],["Selling location",sale.location],["Customer reference",sale.customerReference],
        ["Bargaining category",sale.bargaining],["Payment date",sale.expectedDate],["Delay reason",sale.delayReason],["Remarks",sale.remarks],
      ]}/>
    </section>
    <section className="sale-workspace-panel">
      <h2>Items sold</h2>
      {sale.lines.length > 0 && <div className="admin-stock-table sale-workspace-items"><WorkspaceTable compact>
        <thead><tr>{["Item","Token / Product ID","Qty","Rate","Amount"].map(label=><th key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody>{sale.lines.map(line=><tr key={line.line}>
          <td><strong>{line.name}</strong><small>{line.description.join(" · ")}</small></td>
          <td>{line.stockId && <Link href={`/admin/inventory?${new URLSearchParams({[line.laptop?"token":"product"]:line.stockId})}#inventory-history`}>{line.stockId}</Link>}</td>
          <td>{line.quantity}</td><td>{money(line.rate)}</td><td>{money(line.amount)}</td>
        </tr>)}</tbody>
      </WorkspaceTable></div>}
    </section>
  </div>;
}
