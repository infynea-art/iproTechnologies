import { TransactionType } from "@/app/admin/components/transaction-type";
import { historyPageSize } from "@/lib/history-pagination";
import { referenceSearch } from "@/lib/operation-references";
import Link from "next/link";
import Form from "next/form";
import { SalesDateRange } from "./range";
import { WorkspaceTable } from "@/app/admin/workspace-table";
import { displayDate } from "@/lib/date-format";
import { dayShift } from "@/lib/reports/stock";
import { salesHistoryRows } from "@/lib/sales-history";

type Query=Record<string,string|string[]|undefined>;
const money=new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR"});
const pretty=(value:number|null)=>value===null?"":money.format(value/100);
const sorts=[["latest","Latest first"],["oldest","Oldest first"],["high","Highest amount"],["low","Lowest amount"],["brand","Brand A–Z"],["customer","Customer A–Z"]] as const;
const statusLabels:Record<string,string>={paid:"Paid",partial:"Partially paid",unpaid:"Unpaid",outstanding:"Outstanding",refunded:"Refunded"};

export function SalesHistoryList({params,today,context}:{params:Query;today:string;context:string}) {
  const read=(key:string)=>{const value=params[key];return typeof value==="string"?value:"";};
  const all=salesHistoryRows();
  const q=read("q").trim().slice(0,150),location=read("location"),brand=read("brand"),status=read("status");
  const start=today.slice(0,7)+"-01";
  const previousEnd=dayShift(start,-1);
  const range=params.range===undefined&&(read("from")||read("to"))?"custom":read("range");
  const customDate=(key:string)=>/^\d{4}-\d{2}-\d{2}$/.test(read(key))?read(key):"";
  const from=range==="month"?start:range==="previous"?previousEnd.slice(0,7)+"-01":range==="custom"?customDate("from"):"";
  const to=range==="month"?today:range==="previous"?previousEnd:range==="custom"?customDate("to"):"";
  const sort=sorts.find(([name])=>name===read("sort"))?.[0]??"latest";
  const brands=[...new Map(all.flatMap((sale)=>sale.brands).map((value)=>[value.toLowerCase(),value])).values()].sort((a,b)=>a.localeCompare(b));
  const locations=[...new Set(all.map((sale)=>sale.location).filter(Boolean))].sort();
  const term=q.toLowerCase();
  const results=all.filter((sale)=>
    (!location||sale.location===location)&&(!brand||sale.brands.some((value)=>value.toLowerCase()===brand.toLowerCase()))&&
    (!from||sale.date>=from)&&(!to||sale.date&&sale.date<=to)&&
    (!term||referenceSearch(sale.reference).includes(referenceSearch(term))||[sale.customer,sale.phone,...sale.tokens,...sale.brands,...sale.models].join(" ").toLowerCase().includes(term))&&
    (!status||(status==="outstanding"?(sale.outstanding??0)>0:sale.status===statusLabels[status])));
  results.sort((a,b)=>{
    const recent=b.date.localeCompare(a.date)||b.reference.localeCompare(a.reference,"en",{numeric:true});
    if(sort==="oldest")return recent*-1;
    if(sort==="brand")return (a.brands[0]??"").localeCompare(b.brands[0]??"")||recent;
    if(sort==="customer")return a.customer.localeCompare(b.customer)||recent;
    if(sort==="high"||sort==="low")return Number(a.total===null)-Number(b.total===null)||
      ((a.total??0)-(b.total??0))*(sort==="high"?-1:1)||recent;
    return recent;
  });
  const size=historyPageSize,last=Math.max(1,Math.ceil(results.length/size));
  const page=Math.max(1,Math.min(last,Number.parseInt(read("page"),10)||1));
  const href=(target:number)=>"/admin/sales?"+new URLSearchParams({view:"history",q,location,brand,status,range,sort,page:String(target),
    ...(range==="custom"?{from,to}:{}),...(context?{module:context}:{})});
  return <main className="admin-inventory">
    <nav className="admin-pagination" aria-label="Sales navigation"><Link href="/admin/sales/new">New Sale</Link></nav>
    <h1>Sales History</h1>
    {params.removed==="1"&&<p role="status">Sale entry voided and stock restored.</p>}
    <Form action="/admin/sales" className="admin-card admin-stock-filters" scroll={false} key={[q,location,brand,status,range,from,to,sort].join("|")}>
      <input name="view" type="hidden" value="history"/>
      {context&&<input name="module" type="hidden" value={context}/>}
      <label className="admin-field">Search<input name="q" defaultValue={q} placeholder="Sale, token, model or customer"/></label>
      <SalesDateRange range={range} from={range==="custom"?from:""} to={range==="custom"?to:""}/>
      <label className="admin-field">Brand<select name="brand" defaultValue={brand}><option value="">All brands</option>
        {brands.map((value)=><option key={value}>{value}</option>)}</select></label>
      <label className="admin-field">Location<select name="location" defaultValue={location}><option value="">All locations</option>
        {locations.map((value)=><option key={value}>{value}</option>)}</select></label>
      <label className="admin-field">Payment status<select name="status" defaultValue={status}><option value="">All statuses</option>
        {Object.entries(statusLabels).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
      <label className="admin-field">Sort by<select name="sort" defaultValue={sort}>{sorts.map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
      <div className="admin-payment-filter-actions"><button className="admin-primary">Apply filters</button>
        <Link href={"/admin/sales"+(context?"?module="+context:"")}>Clear filters</Link></div>
    </Form>
    <section className="admin-card">
      <h2>{results.length} {results.length===1?"sale":"sales"}</h2>
      {results.length?<div className="admin-stock-table admin-history-table"><WorkspaceTable columnFilters>
        <thead><tr>{[
          ["Sale","history-fit"],["Date","history-fit"],["Customer",""],["Token / Stock ID",""],["Brand",""],["Model",""],
          ["Location","history-route"],["Amount","history-fit"],["Outstanding","history-fit"],["Status",""],
        ].map(([title,style])=><th key={title} className={style} scope="col">{title}</th>)}</tr></thead>
        <tbody>{results.slice((page-1)*size,page*size).map((sale)=><tr key={sale.id}>
          <td className="history-fit"><TransactionType type="Sale" href={sale.href} label={sale.reference||"View sale"}/></td><td className="history-fit">{displayDate(sale.date)}</td><td>{sale.customer}</td>
          <td>{sale.tokens.join(", ")}</td><td>{sale.brands.join(", ")}</td><td>{sale.models.join(", ")}</td><td className="history-route">{sale.location}</td>
          {[sale.total,sale.outstanding].map((value,i)=><td key={i} className="history-fit">{pretty(value)}</td>)}<td>{sale.status}</td>
        </tr>)}</tbody>
      </WorkspaceTable></div>:<p>No sales match these filters.</p>}
      <nav className="admin-pagination" aria-label="Sales pages">
        {page>1&&<Link href={href(page-1)}>Previous</Link>}<span>Page {page} of {last}</span>{page<last&&<Link href={href(page+1)}>Next</Link>}
      </nav>
    </section>
  </main>;
}
