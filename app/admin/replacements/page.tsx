import { canViewFullWorkspace } from "@/lib/workspace-policy.mjs";
import { EmployeeModule } from "@/app/admin/employee-module";
import { paymentDisplayLookup,recordPayments } from "@/lib/record-payments";
import { RecordPaymentList } from "@/app/admin/record-payment-list";
import { recordDetails } from "@/lib/record-display";
import { accountAvailableTo,masterOptions } from "@/lib/workspace-policy.mjs";
import { randomUUID } from "node:crypto";
import { Suspense } from "react";
import Link from "next/link";
import Form from "next/form";
import { redirect } from "next/navigation";
import { importedReplacementSources, searchImportedLaptopSales } from "@/lib/customer-details";
import { displayDate } from "@/lib/date-format";
import { dateToday } from "@/lib/service-workflow";
import { inventoryUnits, inventoryVersion } from "@/lib/workspace-inventory";
import { quantityProducts } from "@/lib/quantity-receipts.mjs";
import { eligibleSaleLaptops, importedReplacementAvailable, replacementCandidates, salePaymentAccounts } from "@/lib/workspace-sales.mjs";
import { readAdminSession } from "../session";
import { StoreIcon } from "@/app/store-icon";
import { ReplacementHistory } from "./replacement-history";
import { ReplacementForm } from "./replacement-form";
import { replacementModes } from "./replacement-modes";
import "./replacements.css";

const currency = new Intl.NumberFormat("en-IN", {style:"currency",currency:"INR"});

export default function ReplacementPage({searchParams}:PageProps<"/admin/replacements">) {
  return <Suspense fallback={<p role="status">Loading replacements…</p>}>
    <ReplacementContent searchParams={searchParams}/>
  </Suspense>;
}

