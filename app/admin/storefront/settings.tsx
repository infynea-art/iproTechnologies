import Link from "next/link";
import Form from "next/form";
import { storefrontListing } from "@/lib/storefront-catalogue";
import { storefrontStockSources } from "@/lib/storefront-stock";
import { componentType } from "@/lib/stock-family";
import { availableQuantity,getListing,inventoryDb,listInventory,storefrontSpecNames } from "@/lib/inventory";
import { hasWorkspacePermission,policyTable } from "@/lib/workspace-policy.mjs";
import { displayTimestamp } from "@/lib/date-format";
import type { readAdminSession } from "../session";
import { ListingEditor,ListingPreview } from "./listing-editor";
import { categoryLabels,listingName,listingPath,listingUrl } from "./listing-fields";
import "./storefront-settings.css";

type Query=Record<string,string|string[]|undefined>;
type User=NonNullable<Awaited<ReturnType<typeof readAdminSession>>>;

export function StorefrontSettings({user,query}:{user:User;query:Query}) {
  const param=(key:string)=>{const value=query[key];return typeof value==="string"?value:"";};
  const permission=(action:string)=>hasWorkspacePermission(user,"Storefront",action);
  const search=param("q").trim().slice(0,150);
  const category=param("category"),visibility=param("visibility");
  const configuration=(key:"listing"|"stock",id:string)=>"/admin/storefront/configuration?"+new URLSearchParams({[key]:id});
  const modelId=param("listing");
  const selected=modelId?getListing(modelId):undefined;
  const creating=!modelId&&param("new")==="1"&&permission("Create");
  const saved=param("saved")==="1";
  const showStock=!modelId&&!creating&&param("view")==="stock"&&permission("Create");
  const allListings=!modelId&&!creating||permission("Edit")?listInventory():[];
  const stock=creating?storefrontStockSources().get(param("stock")):undefined;
  const preset=stock?{id:stock.id,category:stock.category,brand:stock.brand,model:stock.model,condition:stock.condition,specs:stock.specs}:undefined;
  const matches=(text:string)=>!search||search.toLowerCase().split(/\s+/).every((word)=>text.toLowerCase().includes(word));
  const linkedIds=showStock?new Set(allListings.map(({product})=>product.options?.stockSource)):new Set();
  const stockMatches=showStock?[...storefrontStockSources().values()].filter((row)=>
    !linkedIds.has(row.id)&&(!category||row.category===category)&&matches(row.label)).sort((a,b)=>a.label.localeCompare(b.label)):[];
  const stockPage=Math.max(1,Math.min(Math.ceil(stockMatches.length/40)||1,Number.parseInt(param("page"),10)||1));
  const stockPageUrl=(page:number)=>"/admin?"+new URLSearchParams({section:"storefront",view:"stock",q:search,category,page:String(page)});

  const listing=selected?.product;
  const publicListing=selected?.published?storefrontListing(modelId):undefined;
  const matching=!modelId&&!creating?allListings.filter(({product,published})=>!product.id.startsWith("price-catalogue-")&&
    (!category||product.category===category)&&(!visibility||published===(visibility==="published"))&&
    matches([
      product.id,product.brand,product.model,listingName(product),...product.details.filter(({label})=>/processor|ram|ssd/i.test(label)).map(({value})=>value),
    ].join(" "))):[];
  const edit=creating||Boolean(selected&&permission("Edit"));
  const stockSources=edit?[...storefrontStockSources().values()].sort((a,b)=>a.label.localeCompare(b.label))
    .map(({id,label,category})=>({id,label,category})):[];
  const components=edit?allListings.flatMap(({product})=>{
    const part=componentType(product)?.toLowerCase();
    return part==="ram"||part==="ssd"?[{id:product.id,label:product.brand+" "+product.model,part} as const]:[];
  }):[];
  const history=selected&&policyTable("workspace_admin_audit")?inventoryDb().prepare(`
    SELECT a.id,a.occurred_at AS time,a.action,u.name FROM workspace_admin_audit a JOIN workspace_users u ON u.id=a.actor
    WHERE a.module='Storefront' AND a.reference=? ORDER BY a.id DESC LIMIT 8
  `).all(modelId) as {id:number;time:number;action:string;name:string}[]:[];
  return <main className="admin-inventory storefront-settings">
    <header className="sf-header">
      <div><h1>Storefront Settings</h1><p>Manage the models and offers customers see on your website.</p></div>
      <div className="sf-buttons"><Link href="/" target="_blank">Open Storefront ↗</Link>
        {!creating&&!modelId&&permission("Create")&&<Link href={showStock?listingPath:listingPath+"&view=stock"}>{showStock?"Model listings":"Inventory models"}</Link>}
        {!creating&&!modelId&&permission("Create")&&<Link className="admin-primary" href={listingPath+"&new=1"}>+ New listing</Link>}
      </div>
    </header>
    {param("deleted")==="1"&&<p className="sf-success" role="status">Draft deleted.</p>}
    {modelId&&!selected&&<section className="sf-panel"><h2>Listing unavailable</h2><Link href={listingPath}>Back to listings</Link></section>}
    {(selected||creating)?<div className="sf-edit-layout">
      <div>
        <div className="sf-record-heading"><h2>{listing?listing.brand+" "+listingName(listing):"New listing"}</h2>
          {selected&&<span className="sf-status" data-published={selected.published}>{selected.published?"Published":"Hidden"}</span>}
        </div>
        {param("problem")&&<p className="sf-error" role="alert">{param("problem")==="linked"?"This listing has linked records. You can keep it hidden.":"The listing changed. Review it before continuing."}</p>}
        {edit?<ListingEditor openPhotos={param("photos")==="1"} specificationNames={storefrontSpecNames()} preset={preset} stockSources={stockSources} components={components} key={(modelId||"new")+":"+selected?.version} product={listing} version={selected?.version??0}
          published={selected?.published??false} canPublish={permission("Confirm")} canDelete={permission("Delete Draft")&&Boolean(selected)&&!Object.values(selected!.balances).some(Boolean)} saved={saved}/>:
          <section className="sf-panel"><p>Your role can view storefront listings.</p>
            {listing&&<dl className="sf-facts">{listing.details.map(({label,value,displayLabel},index)=><div key={index}><dt>{displayLabel||label}</dt><dd>{value}</dd></div>)}</dl>}
          </section>}
      </div>
      <aside className="sf-side">
        <section className="sf-panel">
          <h2>{listing?"Saved listing":"Before publishing"}</h2>
          {listing&&<Link href={configuration("listing",listing.id)}>Configuration</Link>}
          {listing&&<ListingPreview product={listing}/>}
          {selected&&<p className="sf-hint">{availableQuantity(selected)} available · Visibility {selected.published?"published":"hidden"}</p>}
          {publicListing&&<Link href={publicListing.product.category==="laptops"
            ?"/laptops/"+encodeURIComponent(publicListing.product.id)+"/details"
            :"/?store="+publicListing.city.toLowerCase()+"#"+encodeURIComponent(publicListing.product.id)} target="_blank">View on storefront ↗</Link>}
          <p className="sf-hint">{listing?"Link the exact inventory configuration in Listing details to show live availability.":"Link inventory stock while creating the listing. Save as Hidden until the listing is ready."}</p>
        </section>
        {history.length>0&&<section className="sf-panel"><h2>Recent changes</h2><ul className="sf-history">
          {history.map((entry)=><li key={entry.id}><strong>{entry.action}</strong><small>{entry.name} · {displayTimestamp(entry.time*1000)}</small></li>)}
        </ul></section>}
      </aside>
    </div>:!modelId&&<section className="sf-panel">
      <Form className="sf-filters" action="/admin" key={[search,category,visibility].join("|")}>
        <input type="hidden" name="section" value="storefront"/>
        {showStock&&<input type="hidden" name="view" value="stock"/>}
        <label>Search models<input name="q" type="search" defaultValue={search} placeholder="Brand, model, processor, RAM or SSD" maxLength={150}/></label>
        <label>Category<select name="category" defaultValue={category}><option value="">All categories</option>
          {Object.entries(categoryLabels).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>
        {!showStock&&<label>Visibility<select name="visibility" defaultValue={visibility}><option value="">All listings</option><option value="published">Published</option><option value="hidden">Hidden</option></select></label>}
        <button className="admin-primary">Search</button>
        {(search||category||visibility)&&<Link href={showStock?listingPath+"&view=stock":listingPath}>Clear filters</Link>}
      </Form>
      {showStock?<><div className="sf-list-title"><h2>Inventory models</h2><span>{stockMatches.length} configurations available to link</span></div>
        <div className="sf-table" role="region" aria-label="Inventory configurations" tabIndex={0}><table>
          <thead><tr><th scope="col">Model and configuration</th><th scope="col">Category</th><th scope="col">Available</th><th scope="col">Action</th></tr></thead>
          <tbody>{stockMatches.slice((stockPage-1)*40,stockPage*40).map((row)=><tr key={row.id}>
            <th scope="row">{row.label}</th><td>{categoryLabels[row.category]}</td>
            <td>{Object.entries(row.balances).reduce((sum,[site,value])=>site==="In Transit"?sum:sum+Math.max(0,value),0)}</td>
            <td><Link href={configuration("stock",row.id)}>Configuration</Link> · <Link href={listingPath+"&new=1&stock="+encodeURIComponent(row.id)}>Create listing</Link></td>
          </tr>)}{stockMatches.length===0&&<tr><td colSpan={4}>No matching unlinked configurations.</td></tr>}</tbody>
        </table></div>
        {stockMatches.length>40&&<nav className="sf-page-links" aria-label="Inventory model pages">
          {stockPage>1&&<Link href={stockPageUrl(stockPage-1)}>Previous</Link>}
          <span>Page {stockPage} of {Math.ceil(stockMatches.length/40)}</span>
          {stockPage*40<stockMatches.length&&<Link href={stockPageUrl(stockPage+1)}>Next</Link>}
        </nav>}</>:<><div className="sf-list-title"><h2>Model listings</h2><span>{matching.length} {matching.length===1?"listing":"listings"}</span></div>
      <div className="sf-table" role="region" aria-label="Storefront listings" tabIndex={0}>
        <table><thead><tr><th scope="col">Brand and model</th><th scope="col">Category</th><th scope="col">Offer price</th>
          <th scope="col">Available</th><th scope="col">Visibility</th><th scope="col">Action</th></tr></thead>
          <tbody>{matching.map((row)=>{
            const {product,published}=row;
            return <tr key={product.id}>
              <th scope="row"><Link href={listingUrl(product.id)}>{product.brand} {listingName(product)}</Link>
                <small>{product.details.filter(({label})=>/^(processor|ram|ssd)$/i.test(label)).map(({value})=>value).join(" · ")||product.summary}</small></th>
              <td>{categoryLabels[product.category]}</td><td>{product.price}</td><td>{availableQuantity(row)}</td>
              <td><span className="sf-status" data-published={published}>{published?"Published":"Hidden"}</span></td>
              <td><Link className="sf-row-action" href={listingUrl(product.id)}>{permission("Edit")?"Edit listing":"View listing"}</Link> · <Link href={configuration("listing",product.id)}>Configuration</Link></td>
            </tr>;
          })}{matching.length===0&&<tr><td colSpan={6}>No storefront listings match your filters.</td></tr>}</tbody>
        </table>
      </div></>}
    </section>}
  </main>;
}
