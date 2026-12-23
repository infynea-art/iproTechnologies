import Link from "next/link";
import { Suspense } from "react";
import { notFound,redirect } from "next/navigation";
import { readAdminSession } from "../../session";
import { canConfirmWorkspaceOperation,canStartWorkspaceOperation,canUseLocation,hasWorkspacePermission,policyTable } from "@/lib/workspace-policy.mjs";
import { canViewSaleDocument,saleLocationsFor } from "@/lib/workspace-sales.mjs";
import { quantityProducts } from "@/lib/quantity-receipts.mjs";
import { inventoryEvents,type InventoryEvent } from "@/lib/workspace-inventory";
import { locationLabel } from "@/lib/service-workflow";
import { displayDate } from "@/lib/date-format";
import { employeeSubmenus } from "@/lib/employee-navigation";
import { staffDb } from "@/lib/staff-db.mjs";
import { toysInventory as path,toysLinks } from "../../workspace-menu";
import { WorkspaceTable } from "../../workspace-table";
import { toyInventory,toyPrice } from "@/lib/toy-inventory";

const prices=[
  ["MRP","MRP (excl. GST)"],["Offer Price","WhatsApp catalogue price"],
  ["Circle Listing Price","Circle listing price"],["Final Price","Final price"],["Wholesale Price","Wholesale price"],
];
type HistoryRow=InventoryEvent & {toyCategory:string;document?:string};

export default function ToysPage(props:PageProps<"/admin/inventory/toys">) {
  return <Suspense fallback={<p role="status">Loading toys inventory…</p>}><ToysContent {...props}/></Suspense>;
}