async function ReplacementContent({searchParams}:Pick<PageProps<"/admin/replacements">,"searchParams">) {
  const owner = await readAdminSession();
  if (!owner) redirect("/admin/login");
  if(!canViewFullWorkspace(owner))return <EmployeeModule actor={owner} module="Returns & Replacements" path="/admin/replacements" query={await searchParams}/>;
  const query = await searchParams;
  const mode = query.mode === "refund" ? "refund" : "exchange";
  const input = query.q ?? query.customer ?? query.model;
  const search = typeof input === "string" ? input.trim().slice(0,150) : "";
  const saleId = typeof query.sale === "string" && /^\d+$/.test(query.sale) ? Number(query.sale) : 0;
  const token = typeof query.token === "string" ? query.token : "";
  const pageSize = 20;
  const page = typeof query.page === "string" && /^\d+$/.test(query.page) ? Math.min(100000, Math.max(1, Number(query.page))) : 1;
  const selected = saleId ? replacementCandidates("","",saleId).find((item) => item.token === token) : undefined;
  const sources = search || query.imported ? importedReplacementSources() : undefined;
  const importedSource = typeof query.imported === "string" ? sources?.get(query.imported) : undefined;
  const selectedImport = importedSource && importedReplacementAvailable(importedSource) ? importedSource : undefined;
  const active = selected ?? selectedImport;
  const results = search && !active ? replacementCandidates("","",undefined,{query:search,limit:pageSize+1,offset:(page-1)*pageSize}) : [];
  const paymentLookup=paymentDisplayLookup();
  const imported = search && !active ? searchImportedLaptopSales(search).sort((a,b) => b.purchase.date.localeCompare(a.purchase.date)) : [];
  const importedPage = imported.slice((page-1)*pageSize,page*pageSize);
  const searchHref = (target: number) => `/admin/replacements?${new URLSearchParams({q:search,page:String(target),mode})}`;
  const unit = active && inventoryUnits().find((item) => item.token.toLowerCase() === active.token.toLowerCase());

  return <main className="admin-inventory replacement-workspace">
    <header className="replacement-heading">
      <p className="replacement-context">Sales / Returns &amp; Replacements</p>
      <h1>New Return / Replacement</h1>
      <p>Manage laptop returns and payment adjustments.</p>
    </header>
    <ReplacementHistory query={query}/>
    {!active && <div className="replacement-modes" aria-label="Resolution">
      {replacementModes.map((option) => <Link className="replacement-mode" key={option.value}
        data-selected={mode === option.value} aria-current={mode === option.value ? "true" : undefined}
        href={`/admin/replacements?${new URLSearchParams({q:search,mode:option.value})}`}>
        <StoreIcon name={option.icon}/><strong>{option.title}</strong><span>{option.description}</span>
      </Link>)}
    </div>}
    {!active && <Form key={search} action="/admin/replacements" className="replacement-panel replacement-search">
      <h2>01 — Transaction Details</h2>
      <input type="hidden" name="mode" value={mode}/>
      <label className="admin-field">Customer name or laptop model
        <input name="q" defaultValue={search} maxLength={150} placeholder="Search by customer name or laptop model" required/>
      </label>
      <div><button className="admin-primary">Search</button></div>
    </Form>}
    {search && !active && <>
      <h2 className="replacement-results-heading">Matching laptop sales</h2>
      {results.slice(0,pageSize).map((item) => <section className="admin-card" key={item.id + ":" + item.token}>
        <h3>{item.customer} · {item.model || "Laptop"}</h3>
        <SaleSummary item={item}/>
        {item.eligible ? <Link href={`/admin/replacements?${new URLSearchParams({sale:String(item.id),token:item.token,q:search,page:String(page),mode})}`}>
          Replace or refund token {item.token}
        </Link> : <p>{item.returned ? "Return already recorded" : "Unavailable for replacement or refund"}</p>}
      </section>)}
      {importedPage.map(({name,purchase}) => {
        const [product] = purchase.products;
        const fields = recordDetails(purchase.fields,"New Sale").filter(([label])=>label!=="Date");
        const source = sources?.get(purchase.key);
        return <section className="admin-card" key={purchase.key}>
          <h3>{[name,[product.brand,product.model].filter(Boolean).join(" ")].filter(Boolean).join(" · ") || "Laptop"}</h3>
          {purchase.date && <p>{displayDate(purchase.date)}</p>}
          <dl className="admin-token-details">
            {fields.map(([label,value]) => <div key={label}><dt>{label}</dt><dd>{label === "Date" ? displayDate(value) : value}</dd></div>)}
          </dl>
          <RecordPaymentList payments={recordPayments(paymentLookup,new URL(purchase.href,"http://localhost").searchParams.get("batch")??"",purchase.fields)}/>
          <Link href={purchase.href}>View sale</Link>
          {source && importedReplacementAvailable(source) ? <Link href={`/admin/replacements?${new URLSearchParams({imported:source.key,q:search,page:String(page),mode})}`}>
            Replace or refund token {source.token}
          </Link> : <p>Unavailable for replacement or refund</p>}
        </section>;
      })}
      {!results.length && !importedPage.length && <p>No laptop sales match this customer name or model.</p>}
      {(page > 1 || results.length > pageSize || imported.length > page*pageSize) && <nav className="admin-pagination" aria-label="Search results pages">
        {page > 1 && <Link href={searchHref(page-1)}>Previous</Link>}
        <span>Page {page}</span>
        {(results.length > pageSize || imported.length > page*pageSize) && <Link href={searchHref(page+1)}>Next</Link>}
      </nav>}
    </>}
    {saleId > 0 && !selected && !search && <p>This laptop is unavailable for replacement or refund.</p>}
    {active && unit && <ReplacementForm key={selectedImport?.key ?? `${selected?.id}:${unit.token}:${selected?.credit}:${selected?.canceled}`}
        reasons={masterOptions(mode==="refund"?"Return Reasons":"Replacement Reasons")} initialMode={mode} location={active.location} handledBy={owner.name} saleTotal={selected?.total ?? selectedImport?.total ?? null}
        original={{id:selected?.id ?? 0,token:unit.token,date:active.date,credit:selected?.credit ?? 0,canceled:selected?.canceled ?? 0}}
        imported={selectedImport && {key:selectedImport.key,total:selectedImport.total}} version={inventoryVersion(unit)} request={randomUUID()} today={dateToday()}
        laptops={eligibleSaleLaptops(active.location).map(({token,fields}) => ({
          token,label:[fields.Brand,fields.Model,fields.Variant || fields.Processor,fields.RAM,fields.SSD].filter(Boolean).join(" · "),
        }))}
        upgrades={quantityProducts().filter((item) => ["RAM","SSD"].includes(item.category) && (item.balances[active.location] ?? 0) > 0)
          .map(({id,name,category,specifications}) => ({id,category,label:[name,...Object.values(specifications)].filter(Boolean).join(" · ")}))}
        accounts={salePaymentAccounts().filter((account)=>accountAvailableTo(account,active.location))}>
      <div className="replacement-customer">
        <StoreIcon name="users"/><div><strong>{active.customer || "Customer details unavailable"}</strong>
        {active.phone && <span>{active.phone}</span>}</div>
        <Link href={searchHref(page)}>{search ? "Change original sale" : "Find another sale"}</Link>
      </div>
      <div className="replacement-device">
        <StoreIcon name="history"/><div><small>Token {unit.token}</small><strong>{active.model || "Laptop"}</strong>
        {active.configuration && <span>{active.configuration}</span>}</div>
      </div>
      <dl className="replacement-summary">
        <div><dt>Purchase date</dt><dd>{displayDate(active.date)}</dd></div>
        {selected && <div><dt>Original sale</dt><dd><Link href={`/admin/sales/${selected.id}`}>SALE-{selected.id}</Link></dd></div>}
      </dl>
    </ReplacementForm>}
  </main>;
}

function SaleSummary({item}: {item:ReturnType<typeof replacementCandidates>[number]}) {
  const details: [string,string][] = [
    ["Customer",item.customer],["Phone",item.phone],["Email",item.email],["Customer location",item.customerLocation],
    ["Customer reference",item.reference],["Token",item.token],["Serial number",item.serial],
    ["Configuration",item.configuration],["Condition at sale",item.condition],["Sale location",item.location],
    ["Sale total",currency.format(item.total/100)],["Recorded payment",currency.format(item.received/100)],
    ["Outstanding balance",currency.format(item.outstanding/100)],
  ];
  if (item.eligible) details.push(["Return credit",currency.format(item.credit/100)]);
  if (item.eligible && item.canceled) details.push(["Unpaid balance canceled on return",currency.format(item.canceled/100)]);
  return <>
    <p><Link href={`/admin/sales/${item.id}`}>SALE-{item.id}</Link> · {displayDate(item.date)}</p>
    <dl className="admin-token-details">
      {details.filter(([,value]) => value).map(([label,value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>
  </>;
}
