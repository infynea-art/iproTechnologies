import { stockItemsWhatsAppMessage } from "@/lib/transfer-whatsapp";
import { saleShareItems } from "@/lib/sale-whatsapp";
import { customerReferenceLabel } from "@/lib/customer-reference.mjs";
import { canStartWorkspaceOperation,canViewFullWorkspace,hasWorkspacePermission } from "@/lib/workspace-policy.mjs";
import { CustomerReturnShare,WhatsAppShare } from "@/app/admin/components/whatsapp-share";
import { operationNumber } from "@/lib/operation-references";
import { accountAvailableTo,masterOptions } from "@/lib/workspace-policy.mjs";
import { Suspense } from "react";
import { randomUUID } from "node:crypto";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { readAdminSession } from "@/app/admin/session";
import { WorkspaceTable } from "@/app/admin/workspace-table";
import { operationDate, displayDate, displayTimestamp } from "@/lib/date-format";
import { salesHistoryRows, saleDisplayReference } from "@/lib/sales-history";
import {
  bargainingCategories, customerReferences, replacementCandidates, saleCorrections,
  fullSaleEdit, provisionPaymentAccounts, recentSaleReceivingAccounts, salePaymentAccounts, salePaymentCorrections, saleReversalRefunds, saleReversalReview, saleToday,
} from "@/lib/workspace-sales.mjs";
import { RecordedSalePage } from "./recorded-sale-page";
import { SaleTabs, saleTab } from "./sale-tabs";
import { BalancePayment } from "./balance-payment";
import { BillOfSupply } from "./bill-of-supply";
import { EditSale } from "./edit-sale";
import { PrintSale } from "./print-sale";
import { ReversalForm } from "./reversal-form";
import { SaleDialog } from "./sale-dialog";
import { DeleteRefund, DeleteSalePayment, EditSalePayment } from "./sale-entry-actions";
import { canViewSaleDocument } from "@/lib/workspace-sales.mjs";
import { billData, saleMoney, saleRecord, type SaleRecord } from "./sale-record";
import "./sale-workspace.css";
import "./bill-layout.css";
import "./bill-print.css";

export default function SaleDetails(props:PageProps<"/admin/sales/[reference]">) {
  return <Suspense fallback={<p className="admin-inventory" role="status">Loading sale…</p>}><SaleDetailsContent {...props}/></Suspense>;
}

