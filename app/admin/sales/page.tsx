import { canStartWorkspaceOperation,canViewFullWorkspace } from "@/lib/workspace-policy.mjs";
import { EmployeeModule } from "@/app/admin/employee-module";
import { historyPageSize } from "@/lib/history-pagination";
import { referenceSearch, operationNumber } from "@/lib/operation-references";
import { salesHistoryRows, saleDisplayReference } from "@/lib/sales-history";
import { SalesHistoryList } from "./history/history";
import { WorkspaceTable } from "@/app/admin/workspace-table";
import { operationDate, displayDate } from "@/lib/date-format";
import { DateInput } from "@/app/components/date-input";
import { Fragment, Suspense } from "react";
import Link from "next/link";
import Form from "next/form";
import { employeeSubmenus } from "@/lib/employee-navigation";
import { readAdminSession } from "@/app/admin/session";
import { redirect } from "next/navigation";
import { saleSalespersonSql, saleAccountActivity, saleLocations, saleTableExists } from "@/lib/workspace-sales.mjs";
import { staffDb } from "@/lib/staff-db.mjs";
import { dateToday } from "@/lib/service-workflow";

const currency = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });
type Sale = { id: number; refunded: number; sold_on: string; location: string; customer: string; phone: string; seller: string; total: number; received: number; outstanding: number; items: string; expected_on: string | null; outstanding_reason: string | null; methods: string | null };

export default function SalesHistory(props: PageProps<"/admin/sales">) {
  return <Suspense fallback={<p className="admin-inventory" role="status">Loading workspace…</p>}>
    <SalesHistoryContent {...props} />
  </Suspense>;
}

