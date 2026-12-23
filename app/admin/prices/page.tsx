import { Suspense } from "react";
import Link from "next/link";
import { notFound,redirect } from "next/navigation";
import { readAdminSession } from "../session";
import { hasWorkspacePermission } from "@/lib/workspace-policy.mjs";
import { modelPriceCatalog,modelPriceColumns,sortModelPriceRows } from "@/lib/model-price-catalog";
import { inventoryStockSites } from "@/lib/workspace-inventory";
import { locationLabel } from "@/lib/service-workflow";
import { WorkspaceTable } from "../workspace-table";
import { ModelPriceEditor } from "./editor";

const currency = new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR",maximumFractionDigits:2,minimumFractionDigits:0});
function price(value:string) {
  const amount=value.replace(/[₹,\s]/g,"");
  return /^\d+(?:\.\d+)?$/.test(amount)?currency.format(Number(amount)):value||"—";
}

export default function PricesPage(props:PageProps<"/admin/prices">) {
  return <Suspense fallback={<p role="status">Loading prices…</p>}><PricesContent {...props}/></Suspense>;
}

async function PricesContent({searchParams}:PageProps<"/admin/prices">) {
  const actor=await readAdminSession();
  if(!actor)redirect("/admin/login");
  if(!hasWorkspacePermission(actor,"Prices","View"))notFound();
  const editable=hasWorkspacePermission(actor,"Prices","Edit");
  const params=await searchParams;
  const read=(value:string|string[]|undefined)=>typeof value==="string"?value.trim().slice(0,150):"";
  const query=read(params.q),category=read(params.category),brand=read(params.brand);
  const locations=inventoryStockSites();
  const requestedLocation=read(params.location);
  const location=locations.includes(requestedLocation)?requestedLocation:"";
  const sort=modelPriceColumns.find(([key])=>key===params.sort)?.[0] ?? "name";
  const direction=params.direction==="desc"?"desc":"asc";
  const rows=modelPriceCatalog(location);
  const choices=(values:string[])=>[...new Set(values.filter(Boolean))].sort((a,b)=>a.localeCompare(b,"en-IN",{numeric:true}));
  const categories=choices([category,...rows.map(row=>row.category)]);
  const brands=choices([brand,...rows.map(row=>row.brand)]);
  const terms=query.toLowerCase().split(/\s+/).filter(Boolean);
  const filtered=sortModelPriceRows(rows.filter(row=>(!category||row.category===category)&&(!brand||row.brand===brand)&&terms.every(term=>
    [row.name,row.configuration,row.category,row.brand].some(value=>value.toLowerCase().includes(term)))),sort,direction);
  const pages=Math.max(1,Math.ceil(filtered.length/20));
  const page=Math.max(1,Math.min(pages,Number.parseInt(read(params.page),10)||1));
  const filters={q:query,category,brand,location,sort:sort==="name"?"":sort,direction:direction==="asc"?"":direction,page:page>1?String(page):""};
  const href=(changes:Record<string,string>={})=>{
    const queryString=new URLSearchParams(Object.entries({...filters,...changes}).filter(([,value])=>value));
    return "/admin/prices"+(queryString.size?"?"+queryString:"");
  };
  const editing=editable?rows.find(row=>row.key===read(params.edit)):undefined;
  return <main className="admin-inventory">
    <div className="inventory-panel-title"><h1>Prices</h1><Link href="/admin/price-list">Price List</Link></div>
    {params.saved==="1"&&<p role="status">Model prices saved.</p>}
    {editing&&<ModelPriceEditor key={editing.key} item={editing} filters={filters} cancelHref={href()}/>}
    <form key={JSON.stringify([query,category,brand,location])} action="/admin/prices" method="get" className="admin-card" aria-label="Price filters">
      {filters.sort&&<input type="hidden" name="sort" value={sort}/>}
      {filters.direction&&<input type="hidden" name="direction" value={direction}/>}
      <div className="admin-stock-fields">
        <label className="admin-field">Search<input type="search" name="q" defaultValue={query} maxLength={150} placeholder="Model, processor, or product ID"/></label>
        <label className="admin-field">Category<select name="category" defaultValue={category}>
          <option value="">All categories</option>{categories.map(value=><option key={value}>{value}</option>)}
        </select></label>
        <label className="admin-field">Brand<select name="brand" defaultValue={brand}>
          <option value="">All brands</option>{brands.map(value=><option key={value}>{value}</option>)}
        </select></label>
        <label className="admin-field">Location<select name="location" defaultValue={location}>
          <option value="">All locations</option>{locations.map(value=><option key={value} value={value}>{locationLabel(value)}</option>)}
        </select></label>
      </div>
      <div className="admin-pagination"><button className="admin-primary">Apply filters</button>
        {(query||category||brand||location)&&<Link href="/admin/prices">Clear filters</Link>}</div>
    </form>
    <div className="admin-stock-table"><WorkspaceTable>
      <thead><tr>{modelPriceColumns.map(([key,label])=>{
        const selected=key===sort;
        const next=selected&&direction==="asc"?"desc":"asc";
        const numeric=key==="available"||key==="offer"||key==="final";
        const order=numeric?(next==="asc"?"lowest first":"highest first"):(next==="asc"?"A to Z":"Z to A");
        return <th key={key} scope="col" aria-sort={selected?(direction==="asc"?"ascending":"descending"):undefined}>
          <Link href={href({sort:key,direction:next,page:""})} aria-label={`Sort by ${label}, ${order}`}>
            {label} <span aria-hidden="true">{selected?(direction==="asc"?"↑":"↓"):"↕"}</span>
          </Link>
        </th>;
      })}{editable&&<th scope="col">Actions</th>}</tr></thead>
      <tbody>{filtered.slice((page-1)*20,page*20).map(row=><tr key={row.key}>
        <td>{row.name}</td><td>{row.configuration||"—"}</td><td>{row.category}</td><td>{row.available}</td>
        <td>{price(row.current["Offer Price"])}</td><td>{price(row.current["Final Price"])}</td>
        {editable&&<td><Link href={href({edit:row.key})+"#edit-price"}>Edit</Link></td>}
      </tr>)}</tbody>
    </WorkspaceTable></div>
    {!filtered.length&&<p role="status">No matching models or products.</p>}
    {pages>1&&<nav aria-label="Price pages" className="admin-pagination">
      {page>1&&<Link href={href({page:String(page-1)})}>Previous</Link>}
      <span>Page {page} of {pages}</span>
      {page<pages&&<Link href={href({page:String(page+1)})}>Next</Link>}
    </nav>}
  </main>;
}