async function SaleDetailsContent({params,searchParams}:PageProps<"/admin/sales/[reference]">) {
  const owner = await readAdminSession();
  if (!owner) redirect("/admin/login");
  if(!hasWorkspacePermission(owner,"Sales","View")) notFound();
  const full=canViewFullWorkspace(owner);
  const {reference} = await params;
  const query = await searchParams;
  const tab = saleTab(query.tab);
  if(reference.startsWith("record-")&&!full)notFound();
  if (reference.startsWith("record-")) return <RecordedSalePage reference={reference} tab={tab} business={owner.business}/>;
  const record = /^\d+$/.test(reference) ? saleRecord(Number(reference)) : undefined;
  if (!record) notFound();
  const {id,sale,customer,exchange,refunded,amountCollected,imported,voided} = record;
  if(!canViewSaleDocument(owner,sale))notFound();
  const isOwner=owner.role==="Owner / Super Admin";
  const canEdit=hasWorkspacePermission(owner,"Sales","Edit")&&hasWorkspacePermission(owner,"Sensitive","Customer Information");
  const edit = !voided?fullSaleEdit(owner,id):undefined;
  const canFullyEdit=edit&&!edit.blockers.length;
  if(canFullyEdit&&query.action==="edit")redirect(`/admin/sales/new?editSale=${id}`);
  const today = saleToday();
  const source = `/admin/sales/${id}`;
  const history = salesHistoryRows();
  const nameFor = (saleId:number) => saleDisplayReference(`/admin/sales/${saleId}`,history) || operationNumber("Sale",saleId);
  const name = nameFor(id);
  const bill = !imported && !voided ? {...billData(record,owner.business),number:name} : undefined;
  const reversalRefunds = voided ? saleReversalRefunds(id) : [];
  const reversalAmount = reversalRefunds.reduce((sum,refund)=>sum+refund.amount,0);
  const refundAmount = refunded + reversalAmount;
  const status = voided ? reversalAmount > 0 ? "Reversed · Refunded" : "Voided" : refunded > 0 ? "Refunded" :
    sale.outstanding === 0 ? "Paid" : sale.received > 0 ? "Partially paid" : "Unpaid";
  const corrections = saleCorrections(id);
  const review = !voided ? saleReversalReview(id) : undefined;
  const position = history.findIndex(entry => entry.href === source);
  const previous = full&&position >= 0 ? history[position+1] : undefined, next = full?history[position-1]:undefined;
  const notice = query.completed === "1" ? "Sale completed successfully." : query.edited === "1" ? "Sale correction saved." :
    query.reversed === "1" ? "Sale reversed. Original receipts and confirmed refunds are recorded in Payments." :
    query.payment === "recorded" ? "Balance payment recorded." : query.payment === "edited" ? "Payment correction saved." :
    query.payment === "deleted" ? "Payment deleted." : query.payment === "refund-deleted" ? "Refund deleted and the account deduction reversed." :
    query.settled ? "Return and settlement recorded." : "";

  return <main className="admin-inventory sale-workspace">
    <div className="sale-workspace-private">
      <header className="sale-workspace-heading">
        <div><Link className="sale-workspace-breadcrumb" href="/admin/sales">Sales History</Link>
          <h1>{name}</h1><p className="sale-workspace-customer">{customer.name}</p>
        </div>
      </header>

      <nav className="sale-workspace-toolbar" aria-label="Sale actions">
        {canFullyEdit&&<Link href={`/admin/sales/new?editSale=${id}`}>Edit Sale</Link>}
        {canEdit&&!voided&&!canFullyEdit && <SaleDialog key={corrections[0]?.id ?? 0} initiallyOpen={query.action==="edit"} label="Edit Sale" title={`Correct ${name}`}>
          <EditSale key={corrections[0]?.id ?? 0} id={id} version={corrections[0]?.id ?? 0}
            original={{date:sale.sold_on,salesperson:sale.seller,name:customer.name,phone:customer.phone,location:customer.location ?? "",
              email:customer.email ?? "",reference:customerReferenceLabel(customer.reference ?? ""),bargaining:customer.bargaining,remarks:customer.remarks,
              expectedDate:sale.expected_on ?? "",outstandingReason:sale.outstanding_reason ?? ""}}
            hasOutstanding={sale.outstanding > 0} categories={masterOptions("Bargaining Categories",bargainingCategories)} references={masterOptions("Customer References",customerReferences)}/>
        </SaleDialog>}
        {isOwner&&review && !imported && <SaleDialog label="Move to Draft" title="Review move to draft">
          <ReversalImpact record={record} review={review} mode="draft"/>
        </SaleDialog>}
        {bill && <><PrintSale/>{hasWorkspacePermission(owner,"Sales","Export")&&<a href={`${source}/pdf`} download>Download PDF</a>}</>}
        {!voided && tab!=="returns" && <WhatsAppShare message={stockItemsWhatsAppMessage(name,sale.sold_on,[
          ["Customer name",customer.name],["Contact number",customer.phone],
          ["Payment details",record.payments.map(payment=>[saleMoney(payment.amount),payment.method==="Other"&&payment.account==="Other" ? payment.remarks || payment.account : payment.account].filter(Boolean).join(" ")).join("\n")],
          ["Reference",customer.reference],["Location",customer.location || sale.location],["Selling location",customer.location ? sale.location : ""],
          ["Customer category",customer.category],["Bargaining category",customer.bargaining],
        ],saleShareItems(record.lines),"Items sold")}/>}
        {canStartWorkspaceOperation(owner,"Sales")&&<Link href="/admin/sales/new">New Sale</Link>}
        {isOwner&&review && <SaleDialog initiallyOpen={query.action==="reverse"} label="Delete / Reverse Sale" title="Review sale reversal" danger>
          <ReversalImpact record={record} review={review} mode="deleted"/>
        </SaleDialog>}
        <div className="sale-workspace-neighbors">
          {previous ? <Link href={previous.href}>← Previous Sale</Link> : <span aria-disabled="true">← Previous Sale</span>}
          {next ? <Link href={next.href}>Next Sale →</Link> : <span aria-disabled="true">Next Sale →</span>}
        </div>
      </nav>
      {notice && <p className="sale-workspace-notice" role="status">{notice}</p>}
      <dl className="sale-workspace-financial" aria-label="Financial summary">
        <div><dt>Total Sold Amount</dt><dd>{saleMoney(sale.total)}</dd></div>
        <div><dt>Sale date</dt><dd>{displayDate(operationDate(sale.sold_on))}</dd></div>
        <div><dt>Payment status</dt><dd><span className="sale-workspace-status" data-paid={status === "Paid"}>{status}</span></dd></div>
        <div><dt>Amount Received</dt><dd>{saleMoney(imported ? sale.received : amountCollected)}</dd></div>
        {Boolean(exchange?.applied) && <div><dt>Replacement Credit</dt><dd>{saleMoney(exchange?.applied ?? 0)}</dd></div>}
        {refundAmount > 0 && <div><dt>Refund Amount</dt><dd>{saleMoney(refundAmount)}</dd></div>}
        <div><dt>Outstanding Balance</dt><dd>{saleMoney(voided ? 0 : sale.outstanding)}</dd></div>
      </dl>

      <SaleTabs source={source} tab={tab}/>

      {tab === "overview" && <Overview record={record}/>}
      {tab === "receipt" && !bill && <section className="sale-workspace-panel"><h2>Receipt / Bill of Supply</h2>
        {!imported&&<p>This sale has been voided.</p>}
      </section>}
      {tab === "payments" && <Payments record={record} nameFor={nameFor} today={today} reversalRefunds={reversalRefunds} canManagePayments={isOwner} actorId={owner.id}/>}
      {tab === "returns" && <Returns record={record} nameFor={nameFor}/>}
      {tab === "activity" && <Activity record={record} nameFor={nameFor} corrections={corrections} refunds={reversalRefunds}/>}
    </div>
    {bill && <div className="sale-workspace-receipt" data-screen-visible={tab==="receipt"}><BillOfSupply bill={bill}/></div>}
  </main>;
}