async function SalesHistoryContent({ searchParams }: PageProps<"/admin/sales">) {
  const owner = await readAdminSession();
  if (!owner) redirect("/admin/login");
  if(!canViewFullWorkspace(owner))return <EmployeeModule actor={owner} module="Sales" path="/admin/sales" query={await searchParams}/>;
  const params = await searchParams;
  const submenus=employeeSubmenus(owner);
  const showNewSale=canStartWorkspaceOperation(owner,"Sales")&&(!submenus||submenus.includes("/admin/sales/new"));
  const q = typeof params.q === "string" ? params.q.trim().slice(0, 120) : "";
  const location = typeof params.location === "string" && saleLocations.includes(params.location) ? params.location : "";
  const from = typeof params.from === "string" && /^\d{4}-\d{2}-\d{2}$/.test(params.from) ? params.from : "";
  const to = typeof params.to === "string" && /^\d{4}-\d{2}-\d{2}$/.test(params.to) ? params.to : "";
  if (params.module === "customers") redirect("/admin/customers" + (q ? "?" + new URLSearchParams({q}) : ""));
  const context = params.module === "finance" ? params.module : "";
  const paymentDetails = !context && (params.view === "payments" || (params.view!=="history"&&params.status === "outstanding"));
  const paymentStatuses = ["paid", "partial", "unpaid", "outstanding", ...(paymentDetails ? ["overdue"] : ["voided"])];
  const status = typeof params.status === "string" && paymentStatuses.includes(params.status) ? params.status : "";
  const sort = paymentDetails && (params.sort === "due" || params.sort === "outstanding") ? params.sort : "latest";
  const sortBy = sort === "due" ? "s.outstanding<=0 OR coalesce(s.expected_on,'')='',s.expected_on ASC," :
    sort === "outstanding" ? "s.outstanding DESC," : "";
  const today = dateToday();
  if(!paymentDetails&&status!=="voided")return <SalesHistoryList params={params} today={today} context={context}/>;
  const history = status === "voided" ? [] : salesHistoryRows();
  const matchingIds = history.filter(sale => referenceSearch(sale.reference).includes(referenceSearch(q)))
    .flatMap(sale => /^\/admin\/sales\/(\d+)$/.exec(sale.href)?.[1] ?? []);
  const page = Math.max(1, Math.min(100000, Number.parseInt(String(params.page ?? "1"), 10) || 1));
  const hasVoids = saleTableExists("workspace_sale_voids");
  const where = [
    hasVoids ? (status === "voided" ? "AND s.id IN (SELECT sale_id FROM workspace_sale_voids)" : "AND s.id NOT IN (SELECT sale_id FROM workspace_sale_voids)")
      : status === "voided" ? "AND 1=0" : "",
    q ? `AND (instr(lower(json_extract(s.customer_snapshot,'$.name')),lower(?)) OR instr(json_extract(s.customer_snapshot,'$.phone'),?)
      OR ${status === "voided" ? "instr('SALE-' || s.id,upper(?))" : "CAST(s.id AS TEXT) IN (SELECT value FROM json_each(?))"} OR EXISTS (SELECT 1 FROM workspace_sale_lines item WHERE item.sale_id=s.id
      AND (instr(lower(item.stock_id),lower(?)) OR instr(lower(json_extract(item.snapshot,'$.name')),lower(?)))))` : "",
    location ? "AND s.location=?" : "",
    from ? "AND s.sold_on>=?" : "",
    to ? "AND s.sold_on<=?" : "",
    status === "overdue" ? "AND s.outstanding>0 AND s.expected_on<>'' AND s.expected_on<?" : status === "outstanding" ? "AND s.outstanding>0" : status === "paid" ? "AND s.outstanding=0" : status === "partial" ? "AND s.outstanding>0 AND s.received>0" : status === "unpaid" ? "AND s.received=0" : "",
  ].join(" ");
  const args = [...(q ? [q,q,status === "voided" ? referenceSearch(q) : JSON.stringify(matchingIds),q,q] : []), ...[location,from,to].filter(Boolean), ...(status === "overdue" ? [today] : [])];
  const db = staffDb();
  const exists = saleTableExists("workspace_sales");
  const hasReplacements = saleTableExists("workspace_replacements");
  const refunded = hasReplacements ? "coalesce((SELECT sum(credit-applied) FROM workspace_replacements WHERE original_sale_id=s.id AND refund_account_id IS NOT NULL),0)" : "0";
  const netReceived = hasReplacements ? `CASE WHEN s.request_id GLOB 'import-*' THEN 0 ELSE s.received END
    - coalesce((SELECT sum(applied) FROM workspace_replacements WHERE replacement_sale_id=s.id),0)
    - ${refunded}` : "s.received";
  const netBilled = hasReplacements ? `s.total
    - coalesce((SELECT sum(credit) FROM workspace_replacements WHERE original_sale_id=s.id),0)` : "s.total";
  const accountActivity = paymentDetails ? saleAccountActivity(location,from,to) : [];
  const totals = exists ? db.prepare(`SELECT count(*) AS count
      ${paymentDetails ? `, sum(${netBilled}) AS total, sum(${netReceived}) AS received, sum(s.outstanding) AS outstanding` : ""}
      FROM workspace_sales s WHERE 1=1 ${where}`).get(...args) : undefined;
  const count = Number(totals?.count ?? 0);
  const hasPayments = paymentDetails && saleTableExists("workspace_sale_payments");
  const paymentMethods = hasPayments ? `(SELECT group_concat(DISTINCT p.method) FROM workspace_sale_payments p WHERE p.sale_id=s.id
    ${saleTableExists("workspace_sale_payment_deletions") ? "AND NOT EXISTS (SELECT 1 FROM workspace_sale_payment_deletions d WHERE d.sale_id=p.sale_id AND d.line=p.line)" : ""})` : "NULL";
  const size = historyPageSize;
  const last = Math.max(1, Math.ceil(count / size));
  const current = Math.min(page, last);
  const sales = exists ? db.prepare(`
    SELECT s.id,s.sold_on,s.location,${refunded} AS refunded,${paymentDetails ? netBilled : "s.total"} AS total,${paymentDetails ? netReceived : "s.received"} AS received,s.outstanding,s.expected_on,s.outstanding_reason,${paymentMethods} AS methods,
      json_extract(s.customer_snapshot,'$.name') AS customer,json_extract(s.customer_snapshot,'$.phone') AS phone,
      ${saleSalespersonSql()} AS seller,(SELECT group_concat(stock_id, ', ') FROM workspace_sale_lines WHERE sale_id=s.id) AS items
    FROM workspace_sales s JOIN workspace_users u ON u.id=s.seller_id
    WHERE 1=1 ${where} ORDER BY ${sortBy}s.sold_on DESC,s.id DESC LIMIT ? OFFSET ?
  `).all(...args,size,(current-1)*size) as Sale[] : [];

  function href(target: number) {
    return `/admin/sales?${new URLSearchParams({ q,location,from,to,status,...(paymentDetails ? {view:"payments",sort} : {}),...(context ? {module: context} : {}),page:String(target) })}`;
  }
  return <main className="admin-inventory">
    {!paymentDetails&&showNewSale && <nav className="admin-pagination" aria-label="Sales navigation"><Link href="/admin/sales/new">New Sale</Link></nav>}
    <h1>{paymentDetails ? "Payment Details" : status === "outstanding" ? "Outstanding Payments" : status === "voided" ? "Voided Sales" : status === "paid" ? "Paid Sales" : "Sales History"}</h1>
    {params.removed === "1" && <p role="status">Sale entry voided and stock restored.</p>}
    <Fragment key={JSON.stringify([q,location,from,to,status,sort,paymentDetails,context])}>
      <Form action="/admin/sales" scroll={false} className="admin-card admin-stock-filters">
        {paymentDetails && <input type="hidden" name="view" value="payments" />}
        {context && <input type="hidden" name="module" value={context} />}
        <label className="admin-field">Search<input name="q" defaultValue={q} placeholder="Sale, token, product or customer" /></label>
        <label className="admin-field">Location<select name="location" defaultValue={location}><option value="">All locations</option>{saleLocations.map((store) => <option key={store}>{store}</option>)}</select></label>
        <DateInput className="admin-field" label="From" name="from" defaultValue={from} />
        <DateInput className="admin-field" label="To" name="to" defaultValue={to} />
        <label className="admin-field">Payment status<select name="status" defaultValue={status}><option value="">All statuses</option><option value="paid">Paid</option><option value="outstanding">Any outstanding balance</option><option value="partial">Partially paid</option><option value="unpaid">Unpaid</option>{paymentDetails ? <option value="overdue">Overdue</option> : <option value="voided">Voided</option>}</select></label>
        {paymentDetails && <label className="admin-field">Sort by<select name="sort" defaultValue={sort}>
          <option value="latest">Latest sale first</option><option value="due">Earliest due date</option><option value="outstanding">Highest balance</option>
        </select></label>}
        <div className="admin-payment-filter-actions">
          <button className="admin-primary">Apply filters</button>
          {paymentDetails && <Link href="/admin/sales?view=payments" scroll={false}>Clear filters</Link>}
        </div>
      </Form>
    </Fragment>
    {paymentDetails && <section className="admin-card" aria-labelledby="payment-totals">
      <h2 id="payment-totals">Totals for matching sales</h2>
      <dl className="admin-token-details">
        {([["Net billed", totals?.total], ["Net payments received", totals?.received], ["Outstanding", totals?.outstanding]] as const).map(([label, value]) =>
          <div key={label}><dt>{label}</dt><dd><strong>{currency.format(Number(value ?? 0)/100)}</strong></dd></div>)}
      </dl>
    </section>}
    {paymentDetails && <section className="admin-card">
      <h2>Payment account activity</h2>
      <p>Account totals use the location and transaction date filters.</p>
      {accountActivity.length ? <div className="admin-stock-table"><WorkspaceTable columnFilters>
        <thead><tr>{["Account","Location","Received","Refunds","Net received"].map((label) => <th key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody>{accountActivity.map((account) => <tr key={account.id + ":" + account.location}>
          <td>{account.name} · {account.method}</td><td>{account.location}</td>
          {[account.received,-account.refunded,account.received-account.refunded].map((amount,index) => <td key={index}>{currency.format((amount || 0)/100)}</td>)}
        </tr>)}</tbody>
      </WorkspaceTable></div> : <p>No account movements in this date range.</p>}
    </section>}
    <section className="admin-card">
      <h2>{paymentDetails ? "Payments by sale" : status === "voided" ? "Voided sales" : "Confirmed sales"}</h2>
      {!sales.length ? <p>No sales match these filters.</p> : <div className="admin-stock-table">
        <WorkspaceTable columnFilters>
          <thead><tr>{(paymentDetails
            ? ["Sale", "Sale date", "Customer", "Location", "Net billed", "Net payments received", "Outstanding", "Status", "Payment methods", "Due date", "Actions"]
            : ["Reference", "Date", "Customer", "Stock IDs", "Location", "Amount", "Received", "Outstanding", "Status", "Salesperson"]).map((column) => <th key={column} scope="col">{column}</th>)}</tr></thead>
          <tbody>{sales.map((sale) => <tr key={sale.id}>
            <td><Link href={`/admin/sales/${sale.id}`}>{saleDisplayReference(`/admin/sales/${sale.id}`,history) || operationNumber("Sale",sale.id)}</Link></td><td>{displayDate(operationDate(sale.sold_on))}</td>
            <td>{[sale.customer, sale.phone].filter(Boolean).join(" · ")}</td>{!paymentDetails && <td>{sale.items}</td>}<td>{sale.location}</td>
            {[sale.total,sale.received,sale.outstanding].map((amount,index) => <td key={index}>{currency.format(amount/100)}</td>)}
            <td>{status === "voided" ? "Voided" : sale.refunded > 0 ? "Refunded" : sale.outstanding === 0 ? "Paid" : sale.received ? "Partially paid" : "Unpaid"}</td>
            {paymentDetails ? <>
              <td>{sale.methods?.split(",").join(", ") || "—"}</td>
              <td className="admin-payment-due" data-column-value={sale.outstanding ? displayDate(sale.expected_on) || "Not recorded" : "—"}>
                {sale.outstanding ? displayDate(sale.expected_on) || "Not recorded" : "—"}
                {sale.outstanding > 0 && sale.expected_on && sale.expected_on < today && <small className="admin-payment-overdue">Overdue</small>}
                {sale.outstanding > 0 && sale.outstanding_reason && <small>{sale.outstanding_reason}</small>}
              </td>
              <td><Link href={`/admin/sales/${sale.id}?tab=payments#sale-payments`}>{sale.outstanding > 0 ? "Manage payments" : "View payments"}</Link></td>
            </> : <td>{sale.seller}</td>}
          </tr>)}</tbody>
        </WorkspaceTable>
      </div>}
      <nav className="admin-pagination" aria-label="Sales pages">
        {current > 1 && <Link href={href(current-1)}>Previous</Link>}<span>Page {current} of {last}</span>{current < last && <Link href={href(current+1)}>Next</Link>}
      </nav>

    </section>
  </main>;
}