async function ToysContent({searchParams}:PageProps<"/admin/inventory/toys">) {
  const actor=await readAdminSession();
  if(!actor)redirect("/admin/login");
  if(!hasWorkspacePermission(actor,"Inventory","View"))notFound();
  const params=await searchParams;
  const links=employeeSubmenus(actor);
  const salesView=hasWorkspacePermission(actor,"Sales","View");
  const financeView=hasWorkspacePermission(actor,"Sensitive","Finance & Account Balances");
  const tabs=toysLinks.filter(([label,url])=>(!links||links.includes(url))&&(label!=="Sales History"||salesView));
  if(params.view==="categories")redirect(tabs[0]?.[1]??path);
  const view=params.view==="sales"?params.view:"";
  const activeHref=view?path+"?view="+view:path;
  if(!tabs.some(([,url])=>url===activeHref))notFound();
  const query=typeof params.q==="string"?params.q.trim().slice(0,150):"";
  const category=typeof params.category==="string"?params.category:"";
  const allowed=(site:string)=>canUseLocation(actor,site);
  const toys=toyInventory(allowed);
  const search=(...values:string[])=>values.some(value=>value.toLowerCase().includes(query.toLowerCase()));
  const history:HistoryRow[]=[];
  if(view){
    const products=quantityProducts().filter(product=>product.category==="Toys");
    const categoriesById=new Map(products.map(product=>[product.id,product.specifications["Toy Category"]||"Other Toys"]));
    const accessibleSales=new Set<string>();
    if(policyTable("workspace_sales")){
      const sales=staffDb().prepare(`
        SELECT id,seller_id,location FROM workspace_sales
        WHERE EXISTS (SELECT 1 FROM workspace_sale_lines l WHERE l.sale_id=workspace_sales.id AND l.category='Toys')
      `).all() as {id:number;seller_id:number;location:string}[];
      for(const sale of sales)if(canViewSaleDocument(actor,sale))accessibleSales.add("/admin/sales/"+sale.id);
    }
    for(const event of inventoryEvents([],products,{kind:"product",items:products.map(item=>item.id)})){
      if(event.countsForAnalysis===false||event.type!=="Stock OUT / Sale"||!allowed(event.from))continue;
      const document=event.href&&accessibleSales.has(event.href)?event.href:undefined;
      history.push({...event,toyCategory:categoriesById.get(event.item)??"Other Toys",document});
    }
  }
  const categories=[...new Set([...toys.map(toy=>toy.toyCategory),...history.map(row=>row.toyCategory)])];
  const matchingToys=toys.filter(toy=>(!category||toy.toyCategory===category)&&search(toy.id,toy.name,toy.toyCategory));
  const matchingHistory=history.filter(row=>(!category||row.toyCategory===category)&&
    search(row.item,row.itemName??"",row.reference,row.toyCategory));
  const pageSize=20;
  const last=Math.max(1,Math.ceil((view?matchingHistory.length:matchingToys.length)/pageSize));
  const page=Math.min(last,Math.max(1,Number.parseInt(typeof params.page==="string"?params.page:"",10)||1));
  const offset=(page-1)*pageSize;
  const href=(changes:Record<string,string>)=>{
    const values=Object.entries({view,q:query,category,...changes}).filter(([,value])=>value);
    return path+(values.length?"?"+new URLSearchParams(values):"");
  };
  const sales=canStartWorkspaceOperation(actor,"Sales")?saleLocationsFor(actor):[];
  const showAmount=financeView&&salesView&&view==="sales";
  return <main className="admin-inventory">
    <header className="inventory-panel-title"><h1>Toys Inventory</h1>
      <nav className="inventory-actions" aria-label="Toy inventory actions">
        {canConfirmWorkspaceOperation(actor,"Stock Operations")&&<Link href="/admin/stock/in?category=Toys">Stock IN</Link>}
        <Link href="/admin/price-list?toys=retail">Toys Retail</Link>
        <Link href="/admin/price-list?toys=wholesale">Toys Wholesale</Link>
      </nav>
    </header>
    <nav className="inventory-actions" aria-label="Toys Inventory views">
      {tabs.map(([label,url])=><Link key={url} href={url} aria-current={url===activeHref?"page":undefined}>{label}</Link>)}
    </nav>
    <form className="admin-card" action={path}>
      {view&&<input type="hidden" name="view" value={view}/>}
      <div className="admin-stock-fields">
        <label className="admin-field">Search<input name="q" type="search" defaultValue={query} maxLength={150}
          placeholder={view?"Product, SKU, or reference":"Product or SKU"}/></label>
        <label className="admin-field">Category<select name="category" defaultValue={category}>
          <option value="">All categories</option>{categories.map(value=><option key={value}>{value}</option>)}
        </select></label>
      </div>
      <div className="inventory-actions"><button className="admin-primary">Filter</button>
        {(query||category)&&<Link href={activeHref}>Clear</Link>}</div>
    </form>
    {view?<>
      <h2>Sales History</h2>
      {matchingHistory.length?<div className="admin-stock-table"><WorkspaceTable>
        <thead><tr>{["Date","Reference","SKU","Product / Model","Category","Location","Quantity",...(showAmount?["Amount"]:[])].map(label=><th scope="col" key={label}>{label}</th>)}</tr></thead>
        <tbody>{matchingHistory.slice(offset,offset+pageSize).map((row,index)=><tr key={row.key+":"+(offset+index)}>
          <td>{displayDate(row.date)}</td>
          <td>{row.document?<Link href={row.document}>{row.reference||"View record"}</Link>:row.reference||"—"}</td>
          <td>{row.item}</td><td>{row.itemName||row.item}</td><td>{row.toyCategory}</td>
          <td>{[row.from,row.to].filter(Boolean).map(locationLabel).join(" → ")||"—"}</td>
          <td>{row.qty??"—"}</td>{showAmount&&<td>{toyPrice(row.amount?.toString())}</td>}
        </tr>)}</tbody>
      </WorkspaceTable></div>:<p role="status">No toy transactions match these filters.</p>}
    </>:<>
      <h2>Current Inventory</h2>
      <p>{matchingToys.length} products · {matchingToys.reduce((sum,toy)=>sum+toy.available,0)} available units</p>
      {matchingToys.length?<div className="admin-stock-table toy-current-inventory"><WorkspaceTable>
        <thead><tr>{["SKU","Category","Product / Model","Available stock",...prices.map(([,label])=>label),...(sales.length?["Actions"]:[])].map(label=><th scope="col" key={label}>{label}</th>)}</tr></thead>
        <tbody>{matchingToys.slice(offset,offset+pageSize).map(toy=><tr key={toy.id}>
          <td><Link href={"/admin/inventory?"+new URLSearchParams({view:"products",product:toy.id})}>{toy.id}</Link></td>
          <td>{toy.toyCategory}</td><td>{toy.name}</td><td>{toy.available}</td>
          {prices.map(([key])=><td key={key}>{toyPrice(toy.specifications[key])}</td>)}
          {sales.length>0&&<td>{sales.some(site=>toy.balances[site]>0)&&<Link href={"/admin/sales/new?"+new URLSearchParams({product:toy.id})}>New Sale</Link>}</td>}
        </tr>)}</tbody>
      </WorkspaceTable></div>:<p role="status">No toys match these filters.</p>}
    </>}
    {last>1&&<nav aria-label="Toys Inventory pages" className="admin-pagination">
      {page>1&&<Link href={href({page:String(page-1)})}>Previous</Link>}<span>Page {page} of {last}</span>
      {page<last&&<Link href={href({page:String(page+1)})}>Next</Link>}
    </nav>}
  </main>;
}