function Overview({record}: {record:SaleRecord}) {
  const {sale,customer,lines,voided} = record;
  return <div className="sale-workspace-overview">
    <section className="sale-workspace-panel">
      <h2>Sale information</h2>
      <dl className="sale-workspace-details">
        {[
          ["Customer",customer.name],["Contact",customer.phone],["Email",customer.email],["Customer location",customer.location],
          ["Salesperson",sale.seller],["Selling location",sale.location],["Customer reference",customerReferenceLabel(customer.reference ?? "")],
          ["Customer category",customer.category],["Bargaining category",customer.bargaining],["Payment date",sale.outstanding > 0 && !voided ? displayDate(sale.expected_on) : ""],
          ["Delay reason",sale.outstanding > 0 && !voided ? sale.outstanding_reason : ""],["Remarks",customer.remarks],
        ].filter(([,value])=>value).map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
      {voided && <p>{String(voided.reason)} {voided.draft_id && <Link href={`/admin/sales/new?draft=${encodeURIComponent(String(voided.draft_id))}`}>Open saved draft</Link>}</p>}
    </section>
    <section className="sale-workspace-panel">
      <h2>Items sold</h2>
      <div className="admin-stock-table sale-workspace-items"><WorkspaceTable compact>
        <thead><tr>{["Item","Token / Product ID","Qty","Rate","Amount"].map(label=><th key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody>{lines.map(line=><tr key={line.line}>
          <td><strong>{line.name}</strong><small>{line.description.join(" · ")}</small></td>
          <td><Link href={`/admin/inventory?${new URLSearchParams({[line.kind==="laptop" ? "token" : "product"]:line.stock_id})}#inventory-history`}>{line.stock_id}</Link></td>
          <td>{line.quantity}</td><td>{saleMoney(line.unit_price)}</td><td>{saleMoney(line.quantity*line.unit_price)}</td>
        </tr>)}</tbody>
      </WorkspaceTable></div>
      {!lines.length && <p>No items recorded.</p>}
      {sale.card_swipe_charge? <p>Card swipe charge <strong>{saleMoney(sale.card_swipe_charge)}</strong></p>:null}
    </section>
  </div>;
}

function Payments({record,nameFor,today,reversalRefunds,canManagePayments,actorId}: {record:SaleRecord;nameFor:(id:number)=>string;today:string;reversalRefunds:ReturnType<typeof saleReversalRefunds>;canManagePayments:boolean;actorId:number}) {
  const {id,sale,payments,refunds,exchange,returned,voided} = record;
  if(canManagePayments)provisionPaymentAccounts();
  const accounts = salePaymentAccounts().filter((account)=>accountAvailableTo(account,sale.location));
  const recentAccounts=canManagePayments?recentSaleReceivingAccounts(actorId,sale.location):[];
  const corrections = salePaymentCorrections(id);
  const editable = !voided && !exchange && !returned.length;
  return <section className="sale-workspace-panel" id="sale-payments">
    <h2>Payments</h2>
    <Link href="/admin/sales?view=payments">All Payment Details</Link>

    {exchange && <p>Replacement credit {saleMoney(exchange.applied)} from <Link href={`/admin/sales/${exchange.original_sale_id}`}>{nameFor(exchange.original_sale_id)}</Link></p>}
    {payments.length ? <ul className="sale-workspace-records">{payments.map(payment => {
      const version = corrections.find(entry=>entry.line===payment.line)?.id ?? 0;
      return <li key={payment.line}>
        <strong>{saleMoney(payment.amount)}</strong>
        <p>{[displayDate(payment.received_on),payment.account,payment.method,payment.reference].filter(Boolean).join(" · ")}</p>
        {payment.remarks && <p>{payment.remarks}</p>}
        {canManagePayments&&editable && <>
          <EditSalePayment key={`${version}:${sale.received}`} id={id} version={version} payment={payment} accounts={accounts} recentAccounts={recentAccounts}
            saleDate={sale.sold_on} expectedDate={sale.expected_on ?? ""} outstandingReason={sale.outstanding_reason ?? ""}/>
          <DeleteSalePayment id={id} line={payment.line} version={version}/>
        </>}
      </li>;
    })}</ul> : <p>No payment entries recorded.</p>}
    {(refunds.length > 0 || reversalRefunds.length > 0) && <div>
      <h3>Refunds</h3>
      <ul className="sale-workspace-records">
        {refunds.map(entry=><li key={entry.id}><strong>{saleMoney(entry.applied-entry.credit)}</strong>
          <p>{[displayDate(entry.occurred_on),entry.refund_account_name,entry.refund_method,entry.reference].filter(Boolean).join(" · ")}</p>
          {canManagePayments&&!voided && <DeleteRefund id={id} request={entry.request_id} exchange={Boolean(entry.replacement_sale_id)}/>}
        </li>)}
        {reversalRefunds.map(entry=><li key={`reversal:${entry.line}`}><strong>{saleMoney(-entry.amount)}</strong>
          <p>{[displayDate(entry.occurred_on),entry.account_name,entry.method,entry.reference].filter(Boolean).join(" · ")}</p>
        </li>)}
      </ul>
    </div>}
    {canManagePayments&&sale.outstanding > 0 && !voided && (accounts.length ? <BalancePayment key={sale.received} id={id} request={randomUUID()} date={today} accounts={accounts} recentAccounts={recentAccounts}/> :
      <Link href="/admin/administration/payments">Configure a receiving account</Link>)}
  </section>;
}

function Returns({record,nameFor}: {record:SaleRecord;nameFor:(id:number)=>string}) {
  const {id,exchange,returned,directReturns,voided} = record;
  const candidates = !voided ? replacementCandidates("","",id) : [];
  return <section className="sale-workspace-panel"><h2>Returns &amp; Replacements</h2>
    {candidates.length > 0 && <div className="sale-workspace-links">{candidates.map(item=><Link key={item.token}
      href={`/admin/replacements?${new URLSearchParams({sale:String(id),token:item.token})}`}>Return or replace {item.token}</Link>)}</div>}
    {exchange && <p>Replacement for <Link href={`/admin/sales/${exchange.original_sale_id}?tab=returns`}>{nameFor(exchange.original_sale_id)}</Link> · Credit applied {saleMoney(exchange.applied)}</p>}
    {returned.length ? <ul className="sale-workspace-records">{returned.map(entry=><li key={entry.id}>
      <strong>Returned token {entry.token}</strong><p>{displayDate(entry.occurred_on)} · {entry.reason}</p>
      {entry.replacement_sale_id && <p>Replacement token {entry.replacement_token} · <Link href={`/admin/sales/${entry.replacement_sale_id}?tab=returns`}>{nameFor(entry.replacement_sale_id)}</Link></p>}
      {entry.refund_account_id && <p>Refund {saleMoney(entry.credit-entry.applied)} · {entry.refund_account_name}</p>}
    </li>)}</ul> : !exchange&&!directReturns.length&&<p>No returns or replacements recorded.</p>}
    {directReturns.length>0&&<ul className="sale-workspace-records">{directReturns.map(entry=><li key={entry.id}>
      <Link href={`/admin/inventory?token=${encodeURIComponent(entry.token)}`}>Returned token {entry.token}</Link>
      <p>{[displayDate(entry.occurred_on),entry.location,entry.condition].filter(Boolean).join(" · ")}</p>
      <p>{entry.reason}</p>
      {!voided&&<CustomerReturnShare token={entry.token} date={entry.occurred_on} model={record.lines.length===1?record.lines[0].name:undefined}
        location={entry.location} condition={entry.condition} reason={entry.reason} customer={record.customer.name}
        phone={record.customer.phone} saleDate={record.sale.sold_on} originalToken={entry.originalToken}/>}
    </li>)}</ul>}
  </section>;
}

function Activity({record,nameFor,corrections,refunds}: {
  record:SaleRecord;nameFor:(id:number)=>string;corrections:ReturnType<typeof saleCorrections>;refunds:ReturnType<typeof saleReversalRefunds>;
}) {
  const {id,sale,payments,returned,exchange,voided} = record;
  const paymentCorrections = salePaymentCorrections(id);
  const labels:Record<string,string> = {date:"Sale date",salesperson:"Salesperson",name:"Customer name",phone:"Contact number",location:"Customer location",
    email:"Email",reference:"Customer reference",bargaining:"Bargaining category",remarks:"Remarks",expectedDate:"Payment date",outstandingReason:"Delay reason"};
  const changes = corrections.map((entry) => {
    const before = JSON.parse(entry.previous), after = JSON.parse(entry.updated);
    const old = {...before,...before.customer}, updated = {...after,...after.customer};
    return {key:`sale-edit:${entry.id}`,title:"Sale corrected",at:entry.corrected_at,when:displayTimestamp(entry.corrected_at*1000),actor:entry.author,
      detail:[entry.reason,
        ...(JSON.stringify(before.items)!==JSON.stringify(after.items)?["Items and specifications updated"]:[]),
        ...(JSON.stringify(before.payments)!==JSON.stringify(after.payments)?["Payments updated"]:[]),
        ...Object.entries(labels).filter(([key])=>(old[key] ?? "") !== (updated[key] ?? "")).map(([key,label])=>{
        const format=(value:string)=>key==="date" || key==="expectedDate" ? displayDate(value) : value;
        return `${label} · ${format(old[key]) || "—"} → ${format(updated[key]) || "—"}`;
      })]};
  });
  const paymentEdits = paymentCorrections.map((entry) => {
    const before = JSON.parse(entry.previous), after = JSON.parse(entry.updated);
    return {key:`payment-edit:${entry.id}`,title:`Payment ${entry.line} corrected`,at:entry.corrected_at,when:displayTimestamp(entry.corrected_at*1000),actor:entry.author,
      detail:[entry.reason,`${before.account} · ${saleMoney(before.amount)} · ${displayDate(before.date)} → ${after.account} · ${saleMoney(after.amount)} · ${displayDate(after.date)}`]};
  });
  const startOfDay = (date:string) => Date.parse(`${date}T00:00:00+05:30`)/1000 || 0;
  const events = [
    ...(voided ? [{key:"void",title:voided.mode==="draft" ? "Moved to draft" : "Sale reversed",at:Number(voided.voided_at),actor:String(voided.author ?? ""),when:displayTimestamp(Number(voided.voided_at)*1000),detail:[String(voided.reason)]}] : []),
    ...refunds.map(entry=>({key:`reversal:${entry.line}`,title:"Reversal refund recorded",at:startOfDay(entry.occurred_on),when:displayDate(entry.occurred_on),actor:entry.author,detail:[`${saleMoney(entry.amount)} · ${entry.account_name}`]})),
    ...(exchange ? [{key:"replacement",title:"Replacement sale recorded",at:startOfDay(exchange.occurred_on),
      when:displayDate(exchange.occurred_on),detail:[`Original ${nameFor(exchange.original_sale_id)} · Credit ${saleMoney(exchange.applied)}`,exchange.reason]}] : []),
    ...record.refunds.map(entry=>({key:`refund:${entry.id}`,title:"Refund recorded",at:startOfDay(entry.occurred_on),
      when:displayDate(entry.occurred_on),detail:[`${saleMoney(entry.credit-entry.applied)} · ${entry.refund_account_name}`]})),
    ...changes,...paymentEdits,
    ...record.directReturns.map(entry=>({key:`stock-return:${entry.id}`,title:"Customer Return",at:startOfDay(entry.occurred_on),
      when:displayDate(entry.occurred_on),detail:[`Token ${entry.token} · ${entry.reason}`]})),
    ...returned.map(entry=>({key:`return:${entry.id}`,title:entry.replacement_sale_id ? "Replacement recorded" : "Return recorded",at:startOfDay(entry.occurred_on),when:displayDate(entry.occurred_on),detail:[`Token ${entry.token} · ${entry.reason}`]})),
    ...payments.map(entry=>({key:`payment:${entry.line}`,title:"Payment received",at:startOfDay(entry.received_on),when:displayDate(entry.received_on),actor:entry.author,detail:[`${saleMoney(entry.amount)} · ${entry.account}`]})),
    {key:"posted",title:"Sale recorded",at:sale.posted_at,when:displayTimestamp(sale.posted_at*1000),actor:sale.posted_by,detail:[]},
  ].sort((a,b)=>b.at-a.at);
  return <section className="sale-workspace-panel"><h2>Activity History</h2>
    <ol className="sale-workspace-records">{events.map(event=><li key={event.key}>
      <strong>{event.title}</strong>
      <p>{["when" in event ? event.when : "", "actor" in event ? event.actor : ""].filter(Boolean).join(" · ")}</p>
      {event.detail.map((text,index)=><p key={index}>{text}</p>)}
    </li>)}</ol>
  </section>;
}

function ReversalImpact({record,review,mode}: {
  record:SaleRecord;review:NonNullable<ReturnType<typeof saleReversalReview>>;mode:"draft"|"deleted";
}) {
  return <>
    <dl className="sale-workspace-impact">
      <div><dt>Inventory</dt><dd>{review.units.length ? review.units.map(({token,location})=><span key={token}>{token} → On hand at {location}</span>) : "No laptop stock change"}</dd></div>
      <div><dt>Components and quantity stock</dt><dd>{review.stock.length ? review.stock.map((item,index)=><span key={index}>{item.quantity} × {item.name} → {record.sale.location}</span>) : "No quantity stock change"}</dd></div>
      <div><dt>Payments</dt><dd>{review.payments.length ? review.payments.map(payment=><span key={payment.line}>{saleMoney(payment.amount)} · {payment.account} · {payment.method}</span>) : "No active payment entries"}</dd></div>
      <div><dt>Refunds</dt><dd>{review.paymentTotal > 0 && !review.blockers.length ? `${saleMoney(review.paymentTotal)} to be recorded against the accounts shown` : record.refunded > 0 ? `${saleMoney(record.refunded)} already recorded` : "No refund change"}</dd></div>
      <div><dt>Replacement credit</dt><dd>{record.exchange?.applied ? saleMoney(record.exchange.applied) : record.returned.some(entry=>entry.applied>0)
        ? saleMoney(record.returned.reduce((sum,entry)=>sum+entry.applied,0)) : "No replacement credit"}</dd></div>
    </dl>
    {review.blockers.length ? <div className="sale-workspace-blockers">
      <strong>Resolve before continuing</strong><ul>{review.blockers.map(blocker=><li key={blocker}>{blocker}</li>)}</ul>
      <Link href={`/admin/sales/${record.id}?tab=returns`}>View linked returns and replacements</Link>
    </div> : <ReversalForm id={record.id} mode={mode} version={review.version} refundNeeded={review.paymentTotal>0} installedParts={review.hasPartChanges}/>}
  </>;
}
