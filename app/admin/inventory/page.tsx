import { ProductDetailsEditor } from "./product-details-editor";
import { productPriceKey } from "@/lib/model-prices.mjs";
import { saleLocationsFor } from "@/lib/workspace-sales.mjs";
import { transferLocations } from "@/lib/stock-transfers.mjs";
import { employeeSubmenus } from "@/lib/employee-navigation";
import { transferSubmenu } from "../workspace-menu";
import { stockItemsWhatsAppMessage } from "@/lib/transfer-whatsapp";
import { recordedSaleShareItems,saleShareItems } from "@/lib/sale-whatsapp";
import { saleLines,salePayments } from "@/lib/workspace-sales.mjs";
import { canStartWorkspaceOperation,canConfirmWorkspaceOperation,canViewFullWorkspace,hasWorkspacePermission,canUseLocation } from "@/lib/workspace-policy.mjs";
import { canMoveFaultyQuantity,editableQuantityCategories,isServiceMoveLaptop } from "@/lib/transfer-eligibility.mjs";
import { EmployeeModule } from "@/app/admin/employee-module";
import { WhatsAppShare } from "@/app/admin/components/whatsapp-share";
import { workspaceCheckRecord, workspaceRecordLink } from "@/lib/data-checks";
import { recordedSales } from "@/lib/recorded-sales";
import { salesHistoryRows } from "@/lib/sales-history";
import { LaptopFilterChoices, type LaptopFilterChoice } from "./laptop-filter-choices";
import { activityLocation,activityTitle } from "@/lib/record-display";
import { TransactionType } from "@/app/admin/components/transaction-type";
import { transactionLocationsFor } from "@/lib/workspace-policy.mjs";
import { WorkspaceTable } from "@/app/admin/workspace-table";
import { Fragment,Suspense } from "react";
import Link from "next/link";
import Form from "next/form";
import { notFound,redirect } from "next/navigation";
import { readAdminSession } from "../session";
import { StoreIcon } from "@/app/store-icon";
import { DateInput } from "@/app/components/date-input";
import { displayDate } from "@/lib/date-format";
import { quantityProducts,quantityFields } from "@/lib/quantity-receipts.mjs";
import { customStockCategories } from "@/lib/stock-categories.mjs";
import { canCompleteInventoryQC,canFinishInventoryService,listServiceJobs,matchesServiceStockIssue,serviceOperations,serviceStockIssues,serviceStockNotes,tokenIssueEditor } from "@/lib/workspace-service";
import { readPhysicalAudit } from "@/lib/physical-audit";
import { dateToday,locationLabel } from "@/lib/service-workflow";
import {
  exactLaptopMatch,
  canReportInventoryIssues,cpuAccessoriesCategory,editableDetails,filterEvents,filterProducts,filterUnits,groupStock,inventoryEvents,inventoryPath,inventoryStatuses,inventoryUnits,inventoryUrl,inventoryVersion,
  isAvailable,isPhysical,isService,isLiveLaptopStock,laptopInventorySearch,inventorySelections,readInventoryQuery,matchingStockProducts,memoryStorageCategory,modelAnalysis,otherProductsCategory,priceLabels,productStockBalances,productStockQuantity,productStockTotal,stockColumns,stockCounts,inventoryStockSites,tokenValues,transactionLocations,
  type InventoryEvent,type InventoryQuery,type ProductStock,type Unit,
} from "@/lib/workspace-inventory";
import { DeleteFaultyToken,InventoryEditor,MoveToServiceForm,OpenInventoryQC,PrintInventory,ReturnEditor,StockModelSelect,TokenGrid } from "./inventory-controls";
import { otherInventoryCategories,primaryInventoryBrands as primaryBrands } from "./section-links";
import { InventoryTransactionSummary,StockTransactionTimeline,TokenOverview,ProductOverview } from "./token-history";
import { InventoryColumnFilters } from "./inventory-column-filters";
import { TokenWiseInventory } from "./token-wise-inventory";
import { LocationStockLabels } from "./inventory-overview";

const modelTabs=[["overview","Overview"],["configurations","Configurations"],["tokens","Individual Tokens"],["transactions","Transaction History"],
  ["service","Service History"],["pricing","Pricing"],["analysis","Sales & Purchase Analysis"]] as const;
const productLabels:Record<string,string>={CPU:"CPU & Mini PCs",Monitor:"Monitors",Accessories:"Other Accessories",RAM:"RAM Inventory",SSD:"SSD Inventory",[memoryStorageCategory]:memoryStorageCategory,[cpuAccessoriesCategory]:"CPU & Other Accessories"};
const money=new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR",maximumFractionDigits:2});
const qty=(value:number)=>new Intl.NumberFormat("en-IN").format(value);
const unitName=(u:Unit)=>[u.brand,u.series,u.model].filter(Boolean).join(" ");
const price=(value:string)=>/^\d+(?:\.\d+)?$/.test(value)?money.format(Number(value)):value||"—";
function priceRange(items:Unit[],label:"Offer Price"|"Final Price") {
  const values=[...new Set(items.map((u)=>u.prices[label]).filter(Boolean))].sort((a,b)=>a.localeCompare(b,"en",{numeric:true}));
  return values.length<2?price(values[0]||""):`${price(values[0])} – ${price(values.at(-1)!)}`;
}
const tabLink=(q:InventoryQuery,update:Record<string,string|number|undefined>)=>inventoryUrl({...q,page:undefined,...update});
const drill=(q:InventoryQuery,update:Record<string,string|undefined>)=>tabLink(q,{
  withinStatus:q.withinStatus||(update.status&&update.status!==q.status?q.status:undefined),
  withinLocation:q.withinLocation||(update.location&&update.location!==q.location?q.location:undefined),
  ...(update.model?{tab:"tokens"}:{}),...update,
});
export default function InventoryPage(props: PageProps<"/admin/inventory">) {
  return <Suspense fallback={<p className="admin-inventory" role="status">Loading inventory…</p>}>
    <InventoryContent {...props}/>
  </Suspense>;
}

async function InventoryContent({searchParams}:PageProps<"/admin/inventory">) {
  const actor=await readAdminSession();
  if(!actor)redirect("/admin/login");
  const requested=await searchParams;
  if(requested.view==="token-wise"){
    if(!hasWorkspacePermission(actor,"Inventory","View"))notFound();
    const full=canViewFullWorkspace(actor);
    const units=inventoryUnits().filter(unit=>full||canUseLocation(actor,unit.site));
    const saleDates=full&&units.some(unit=>unit.status==="Sold")?new Map(
      salesHistoryRows().reverse().flatMap(sale=>sale.tokens.map(token=>[token.toLowerCase(),sale.date] as const))
    ):undefined;
    return <TokenWiseInventory units={units} saleDates={saleDates}/>;
  }
  if(requested.view==="transactions"&&!requested.token&&!requested.model&&!requested.product)redirect("/admin/transactions");
  if(!canViewFullWorkspace(actor)&&typeof requested.auditId==="string"&&/^\d+$/.test(requested.auditId)&&
    typeof requested.token==="string"&&hasWorkspacePermission(actor,"Inventory","View")){
    const report=readPhysicalAudit(actor,Number(requested.auditId));
    const row=report?.checks.find(row=>row.token===requested.token);
    if(!row)notFound();
    return <AuditTokenDetails actor={actor} row={row} auditId={requested.auditId}/>;
  }
  if(!canViewFullWorkspace(actor)&&typeof requested.product==="string"){
    if(!hasWorkspacePermission(actor,"Inventory","View"))notFound();
    const product=quantityProducts().find(item=>item.id===requested.product);
    if(!product)notFound();
    const scope=(balances:Record<string,number>)=>Object.fromEntries(Object.entries(balances).filter(([site])=>canUseLocation(actor,site)));
    const specifications=Object.fromEntries(Object.entries(product.specifications).filter(([label])=>
      !priceLabels.includes(label as typeof priceLabels[number])||hasWorkspacePermission(actor,"Prices","View")||canStartWorkspaceOperation(actor,"Sales")));
    const scoped={...product,specifications,balances:scope(product.balances),faulty:scope(product.faulty),reserved:scope(product.reserved),repair:scope(product.repair)};
    if(![scoped.balances,scoped.faulty,scoped.reserved,scoped.repair].some(balances=>Object.values(balances).some(value=>value>0)))notFound();
    return <main className="admin-inventory inventory-workspace"><h1>{product.name}</h1>
      <ProductDetail product={scoped} q={readInventoryQuery(requested)} events={[]} actor={actor}/>
    </main>;
  }
  if(!canViewFullWorkspace(actor))return <EmployeeModule actor={actor} module="Inventory" path="/admin/inventory" query={await searchParams}/>;
  const query=readInventoryQuery(requested);
  if(query.saleModel&&!query.stockModel&&query.status==="on-hand")query.stockModel=query.saleModel;
  delete query.saleModel;
  const otherCategory=otherInventoryCategories.find(([category])=>category===(query.stockCategory||query.category||query.overallCategory));
  if(!query.product&&otherCategory&&(query.module!=="inventory"||query.category!==otherCategory[0])){
    redirect(inventoryUrl({...query,view:"products",module:"inventory",category:otherCategory[0],
      overallCategory:undefined,stockCategory:undefined,status:query.status||query.stockStatus,stockStatus:undefined}));
  }
  if(query.module==="others"||query.category===otherProductsCategory||query.overallCategory===otherProductsCategory) {
    if(query.product)redirect(inventoryUrl({product:query.product,txLocation:query.txLocation,historyOrder:query.historyOrder}));
    redirect(inventoryPath);
  }
  const units=inventoryUnits(),products=quantityProducts();
  const categories=[...new Set([...Object.keys(productLabels),...Object.keys(quantityFields),...customStockCategories().map(({name})=>name),...products.map((product)=>product.category)])];
  const unit=query.token?units.find(({token})=>token.toLowerCase()===query.token.toLowerCase()):undefined;
  const model=query.model?units.filter(({modelKey})=>modelKey===query.model):[];
  const product=query.product?products.find(({id})=>id===query.product):undefined;
  const tokenEvents=query.token?inventoryEvents(units,products,{kind:"laptop",items:[unit?.token||query.token],detailHistory:true}):[];
  if(query.token&&!unit&&!tokenEvents.length || query.model&&!model.length || query.product&&!product)notFound();
  const view=query.view||(query.brand?"laptops":query.category?"products":query.status||query.location||query.filterLocation||query.condition||query.q?"tokens":"overview");
  const laptopOverview=view==="overview";
  const stockView=laptopOverview?"laptops":view;
  if(laptopOverview)query.overallCategory="laptops";
  else delete query.overallCategory;
  const laptopList=["tokens","laptops"].includes(stockView)&&!model.length;
  const availableSale=laptopList&&!laptopOverview&&query.status==="on-hand"&&!query.token&&!product;
  const allowedProducts=overviewCategories.some(([category])=>category===query.stockCategory&&
    ((query.status||query.stockStatus)!=="on-hand"||category!==memoryStorageCategory));
  if(laptopOverview||!laptopList||query.brand&&!query.status||!(allowedProducts||availableSale&&query.stockCategory===cpuAccessoriesCategory))delete query.stockCategory;
  if(laptopList&&query.status&&query.brand) {
    query.stockBrand ||= query.brand;
    delete query.brand;
  }
  if(laptopList && !query.status && (laptopOverview || query.brand || view==="laptops")) query.stockScope="sale-service";
  const laptopScope={status:query.status,brand:query.brand,stockScope:query.stockScope};
  const locationStock=laptopList?filterUnits(units,laptopScope):[];
  const selected=new Set((query.selected||"").split(",").filter(Boolean));
  const {matches:matching,soldSearchMatch}=laptopList?laptopInventorySearch(units,query)
    :{matches:filterUnits(model.length?model:units,query),soldSearchMatch:false};
  const serviceOnly=query.status==="service" || query.stockStatus==="service" || query.filterAvailability==="service";
  const serviceNotes=!query.stockCategory&&serviceOnly?serviceStockNotes(matching):undefined;
  const filtered=matching.filter(unit=>matchesServiceStockIssue(serviceNotes,unit,query.serviceIssue));
  const headingTotal=laptopList?locationStock.length:filtered.length;
  const stock=model.length?model:units;
  const filteredProducts=filterProducts(products,query);
  const productBalances=laptopList||stockView==="products"&&!product?productStockBalances(products,query.status||query.stockStatus):new Map<string,Record<string,number>>();
  const productHeadingTotal=productStockTotal(filterProducts(products,{category:query.category}),productBalances);
  const statusTitle=query.status==="sold"?"Sold Stock":Object.entries(inventoryStatuses).find(([key])=>key===query.status)?.[1][0];
  const exportHref=`${inventoryPath}/export?${new URLSearchParams({...query,view:stockView,...(query.token&&!unit?{tab:"transactions"}:{})})}`;

  const laptopStock=<LaptopStock view={view} products={products} productBalances={productBalances} units={units}
    filtered={filtered} locationStock={locationStock} serviceNotes={serviceNotes} soldSearchMatch={soldSearchMatch} q={query}/>;
  const productStock=<ProductStockList products={products} balances={productBalances} categories={categories} q={query}/>;

  return <main className="admin-inventory inventory-workspace">
    <div className="inventory-panel-title">
      <div className="inventory-panel-title inventory-sale-heading">
        <h1>{availableSale?"Available for Sale":query.token?`Token ${unit?.token||tokenEvents[0]?.item}`:product?product.name:model.length?unitName(model[0]):view==="products"?`${productLabels[query.category]||query.category||"Product Inventory"} (${qty(productHeadingTotal)})`:view==="transactions"?"Transaction History":view==="overview"?"Laptops Inventory":laptopList?`${statusTitle||query.brand||"Laptop Inventory"} (${qty(headingTotal)})`:query.brand||statusTitle||"Laptop Inventory"}</h1>
        {availableSale&&<ul className="inventory-sale-totals" aria-label="Available for Sale totals">
          <li><Link href={inventoryUrl({view,status:query.status,location:query.location})} scroll={false}
            aria-current={!query.stockCategory?"true":undefined}>Laptops <strong>({qty(locationStock.length)})</strong></Link></li>
        </ul>}
      </div>
      <div className="inventory-actions inventory-print-hide"><Link href={exportHref}>Export to Excel</Link><PrintInventory/></div>
    </div>
    {unit?<TokenDetail unit={unit} q={query} events={tokenEvents} actor={actor} replacements={units.filter(isAvailable)}/>
      : query.token?<><TokenOverview token={tokenEvents[0].item} events={tokenEvents}>
        <OverviewSaleActions events={tokenEvents}/>
      </TokenOverview>
        <StockTransactionTimeline q={{...query,token:tokenEvents[0].item}} events={tokenEvents}/></>
      : product?<ProductDetail product={product} q={query} actor={actor} events={inventoryEvents(units,products,{kind:"product",items:[product.id],detailHistory:true})}/>
      : model.length?<ModelDetail units={stock} filtered={filtered} q={query} allUnits={units} products={products}/>
      : view==="bulk"?<Editor units={filtered.filter((unit)=>selected.has(unit.token))}/>: view==="products"?productStock
      : laptopOverview?<div id="overall-inventory-details" className="inventory-overall-details">
        {laptopStock}
      </div>
      : <>
        {laptopStock}
        {query.q&&!query.stockCategory&&!query.status&&!query.brand&&!!filteredProducts.length&&<section className="admin-card">
          <h2>Matching products</h2><ProductTable products={filteredProducts} module={query.module}/>
        </section>}
      </>}
  </main>;
}

function Count({value,href,label}:{value:number;href:string;label?:string}) {
  return <Link href={href} aria-label={label?`${label}: ${qty(value)}`:undefined}>{qty(value)}</Link>;
}

const overviewCategories = [
  [memoryStorageCategory,"RAM and SSD","memory"],
] as const;

const saleSites=()=>transactionLocationsFor("sales",["Warehouse","Bangalore store","Chennai store"]);
const laptopSortOptions = [
  ["token","Token number"],["model-asc","Model A–Z"],["model-desc","Model Z–A"],
] as const;

const laptopColumns=[
  ["model","Model"],["processor","Processor"],["ram","RAM"],["ssd","SSD"],
  ["graphics","Graphics"],["offer","Offer Price"],["total","Total"],
] as const;
const productColumns=[["name","Product"],["category","Category"],["quantity","Qty"]] as const;

function columnOptions(columns:readonly (readonly [string,string])[],q:InventoryQuery) {
  const sortHref=(stockSort:string)=>tabLink(q,{stockSort,...(q.stockCategory?{category:undefined}:{})});
  return columns.map(([field,label])=>({
    field,label,ascendingHref:sortHref(field+"-asc"),descendingHref:sortHref(field+"-desc"),
  }));
}

function capacityInGB(value:string|undefined) {
  const match=value?.match(/(\d+(?:\.\d+)?)\s*(TB|GB|MB)\b/i);
  if(!match)return undefined;
  const unit=match[2].toUpperCase();
  return Number(match[1])*(unit==="TB"?1024:unit==="MB"?1/1024:1);
}

function LaptopStock({units,filtered,locationStock,serviceNotes,soldSearchMatch,products,productBalances,q,view}:{
  units:Unit[];filtered:Unit[];locationStock:Unit[];serviceNotes?:Map<string,string>;soldSearchMatch:boolean;
  products:ProductStock[];productBalances:ProductBalances;q:InventoryQuery;view:string;
}) {
  const availableOnly=q.status==="on-hand";
  const brandPage=Boolean(q.brand)&&!q.status;
  const overallLaptops=q.overallCategory==="laptops";
  const detailedLocations=brandPage||overallLaptops;
  const selectedLocations=inventorySelections(q.filterLocation || q.location);
  const brandLocationStock=brandPage?filterUnits(units,{brand:q.brand,filterLocation:selectedLocations.join("\n")}):[];
  const soldSelected=q.stockStatus==="sold" || q.filterAvailability==="sold";
  const faultySelected=q.stockStatus==="faulty" || q.filterAvailability==="faulty";
  const productCategory=q.stockCategory;
  const productQuery={...q,category:productCategory,status:q.status||q.stockStatus};
  const locationTitle=availableOnly?"Available by Location":q.status==="sold"?"Sold by Location":q.status==="faulty"?"Faulty by Location":"Laptops by Location";
  const detailsTitle=availableOnly?"Available Laptop Details":q.status==="service"?"Service Laptop Details":q.status==="sold"||soldSelected?"Sold Laptop Details":q.status==="faulty"||faultySelected?"Faulty Laptop Details":"Laptop Details";
  const sites=availableOnly?saleSites():stockColumns.filter((site)=>site!=="In Transit"&&site!=="Unverified location"||
    selectedLocations.includes(site)||locationStock.some((unit)=>unit.site===site));
  const selectionScope={view,overallCategory:q.overallCategory,status:q.status,location:q.location,filterLocation:q.filterLocation,stockScope:q.stockScope,stockSort:q.stockSort};
  const brandPool=filterUnits(units,selectionScope);
  const modelScope={...selectionScope,brand:q.brand,stockBrand:q.stockBrand};
  const filterOptions=filterUnits(units,{status:q.status,stockScope:q.stockScope,brand:q.brand,
    filterAvailability:brandPage?"on-hand\nservice\nsold\nfaulty":""});
  const modelOptions=groupStock(filterOptions)
    .map(({key,unit})=>({key,label:unitName(unit)||"Unknown model"}));
  const selectedModel=q.stockModel?units.find((unit)=>unit.modelKey===q.stockModel):undefined;
  const selectedBrand=q.stockBrand||q.brand;
  const issueCounts=new Map<string,{key:string;label:string;count:number}>();
  if(serviceNotes)for(const unit of units) {
    if(!serviceNotes.has(unit.token))continue;
    for(const issue of serviceStockIssues(serviceNotes.get(unit.token),unit)) {
      const current=issueCounts.get(issue.key);
      if(current)current.count++;
      else issueCounts.set(issue.key,{...issue,count:1});
    }
  }
  const selectedIssue=q.serviceIssue?issueCounts.get(q.serviceIssue)?.label ?? (q.serviceIssue==="other"?"Other issues":undefined):undefined;
  const issueCards=[...issueCounts.values()].sort((a,b)=>Number(b.key==="qc-pending")-Number(a.key==="qc-pending")||a.label.localeCompare(b.label));
  const scope=[selectedLocations.map(locationLabel).join(", "),selectedModel?unitName(selectedModel):selectedBrand,selectedIssue].filter(Boolean).join(" · ");
  const href=(update:Record<string,string|undefined>)=>tabLink(q,{view,...update});
  const locationHref=(site?:string)=> {
    const locations=site ? selectedLocations.includes(site) ? selectedLocations.filter(location=>location!==site) : [...selectedLocations,site] : [];
    return href({location:productCategory?site:undefined,filterLocation:productCategory?undefined:locations.join("\n"),
      ...(q.status ? {} : {stockScope:"sale-service"})});
  };
  const brandHref=(brand?:string)=>inventoryUrl({
    ...selectionScope,...(q.brand?{brand}:{stockBrand:brand}),
  });
  const filtersByDetails=Boolean(q.overallCategory)||view==="laptops"&&!q.status&&!brandPage;
  const filters=productCategory
    ?<ProductStockFilters products={products} balances={productBalances} q={productQuery}
      scope={{...selectionScope,brand:q.brand,stockStatus:q.stockStatus,stockCategory:productCategory}}/>
    :<>
      {((!brandPage&&selectedBrand)||q.stockModel||q.filterModel||(brandPage&&q.stockStatus))&&<div className="inventory-actions inventory-available-reset">
        {!brandPage&&selectedBrand&&<Link href={brandHref()}>All brands</Link>}
        {brandPage&&q.stockStatus&&<Link href={inventoryUrl(modelScope)}>All stock</Link>}
        {(q.stockModel||q.filterModel)&&<Link href={href({stockModel:undefined,filterModel:undefined})}>All models</Link>}
      </div>}
      <LaptopFilters q={q} units={filterOptions} view={view} models={modelOptions}/>
    </>;

  return <div className="inventory-available">
    <section aria-labelledby="available-locations" className="admin-card inventory-available-section">
      <div className="inventory-panel-title">
        <h2 id="available-locations">{locationTitle}</h2>
        {selectedLocations.length>0&&<Link href={locationHref()} scroll={false}>All locations</Link>}
      </div>
      <ul className="inventory-available-sites" data-all-sites={!availableOnly||undefined} data-detailed-sites={detailedLocations||undefined}>
        {sites.map((site)=>{
          const laptops=locationStock.filter((unit)=>unit.site===site && (q.status || isLiveLaptopStock(unit)));
          return <li key={site}><Link href={locationHref(site)}
            aria-current={selectedLocations.includes(site)?"true":undefined} scroll={false}>
            <span className="inventory-site-name"><StoreIcon name="pin"/>{locationLabel(site)}
              <span className="inventory-site-selected" aria-hidden="true">✓</span></span>
            {detailedLocations?<span className="inventory-site-total"><span>Total</span><strong>{qty(laptops.length)}</strong></span>
              :<strong>{qty(laptops.length)}</strong>}
            {!q.status&&<LocationStockLabels units={laptops}/>}
          </Link></li>;
        })}
      </ul>
    </section>
    <div>
      <section aria-labelledby={brandPage?undefined:"available-models"} aria-label={brandPage?"Stock by availability":undefined}
        className="admin-card inventory-available-section">
        {brandPage?<ul className="inventory-brand-statuses">
          <li><Link href={href({stockStatus:"on-hand",filterAvailability:undefined})} aria-current={q.stockStatus==="on-hand"?"true":undefined}>
            <span>Available for Sale</span><strong>{qty(brandLocationStock.filter(isAvailable).length)}</strong>
          </Link></li>
          <li><Link href={href({stockStatus:"service",filterAvailability:undefined})} aria-current={q.stockStatus==="service"?"true":undefined}>
            <span>Service Stock</span><strong>{qty(brandLocationStock.filter(isService).length)}</strong>
          </Link></li>
          <li><Link href={href({stockStatus:"sold",filterAvailability:undefined})}
            aria-current={soldSelected?"true":undefined}>
            <span>Sold Stock</span><strong>{qty(brandLocationStock.filter(inventoryStatuses.sold[1]).length)}</strong>
          </Link></li>
          <li><Link href={href({stockStatus:"faulty",filterAvailability:undefined})} aria-current={faultySelected?"true":undefined}>
            <span>Faulty Stock</span><strong>{qty(brandLocationStock.filter(inventoryStatuses.faulty[1]).length)}</strong>
          </Link></li>
        </ul>:<>
          <h2 id="available-models">{overallLaptops?"Laptops by Brand":availableOnly?"Available by Model":"Brands and Models"}</h2>
          <ul className="inventory-available-brands" aria-label="Laptop totals by brand">
            {primaryBrands.map((brand)=><li key={brand}><Link href={brandHref(brand)}
              aria-current={selectedBrand?.toLowerCase()===brand.toLowerCase()?"true":undefined}>
              <span>{brand}</span><strong>{qty(filterUnits(brandPool,{brand}).length)}</strong>
            </Link></li>)}
          </ul>
        </>}
        {!filtersByDetails&&filters}
      </section>
      {serviceNotes&&<section aria-labelledby="service-issues" className="admin-card inventory-available-section">
        <div className="inventory-panel-title">
          <h2 id="service-issues">Service by Issue</h2>
          {q.serviceIssue&&<Link href={href({serviceIssue:undefined})}>All issues</Link>}
        </div>
        {issueCards.length?<ul className="inventory-available-issues">
          {issueCards.map(({key,label,count})=><li key={key}><Link href={href({serviceIssue:key})+"#available-details"}
            aria-current={q.serviceIssue===key?"true":undefined}>
            <span>{label}</span><strong>{qty(count)}</strong>
          </Link></li>)}
        </ul>:<p>No service issues in this view.</p>}
      </section>}
    </div>
    <section id="available-details" aria-labelledby="available-details-heading" className="admin-card inventory-available-section">
      {productCategory?<><div className="inventory-panel-title">
        <h2 id="available-details-heading">{productLabels[productCategory]||productCategory}</h2>
        <Link href={inventoryUrl({...selectionScope,brand:q.brand})}>Laptop details</Link>
      </div>
      {filtersByDetails&&filters}
      <ProductStockGroups products={products} balances={productBalances} q={productQuery}/></>:<>
        <h2 id="available-details-heading">{detailsTitle}</h2>
        {filtersByDetails&&filters}
        {!brandPage&&<p className="inventory-available-scope">{scope||"All locations and models"} · {qty(filtered.length)} {q.stockModel||q.filterModel||selectedIssue?(filtered.length===1?"matching laptop":"matching laptops"):availableOnly?"available":filtered.length===1?"laptop":"laptops"}</p>}
        {soldSearchMatch&&<p role="status">
          {filtered.length?"Some matching laptops have already been sold. ":"Matched stock has already been sold. "}
          <Link href={inventoryUrl({view:"laptops",status:"sold",q:q.q,stockBrand:q.stockBrand||q.brand})+"#available-details"}>Check Sold Stock</Link>
        </p>}
        {(!soldSearchMatch||filtered.length>0)&&<LaptopGroups units={filtered} q={q} serviceNotes={serviceNotes}/>}
      </>}
    </section>
  </div>;
}

type SoldActions={href:string;reference:string;edit?:string;remove?:string;message:()=>string;
  customer:string;phone:string;amount:number|null;date:string};
const soldStockView=(q:InventoryQuery)=>q.status==="sold"||q.stockStatus==="sold"||q.filterAvailability==="sold";

function soldSaleActions(keyBy:"token"|"sale"="token") {
  const recorded = new Map(recordedSales().map(sale=>[sale.href,sale]));
  const actions = new Map<string,SoldActions>();
  for (const sale of salesHistoryRows()) {
    const source = recorded.get(sale.href);
    const native = /^\/admin\/sales\/\d+$/.test(sale.href);
    if (!native && !source) continue;
    const edit = native ? sale.href+"?action=edit" : source && workspaceCheckRecord(source) ? workspaceRecordLink(source) : undefined;
    const remove = native ? sale.href+"?action=reverse" : undefined;
    const message=()=>{
      const id=Number(sale.href.split("/").at(-1));
      const lines=source?recordedSaleShareItems(source):saleShareItems(saleLines(id));
      const payments=source?.payments??salePayments(id);
      return stockItemsWhatsAppMessage(sale.reference,sale.date,[
        ["Customer name",sale.customer],["Contact number",sale.phone],["Selling location",sale.location],
        ["Sale amount",sale.total===null?"":money.format(sale.total/100)],
        ["Payment details",payments.map(payment=>[payment.amount===null?"":money.format(payment.amount/100),payment.account].filter(Boolean).join(" ")).join("\n")],
      ],lines,"Items sold");
    };
    const keys = keyBy==="sale" ? [sale.href] : sale.tokens.map(token=>token.toLowerCase());
    const nativeLines=keyBy==="token"&&native&&!source&&keys.some(key=>!actions.has(key))?saleLines(Number(sale.href.split("/").at(-1))):[];
    for (const key of keys) {
      if(actions.has(key))continue;
      const line=nativeLines.find(item=>item.kind==="laptop"&&item.stock_id.toLowerCase()===key);
      const recordedLine=source?.lines.find(item=>item.stockId.toLowerCase()===key);
      const amount=keyBy==="sale"?sale.total:line?line.unit_price*line.quantity:recordedLine?.amount??null;
      actions.set(key,{href:sale.href,reference:sale.reference,edit,remove,message,customer:sale.customer,phone:sale.phone,amount,date:sale.date});
    }
  }
  return actions;
}

function SoldSaleActions({actions,showEditAndShare=true}:{actions:SoldActions;showEditAndShare?:boolean}) {
  return <>
    {showEditAndShare&&actions.edit&&<Link href={actions.edit}>Edit</Link>}
    {actions.remove&&<Link href={actions.remove}>Delete / Reverse</Link>}
    {showEditAndShare&&<WhatsAppShare message={actions.message()}/>}
  </>;
}

function OverviewSaleActions({events}:{events:InventoryEvent[]}) {
  const saleLinks = new Set(events.flatMap(event=>event.type==="Stock OUT / Sale" &&
    event.countsForAnalysis!==false && event.href?.startsWith("/admin/sales/") ? [event.href] : []));
  if (!saleLinks.size) return null;

  const sales = soldSaleActions("sale");
  const actions = [...saleLinks].flatMap(href=>{
    const sale = sales.get(href);
    return sale ? [sale] : [];
  });
  if (!actions.length) return null;

  return <section className="inventory-print-hide" aria-label="Sale actions">
    {actions.map(sale=><nav key={sale.href} className="inventory-actions token-quick-actions" aria-label={sale.reference}>
      <Link href={sale.href}>{sale.reference}</Link>
      <SoldSaleActions actions={sale}/>
    </nav>)}
  </section>;
}

function LaptopGroups({units,q,serviceNotes}:{units:Unit[];q:InventoryQuery;serviceNotes?:Map<string,string>}) {
  const saleActions=units.some(unit=>unit.status==="Sold")?soldSaleActions():undefined;
  const soldView=soldStockView(q)||units.every(unit=>unit.status==="Sold");
  const columns=soldView?laptopColumns.map(([field,label])=>[field,field==="offer"?"Amount Sold":label] as const):laptopColumns;
  const groupPrices=(items:Unit[])=>soldView?items.flatMap(item=>{
    const amount=saleActions?.get(item.token.toLowerCase())?.amount;
    return amount==null?[]:[amount/100];
  }):items.map(item=>item.prices["Offer Price"]).filter(value=>/^\d+(?:\.\d+)?$/.test(value)).map(Number);
  const groups=new Map<string,Unit[]>();
  for(const unit of units) {
    const key=JSON.stringify([unit.modelKey,unit.processor.toLowerCase().replace(/\s+/g," "),...["RAM","SSD"].map((field)=>unit.fields[field]?.toLowerCase().replace(/\s+/g,"")||""),unit.fields.Graphics?.toLowerCase().trim().replace(/\s+/g," ")||""]);
    const group=groups.get(key);
    if(group)group.push(unit);
    else groups.set(key,[unit]);
  }
  if(!groups.size)return <p role="status">{serviceNotes&&q.q?.trim()
    ? <>“{q.q.trim()}” is not available in Service Stock.</>
    : "No matching laptops."}</p>;

  const compare=new Intl.Collator("en",{numeric:true,sensitivity:"base"}).compare;
  const column=columns.find(([field])=>q.stockSort===field+"-asc"||q.stockSort===field+"-desc");
  const direction=q.stockSort?.endsWith("-desc")?-1:1;
  const ordered=[...groups].map(([key,items])=>{
    const unit=items[0];
    const offerPrices=groupPrices(items);
    const values={
      model:unitName(unit)||undefined,
      processor:unit.processor||undefined,
      ram:capacityInGB(unit.fields.RAM)??(unit.fields.RAM||undefined),
      ssd:capacityInGB(unit.fields.SSD)??(unit.fields.SSD||undefined),
      graphics:unit.fields.Graphics||undefined,
      offer:offerPrices.length?Math.min(...offerPrices):undefined,
      total:items.length,
    };
    return {key,items,exact:items.some((unit)=>exactLaptopMatch(unit,q.q)),value:column?values[column[0]]:undefined};
  }).sort((a,b)=>{
    if(a.exact!==b.exact)return a.exact?-1:1;
    if(a.value===undefined&&b.value!==undefined)return 1;
    if(b.value===undefined&&a.value!==undefined)return -1;
    if(typeof a.value==="number"&&typeof b.value==="string")return -1;
    if(typeof b.value==="number"&&typeof a.value==="string")return 1;
    const order=typeof a.value==="number"&&typeof b.value==="number"
      ?a.value-b.value:compare(String(a.value??""),String(b.value??""));
    return direction*order||compare(a.items[0].token,b.items[0].token);
  });

  return <InventoryColumnFilters laptops columns={columnOptions(columns,q)} sort={q.stockSort}
    rows={ordered.map(({key,items},index)=>{
      const unit=items[0];
      const amounts=soldView?[...new Set(groupPrices(items))].sort((a,b)=>a-b):[];
      const soldAmount=amounts.length?money.format(amounts[0])+(amounts.length>1?" – "+money.format(amounts.at(-1)!):""):"—";
      const values={
        model:unitName(unit)||"Unknown model",
        processor:unit.processor||"Unknown processor",
        ram:unit.fields.RAM||"Unknown RAM",
        ssd:unit.fields.SSD||"Unknown SSD",
        graphics:unit.fields.Graphics||"—",
        offer:soldView?soldAmount:priceRange(items,"Offer Price"),
        total:qty(items.length),
      };
      return {key,values,content:<details name="laptop-stock-groups" className="inventory-laptop-group" open={index===0&&ordered[0].exact}>
        <summary>
          <span className="inventory-group-name">{values.model}</span>
          <span data-mobile-label="Processor">{values.processor}</span><span data-mobile-label="RAM">{values.ram}</span><span data-mobile-label="SSD">{values.ssd}</span>
          <span data-mobile-label="Graphics">{values.graphics}</span><span data-mobile-label={soldView?"Amount Sold":"Offer price"}>{values.offer}</span>
          <strong data-mobile-label="Laptops" aria-label={`${values.total} laptops`}>{values.total}</strong>
        </summary>
        <div className="inventory-group-tokens">
          <Tokens units={items} q={q} serviceNotes={serviceNotes} saleActions={saleActions}/>
        </div>
      </details>};
    })}/>;
}

function LaptopFilters({q,units,view,models,configurations=false}:{
  q:InventoryQuery;units:Unit[];view:string;models?:{key:string;label:string}[];configurations?:boolean;
}) {
  const options=(values:string[])=>[...new Set(values.filter(Boolean))].sort((a,b)=>a.localeCompare(b,"en",{numeric:true}))
    .map(value=>({value,label:value}));
  const selected=(name:string,legacy?:string)=>inventorySelections(q[name] || (legacy ? q[legacy] : undefined));
  const scope={view,overallCategory:q.overallCategory,model:q.model,tab:q.tab,status:q.status,brand:q.brand,
    stockBrand:q.status==="on-hand"?q.stockBrand:undefined,stockScope:q.stockScope,withinStatus:q.withinStatus,withinLocation:q.withinLocation,config:q.config,serviceIssue:q.serviceIssue};
  const visibility=q.stockScope==="sale-service" ? (q.brand ? ["on-hand","service","sold","faulty"] as const : ["on-hand","service"] as const) : Object.keys(inventoryStatuses) as (keyof typeof inventoryStatuses)[];
  const filters:LaptopFilterChoice[]=[];
  const add=(name:string,label:string,legacy:string,choices:LaptopFilterChoice["options"])=>{
    if(choices.length)filters.push({name,label,options:choices,selected:selected(name,legacy)});
  };
  if(!q.brand&&!q.model&&q.status!=="on-hand") add("filterBrand","Brand","stockBrand",options(units.map(unit=>unit.brand)));
  if(models?.length) add("filterModel","Model","stockModel",models.map(({key,label})=>({value:key,label})));
  add("filterLocation","Location","location",options(units.map(unit=>unit.site)).map(option=>({...option,label:locationLabel(option.value)})));
  add("filterProcessor","Processor","processor",options(units.map(unit=>unit.processor)));
  add("filterRam","RAM","ram",options(units.map(unit=>unit.fields.RAM)));
  add("filterSsd","SSD","ssd",options(units.map(unit=>unit.fields.SSD)));
  add("filterCondition","Condition","condition",options(units.map(unit=>unit.condition)));
  if(!q.status) add("filterAvailability","Availability","stockStatus",visibility.map(value=>({value,label:inventoryStatuses[value][0]})));

  return <Form key={inventoryUrl(q)} action={inventoryPath} scroll={false} className="inventory-laptop-filters" aria-label="Laptop filters">
    {Object.entries(scope).map(([name,value])=>value ? <input type="hidden" key={name} name={name} value={value}/> : null)}
    <div className="inventory-laptop-filter-bar">
      <label className="admin-field inventory-laptop-filter-search">Search
        <input type="search" name="q" maxLength={120} defaultValue={q.q} placeholder="Token, serial, brand or model"/>
      </label>
      <label className="admin-field inventory-laptop-filter-sort">Sort by<select name="stockSort" defaultValue={q.stockSort || "token"}>
        {(configurations ? [["token","Default order"]] : laptopSortOptions).map(([value,label])=><option key={value} value={value}>{label}</option>)}
        {!models && <>
          <option value="processor-asc">Processor A–Z</option>
          <option value="processor-desc">Processor Z–A</option>
        </>}
        {models && laptopColumns.filter(([field])=>field!=="model").flatMap(([field,label])=>[
          <option key={field+"-asc"} value={field+"-asc"}>{field==="offer"&&soldStockView(q)?"Amount Sold":label} ascending</option>,
          <option key={field+"-desc"} value={field+"-desc"}>{field==="offer"&&soldStockView(q)?"Amount Sold":label} descending</option>,
        ])}
      </select></label>
    </div>
    {!!filters.length && <LaptopFilterChoices filters={filters}/>}
    <div className="inventory-actions inventory-laptop-filter-actions">
      <button className="admin-primary">Apply filters</button>
      <Link href={inventoryUrl(scope)} scroll={false}>Clear filters</Link>
    </div>
  </Form>;
}

function Configurations({units,q}:{units:Unit[];q:InventoryQuery}) {
  const models=groupStock(units,true);
  if(q.stockSort==="processor-asc" || q.stockSort==="processor-desc") {
    const compare=new Intl.Collator("en",{numeric:true,sensitivity:"base"}).compare;
    const direction=q.stockSort==="processor-desc"?-1:1;
    models.sort((a,b)=>direction*compare(a.unit.processor,b.unit.processor));
  }
  const columns=["Processor","RAM","RAM Upgrade Option","SSD","Graphics","Condition",...stockColumns.map(locationLabel),"Total Qty","Offer Price","Final Price"];
  return <div className="admin-stock-table"><WorkspaceTable columnFilters><thead><tr>{columns.map((column)=><th scope="col" key={column}>{column}</th>)}</tr></thead>
    <tbody>{models.map(({key,unit,counts,items})=>{
      const target=tabLink(q,{tab:"tokens",view:"tokens",config:key});
      return <tr key={key}><td><Link href={target}>{unit.processor||"Unverified"}</Link></td>
        {[unit.fields.RAM,unit.fields["RAM Upgrade Option"]||unit.fields["RAM Upgrade"],unit.fields.SSD,unit.fields.Graphics,unit.condition].map((value,index)=><td key={index}>{value||"—"}</td>)}
        {stockColumns.map((site)=><td key={site} data-column-value={counts.sites[site]}><Count value={counts.sites[site]} href={drill(q,{tab:"tokens",view:"tokens",config:key,location:site,status:"physical"})} label={locationLabel(site)}/></td>)}
        <td data-column-value={counts.total}><Count value={counts.total} href={drill(q,{tab:"tokens",view:"tokens",config:key,status:"physical"})} label="Physical stock"/></td><td>{priceRange(items,"Offer Price")}</td><td>{priceRange(items,"Final Price")}</td>
      </tr>;
    })}</tbody></WorkspaceTable>{!models.length&&<p>No matching configurations.</p>}</div>;
}

function Tokens({units,q,serviceNotes,saleActions}:{units:Unit[];q:InventoryQuery;serviceNotes?:Map<string,string>;saleActions?:ReturnType<typeof soldSaleActions>}) {
  if(!units.length)return <p>No matching tokens.</p>;
  const serviceStock=q.status==="service"||q.stockStatus==="service"||q.filterAvailability==="service";
  const issues=serviceStock?(serviceNotes??serviceStockNotes(units)):undefined;
  const soldView=soldStockView(q)||units.every(unit=>unit.status==="Sold");
  const fields=["Stock Status","Brand","Series","Model","Processor","RAM","SSD","Condition","Location",
    ...(soldView?["Customer Name","Contact Number","Amount Sold"]:[...(issues?["Issues"]:["Offer Price","Final Price"]),"Serial number"])];
  const bulkHref=q.model?inventoryUrl({model:q.model,tab:"pricing",config:q.config}):inventoryUrl({...q,view:"bulk",edit:"prices"});
  const [sortField,sortDirection]=q.stockSort?.split("-") ?? [];
  const field = sortField==="model" ? "Model" : sortField==="processor" ? "Processor" : "";
  const initialSort=field ? {index:fields.indexOf(field),descending:sortDirection==="desc"} : undefined;
  const hasSold=units.some(unit=>unit.status==="Sold");
  const actions=hasSold?(saleActions??soldSaleActions()):undefined;
  const rows=units.map((u)=>{
    const sale=u.status==="Sold"?actions?.get(u.token.toLowerCase()):undefined;
    const stock = u.status==="Sold" ? "sold" as const : isService(u) ? "service" as const : undefined;
    const soldDate=displayDate(sale?.date).replaceAll("-","/");
    const status = u.status==="Pending QC" ? "QC Pending" : stock==="sold" ? (soldDate?`Sold (${soldDate})`:"Sold") : stock==="service" ? "Service" : isAvailable(u) ? "Available for Sale" : u.status || "Unverified";
    return {token:u.token,href:inventoryUrl({token:u.token}),stock,
    actions:!soldView&&sale?.remove?<SoldSaleActions actions={sale} showEditAndShare={false}/>:undefined,
    cells:[status,u.brand,u.series,u.model,u.processor,u.fields.RAM,u.fields.SSD,u.condition,locationLabel(u.site),
      ...(soldView?[sale?.customer||"—",sale?.phone||"—",sale?.amount==null?"—":money.format(sale.amount/100)]:
        [...(issues?[issues.get(u.token)||"No issue recorded"]:[price(u.prices["Offer Price"]),price(u.prices["Final Price"])]),u.serial])]};
  });
  return <TokenGrid soldView={soldView} hasActions={rows.some(row=>!!row.actions)} key={`${q.stockSort||""}:${serviceStock}:${soldView}`}
    initialSort={initialSort} fields={fields} bulkHref={hasSold?undefined:bulkHref} rows={rows}/>;
}

function ModelDetail({units,filtered,q,allUnits,products}:{units:Unit[];filtered:Unit[];q:InventoryQuery;allUnits:Unit[];products:ProductStock[]}) {
  const tab=modelTabs.some(([key])=>key===q.tab)?q.tab:"overview";
  const counts=stockCounts(units);
  const events=["overview","transactions","service","pricing","analysis"].includes(tab)?inventoryEvents(allUnits,products,{kind:"laptop",items:units.map(({token})=>token)}):[];
  const selected=new Set((q.selected||"").split(",").filter(Boolean));
  const priceUnits=filtered.filter((unit)=>!selected.size||selected.has(unit.token));
  return <>
    <div className="inventory-summary">
      {([["Physical",counts.total,"physical"],["Available",counts.available,"on-hand"],["Service",counts.service,"service"],["Reserved",counts.reserved,"reserved"]] as const).map(([label,count,status])=>
        <Link href={inventoryUrl({model:q.model,tab:"tokens",status})} key={label}><span>{label}</span><strong>{qty(count)}</strong></Link>)}
      {inventoryStockSites().map((site)=><Link href={inventoryUrl({model:q.model,tab:"tokens",location:site,status:"physical"})} key={site}><span>{locationLabel(site)}</span><strong>{qty(counts.sites[site])}</strong></Link>)}
    </div>
    <nav className="inventory-navigation inventory-print-hide" aria-label="Model tabs">{modelTabs.map(([key,label])=>
      <Link key={key} href={inventoryUrl({model:q.model,tab:key})} aria-current={key===tab?"page":undefined}>{label}</Link>)}</nav>
    {tab==="overview"&&<>
      <section className="admin-card"><h2>Configurations</h2><Configurations units={units} q={q}/></section>
      <Transactions q={q} events={events} title="Model Transaction History"/>
    </>}
    {tab==="configurations"&&<section className="admin-card"><LaptopFilters q={q} units={units} view="laptops" configurations/><Configurations units={filtered} q={q}/></section>}
    {tab==="tokens"&&<section className="admin-card"><LaptopFilters q={q} units={units} view="tokens"/><Tokens units={filtered} q={q}/></section>}
    {tab==="transactions"&&<Transactions q={q} events={events} title="Model Transaction History"/>}
    {tab==="service"&&<Transactions q={q} events={events.filter((event)=>/service|inspection|qc|component/i.test(event.type))} title="Service History"/>}
    {tab==="pricing"&&<>
      <section className="admin-card">
        <h2>Prices by configuration</h2>
        <div className="inventory-actions">{groupStock(units,true).map(({key,unit,items})=><Link key={key} href={inventoryUrl({model:q.model,tab:"pricing",config:key})}>
          {unit.processor||"Unverified"} · {unit.fields.RAM||"—"} · {unit.fields.SSD||"—"} · {unit.condition||"—"} ({items.length})
        </Link>)}{(q.config||q.selected)&&<Link href={inventoryUrl({model:q.model,tab:"pricing"})}>All configurations</Link>}</div>
        <PriceTable units={priceUnits}/>
      </section>
      <Editor units={priceUnits}/>
      <Transactions q={q} events={events.filter(({type,item})=>type==="Price Change"&&priceUnits.some(({token})=>token===item))} title="Price History"/>
    </>}
    {tab==="analysis"&&<Analysis units={units} events={events}/>}
  </>;
}

function PriceTable({units}:{units:Unit[]}) {
  return <div className="admin-stock-table"><WorkspaceTable><thead><tr>{["Token",...priceLabels].map((label)=><th scope="col" key={label}>{label}</th>)}</tr></thead>
    <tbody>{units.map((unit)=><tr key={unit.token}><td><Link href={inventoryUrl({token:unit.token,edit:"prices"})}>{unit.token}</Link></td>
      {priceLabels.map((label)=><td key={label}>{label==="Sale Between"?unit.prices[label]||"—":price(unit.prices[label])}</td>)}</tr>)}</tbody></WorkspaceTable></div>;
}

function Editor({units,mode="prices",cancelHref,issues,auditId}:{units:Unit[];mode?:"prices"|"details";cancelHref?:string;auditId?:string;issues?:ReturnType<typeof tokenIssueEditor>}) {
  if(!units.length)return null;
  return <div className="inventory-print-hide"><InventoryEditor mode={mode} cancelHref={cancelHref} auditId={auditId} fields={mode==="prices"?priceLabels:[...editableDetails.slice(1),editableDetails[0]]}
    serviceIssues={issues?{issues:issues.issues,version:issues.version}:undefined}
    key={units.map(inventoryVersion).join(":")+String(issues?.version ?? "")} entries={units.map((unit)=>({token:unit.token,label:[unit.processor,unit.fields.RAM,unit.fields.SSD,unit.condition].filter(Boolean).join(" · "),
      values:{...tokenValues(unit),...(issues?{Remarks:issues.remarks}:{})},requiresSerial:isAvailable(unit),version:inventoryVersion(unit)}))}/></div>;
}

function AuditTokenDetails({actor,row,auditId}:{
  actor:NonNullable<Awaited<ReturnType<typeof readAdminSession>>>;
  row:NonNullable<ReturnType<typeof readPhysicalAudit>>["checks"][number];auditId:string;
}) {
  const {laptop,unit,issues}=row;
  const job=unit?listServiceJobs().find(job=>job.kind==="Internal Service"&&job.device.token?.toLowerCase()===row.token.toLowerCase()&&
    !["Service Done","Deleted"].includes(job.status)):undefined;
  const operations=job?serviceOperations(actor,job):[];
  const serviceLink=(mode:string)=>"/admin/service?"+new URLSearchParams({job:job!.id,mode,auditId})+"#update-job";
  const finish=unit&&!job&&isService(unit)&&issues.some(issue=>!/^qc pending$/i.test(issue))&&canFinishInventoryService(actor,unit.site);
  return <main className="admin-inventory">
    <h1>Token {row.token}</h1>
    <section className="admin-card">
      <h2>{[laptop.brand,laptop.series,laptop.model].filter(Boolean).join(" ")}</h2>
      <Details data={[["Serial Number",laptop.serial],["Processor",laptop.processor],["RAM",laptop.ram],["SSD",laptop.ssd],["Condition",laptop.condition]]}/>
      {issues.length>0&&<ul>{issues.map(issue=><li key={issue}>{issue}</li>)}</ul>}
      <nav className="inventory-actions" aria-label="Audit token actions">
        <Link href={"/admin/audit?id="+auditId}>Back to Audit</Link>
        {operations.includes("complete")&&<Link href={serviceLink("complete")}>Service Done</Link>}
        {operations.includes("qc")&&<Link href={serviceLink("qc")}>Complete QC</Link>}
        {finish&&<OpenInventoryQC token={row.token} auditId={auditId} complete/>}
        {unit&&!job&&!finish&&unit.status==="Pending QC"&&canCompleteInventoryQC(actor,unit.site)&&<OpenInventoryQC token={row.token} auditId={auditId}/>}
      </nav>
    </section>
  </main>;
}

function TokenDetail({unit,q,events,actor,replacements}:{unit:Unit;q:InventoryQuery;events:InventoryEvent[];replacements:Unit[];actor:NonNullable<Awaited<ReturnType<typeof readAdminSession>>>}) {
  const editable=isPhysical(unit)&&unit.status!=="In Transit";
  const retiredFaulty=unit.retiredFaulty===true;
  const sold=unit.status==="Sold";
  const saleActions=sold?soldSaleActions().get(unit.token.toLowerCase()):undefined;
  const job=editable
    ?listServiceJobs().find((item)=>item.kind==="Internal Service"&&item.device.token?.toLowerCase()===unit.token.toLowerCase()&&!["Service Done","Deleted"].includes(item.status)):undefined;
  const operations=job?serviceOperations(actor,job):[];
  const canMoveToService=!job&&canReportInventoryIssues(actor,unit);
  const issues=isService(unit)||unit.fields["Service Issues"]||q.edit==="details"&&(editable||retiredFaulty)&&actor.role==="Owner / Super Admin"
    ?tokenIssueEditor(unit,isService(unit)):undefined;
  const finishUnlinked=!job&&isService(unit)&&["Service","Inspection Pending","Pending QC","On hand"].includes(unit.status??"")&&
    issues?.issues.length&&canFinishInventoryService(actor,unit.site);
  const link=(path:string,params:Record<string,string>)=>`${path}?${new URLSearchParams(params)}`;
  const auditId=/^\d+$/.test(q.auditId??"")?q.auditId:"";
  const editHref=(edit?:string)=>inventoryUrl({token:unit.token,historyOrder:q.historyOrder,edit,auditId});
  const original=events.find((event)=>event.type===(sold?"Stock OUT / Sale":"Stock IN")&&event.href&&event.countsForAnalysis!==false)
    ||events.find((event)=>event.href&&event.href!==inventoryUrl({token:unit.token}));
  const creation=events.find(event=>event.type==="Stock IN"&&event.countsForAnalysis!==false&&
    /^\/admin\/stock\/in\/[a-f0-9-]{36}$/.test(event.href??""));
  const saleId = original?.type === "Stock OUT / Sale" && original.href?.match(/^\/admin\/sales\/(\d+)$/)?.[1];
  const returnHref = saleId ? link("/admin/replacements",{sale:saleId,token:unit.token}) : editHref("return");
  return <>
    <TokenOverview token={unit.token} unit={unit} events={events} serviceIssues={issues}>
      <nav className="inventory-actions token-quick-actions inventory-print-hide" aria-label="Token quick actions">
        {auditId&&<Link href={"/admin/audit?id="+auditId}>Back to Audit</Link>}
        {(editable||retiredFaulty)&&<Link href={editHref("details")}>Edit Details</Link>}
        {editable&&<Link href={editHref("prices")}>Update Price</Link>}
        {actor.role==="Owner / Super Admin"&&editable&&creation?.href&&<Link href={creation.href+"?edit=1#receipt-editor"}>Edit Token Number</Link>}
        {retiredFaulty&&<>
          <Link href={editHref("delete")+"#delete-token"} data-danger="true">Delete</Link>
          <WhatsAppShare message={stockItemsWhatsAppMessage("Faulty Stock",dateToday(),[
            ["Condition",unit.condition],["Location",locationLabel(unit.site)],
          ],[{kind:"laptop",reference:unit.token,name:unitName(unit),fields:unit.fields,quantity:1,faulty:true}],"Items")}/>
        </>}
        {saleActions&&<SoldSaleActions actions={saleActions}/>}
        {sold&&<Link href={returnHref}>Return or Replace</Link>}
        {isAvailable(unit)&&<Link href={link("/admin/sales/new",{token:unit.token})}>New Sale</Link>}
        {actor.role==="Owner / Super Admin"&&editable&&<Link href={link("/admin/components",{view:"new",token:unit.token,...(job?{job:job.id}:{})})}>Component Movement</Link>}
        {editable&&unit.site!=="Unverified location"&&canConfirmWorkspaceOperation(actor,"Stock Operations")&&
          (isAvailable(unit)&&!job||isServiceMoveLaptop(unit.status,unit.condition)&&job?.status!=="Outside Service")&&
          <Link href={link("/admin/transfers/new",{token:unit.token,purpose:"Stock Move"})}>Stock Move</Link>}
        {canMoveToService&&<Link href={editHref("move-to-service")+"#move-to-service"}>Move to Service</Link>}
        {editable&&unit.site!=="Unverified location"&&!job&&!finishUnlinked&&isService(unit)&&
          <Link href={link("/admin/service",{entry:"1",new:"1",token:unit.token})}>Open Service Job</Link>}
        {job&&operations.includes("complete")&&<Link href={link("/admin/service",{job:job.id,mode:"complete",auditId})+"#update-job"}>Service Done</Link>}
        {job&&<Link href={link("/admin/service",{job:job.id,auditId})}>View Service Job</Link>}
        {job&&operations.includes("qc")&&<Link href={link("/admin/service",{qc:"1",job:job.id,mode:"qc",auditId})+"#update-job"}>Complete QC</Link>}
        {Boolean(finishUnlinked)&&<OpenInventoryQC token={unit.token} complete auditId={auditId}/>}
        {!job&&!finishUnlinked&&unit.status==="Pending QC"&&canCompleteInventoryQC(actor,unit.site)&&<OpenInventoryQC token={unit.token} auditId={auditId}/>}
        {original?.href&&<Link href={original.href}>View Original Transaction</Link>}
      </nav>
    </TokenOverview>
    {q.updated==="1"&&!q.edit&&<p className="admin-card" role="status">Inventory details saved.</p>}
    {(q.issueSaved==="service"||q.issueSaved==="sale")&&<p className="admin-card" role="status">
      {q.issueSaved==="service"?"Issues recorded and laptop moved to Service.":"Issues recorded. Laptop is still available for sale."}
    </p>}
    {q.edit==="move-to-service"&&canMoveToService&&<MoveToServiceForm token={unit.token} version={inventoryVersion(unit)}
      condition={unit.condition} canKeepForSale={isAvailable(unit)} cancelHref={editHref()}/>}
    {q.edit==="prices"&&editable&&<Editor units={[unit]} cancelHref={editHref()}/>}
    {q.edit==="delete"&&retiredFaulty&&<DeleteFaultyToken token={unit.token} version={inventoryVersion(unit)} cancelHref={editHref()}/>}
    {q.edit==="details"&&(editable||retiredFaulty)&&<Editor units={[unit]} mode="details" cancelHref={editHref()} auditId={auditId} issues={actor.role==="Owner / Super Admin"?issues:undefined}/>}
    {q.edit==="return"&&sold&&!saleId&&<ReturnEditor token={unit.token} version={inventoryVersion(unit)} date={dateToday()}
      reference={events.find((event)=>event.type==="Stock OUT / Sale"&&event.countsForAnalysis!==false)?.reference || ""}
      sites={inventoryStockSites().map((site)=>({label:locationLabel(site),value:site}))}
      replacements={replacements.map((item)=>({token:item.token,location:item.site,label:unitName(item)}))}/>}
    <StockTransactionTimeline q={{...q,token:unit.token}} events={events}/>
  </>;
}

function Details({data}:{data:[string,string][]}) {
  return <dl className="admin-token-details">{data.filter(([,value])=>value).map(([key,value])=><div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>;
}

type ProductBalances = ReturnType<typeof productStockBalances>;

function ProductStockList({products,balances,categories,q}:{
  products:ProductStock[];balances:ProductBalances;categories:string[];q:InventoryQuery;
}) {
  const scopedCategories=q.module==="inventory";
  const scope={view:q.overallCategory?"overview":"products",overallCategory:q.overallCategory,
    status:q.status,category:q.overallCategory?undefined:q.category,module:q.module};
  const locationScope={...scope,location:q.location,stockSort:q.stockSort};
  const categoryProducts=filterProducts(products,{category:q.category});
  const siteKeys=q.status==="on-hand"?saleSites():q.status==="reserved"?["Reserved"]:q.status==="transit"?["In Transit"]:inventoryStockSites();
  const locations=[...new Set([...siteKeys,...categoryProducts.flatMap((product)=>Object.entries(balances.get(product.id)??{})
    .filter(([,quantity])=>quantity!==0).map(([site])=>site))])];
  const statusLabel=q.status==="sold"?"Confirmed sales":q.status==="service"?"Faulty stock":q.status==="on-hand"?"Available for Sale":
    Object.entries(inventoryStatuses).find(([key])=>key===q.status)?.[1][0]||"Physical stock";

  return <div className="inventory-available">
    <section className="admin-card inventory-available-section" aria-labelledby="product-stock-location">
      <div className="inventory-panel-title">
        <h2 id="product-stock-location">{statusLabel} by Location</h2>
        <div className="inventory-actions">
          {q.location&&<Link href={inventoryUrl({...scope,stockSort:q.stockSort})}>All locations</Link>}
          {!q.overallCategory&&<Link href={inventoryUrl({view:"tokens",status:q.status,location:q.location})}>Laptop stock</Link>}
        </div>
      </div>
      <ul className="inventory-available-sites" data-all-sites>
        {locations.map((site)=><li key={site}>
          <Link href={inventoryUrl({...locationScope,location:site})} aria-current={q.location===site?"true":undefined}>
            <span>{locationLabel(site)}</span><strong>{qty(productStockTotal(categoryProducts,balances,site))}</strong>
          </Link>
        </li>)}
      </ul>
    </section>
    <section className="admin-card inventory-available-section" aria-labelledby="product-stock-details">
      <h2 id="product-stock-details">Product Details</h2>
      <ProductStockFilters products={products} balances={balances} categories={q.overallCategory||scopedCategories?undefined:categories} q={q} scope={locationScope}/>
      <ProductStockGroups products={products} balances={balances} q={q}/>
    </section>
  </div>;
}

function ProductStockFilters({products,balances,categories,q,scope}:{
  products:ProductStock[];balances:ProductBalances;categories?:string[];q:InventoryQuery;
  scope:Record<string,string|undefined>;
}) {
  const options=matchingStockProducts(products,balances,{category:q.category,status:q.status,location:q.location})
    .map(({id,name})=>({key:id,label:`${name} · ${id}`}));
  return <Fragment key={inventoryUrl(q)}><Form action={inventoryPath} scroll={false} className="inventory-available-filters inventory-print-hide">
    {Object.entries(scope).map(([key,value])=>value&&key!=="stockSort"&&(!categories||key!=="category")?
      <input key={key} type="hidden" name={key} value={value}/>:null)}
    <div className="inventory-available-toolbar">
      <label className="admin-field">Search products<input name="q" type="search" defaultValue={q.q} maxLength={120}
        placeholder="Product ID, model or specification"/></label>
      {categories&&<label className="admin-field">Category<select name="category" defaultValue={q.category||""}>
        <option value="">All categories</option>
        {categories.map((category)=><option value={category} key={category}>{productLabels[category]||category}</option>)}
      </select></label>}
      <label className="admin-field">Product<StockModelSelect name="stockProduct" allLabel="All products" options={options}
        value={q.stockProduct} href={inventoryUrl(scope)}/></label>
      <label className="admin-field">Sort by<select name="stockSort" defaultValue={!q.stockSort||q.stockSort==="name"?"name-asc":q.stockSort}>
        <option value="name-asc">Product name A–Z</option>
        <option value="name-desc">Product name Z–A</option><option value="category-asc">Category A–Z</option>
        <option value="category-desc">Category Z–A</option><option value="quantity-desc">Most stock</option><option value="quantity-asc">Least stock</option>
      </select></label>
      <div className="inventory-actions"><button className="admin-primary">Apply</button>
        <Link href={inventoryUrl(scope)}>Clear filters</Link>
      </div>
    </div>
  </Form></Fragment>;
}

function ProductStockGroups({products,balances,q}:{products:ProductStock[];balances:ProductBalances;q:InventoryQuery}) {
  const matches=matchingStockProducts(products,balances,q);
  return <>
      <p className="inventory-available-scope">{q.location?locationLabel(q.location):"All locations"} · {qty(productStockTotal(matches,balances,q.location))} units</p>
      {matches.length?<InventoryColumnFilters columns={columnOptions(productColumns,q)} sort={q.stockSort}
        rows={matches.map((product)=>{
          const amounts=balances.get(product.id);
          const sites=q.location?[q.location]:Object.keys(amounts??{}).filter((site)=>productStockQuantity(amounts,site)!==0);
          const values={name:product.name,category:product.category,quantity:qty(productStockQuantity(amounts,q.location))};
          return {key:product.id,values,content:<details name="product-stock-groups" className="inventory-laptop-group inventory-product-group">
            <summary>
              <span className="inventory-group-name">{product.name}</span><span>{product.category}</span>
              <strong>{values.quantity}</strong>
            </summary>
            <div className="inventory-group-tokens">
              <p>Product ID <Link href={inventoryUrl({view:"products",product:product.id,txLocation:q.location,module:q.module})}>{product.id}</Link></p>
              <Details data={Object.entries(product.specifications)}/>
              {sites.length>0&&<div className="admin-stock-table"><WorkspaceTable>
                <thead><tr><th scope="col">Location</th><th scope="col">Quantity</th></tr></thead>
                <tbody>{sites.map((site)=><tr key={site}><td>{locationLabel(site)}</td><td>{qty(productStockQuantity(amounts,site))}</td></tr>)}</tbody>
              </WorkspaceTable></div>}
            </div>
          </details>};
        })}/>:<p>No products match these filters.</p>}
  </>;
}

const sumBalances=(value:Record<string,number>)=>Object.values(value).reduce((sum,n)=>sum+n,0);
const productAvailable=(product:ProductStock)=>product.serviceHold?0:inventoryStockSites().reduce((sum,site)=>sum+(product.balances[site]||0),0);
function ProductTable({products,module}:{products:ProductStock[];module?:string}) {
  if(!products.length)return <p>No matching products.</p>;
  const columns=["Product ID","Product","Category","Specifications",...inventoryStockSites().map(locationLabel),"In Transit","Usable Qty","Faulty Qty","Reserved Qty","Available Qty"];
  return <div className="admin-stock-table inventory-table"><WorkspaceTable columnFilters><thead><tr>{columns.map((label)=><th key={label} scope="col">{label}</th>)}</tr></thead>
    <tbody>{products.map((p)=>{
      const url=inventoryUrl({view:"products",product:p.id,module});
      return <tr key={p.id}><td><Link href={url}>{p.id}</Link></td><td>{p.name}</td><td>{p.category}</td>
        <td>{Object.entries(p.specifications).filter(([,value])=>value).map(([label,value])=>`${label}: ${value}`).join(" · ")||"—"}</td>
        {[...inventoryStockSites(),"In Transit"].map((site)=>{
          const quantity=(p.balances[site]||0)+(p.faulty[site]||0);
          return <td key={site} data-column-value={quantity}><Count value={quantity} href={inventoryUrl({view:"products",product:p.id,txLocation:site,module})} label={locationLabel(site)}/></td>;
        })}
        {[p.serviceHold?0:sumBalances(p.balances)-(p.balances.Reserved||0),sumBalances(p.faulty),p.balances.Reserved||0,productAvailable(p)].map((value,index)=><td key={index} data-column-value={value}><Count value={value} href={url} label={columns[9+index]}/></td>)}
      </tr>;
    })}</tbody></WorkspaceTable></div>;
}

function ProductDetail({product,q,events,actor}:{product:ProductStock;q:InventoryQuery;events:InventoryEvent[];actor:NonNullable<Awaited<ReturnType<typeof readAdminSession>>>}) {
  const locations=[...new Set([...inventoryStockSites(),...Object.keys(product.balances),...Object.keys(product.faulty)])].filter((key)=>key!=="Reserved");
  const toy=product.category==="Toys";
  const visibleLocations=toy?locations.filter(site=>product.balances[site]>0||product.faulty[site]>0):locations;
  const route={view:"products",product:product.id,module:q.module,historyOrder:q.historyOrder};
  const original=events.find((event)=>event.type==="Stock IN"&&event.href)||events.find((event)=>event.href);
  const editable=actor.role==="Owner / Super Admin"&&editableQuantityCategories.includes(product.category);
  const detailHref=inventoryUrl({...route,txLocation:q.txLocation});
  const link=(path:string,params:Record<string,string>)=>`${path}?${new URLSearchParams(params)}`;
  const params=new URLSearchParams({product:product.id});
  if(q.txLocation)params.set("location",q.txLocation);
  const canSell=!product.serviceHold&&canStartWorkspaceOperation(actor,"Sales")&&saleLocationsFor(actor).some(site=>product.balances[site]>0);
  const submenus=employeeSubmenus(actor);
  const canMove=canConfirmWorkspaceOperation(actor,"Stock Operations")&&
    (!submenus||submenus.includes(transferSubmenu("Stock Move")))&&
    transactionLocationsFor("transfers",transferLocations).some(site=>canUseLocation(actor,site)&&(product.balances[site]>0||canMoveFaultyQuantity(product.category)&&product.faulty[site]>0));
  const canPrice=productAvailable(product)>0&&hasWorkspacePermission(actor,"Prices","View")&&hasWorkspacePermission(actor,"Prices","Edit");
  const canMoveComponent=["RAM","SSD","Spare Parts"].includes(product.category)&&canStartWorkspaceOperation(actor,"Components");
  return <>
    <ProductOverview product={product} quantities={[
      ...(product.serviceHold?[["Current Condition","Service"] as [string,string]]:[]),
      ["Available Qty",qty(productAvailable(product))],
      [product.serviceHold?"Service Qty":"Usable Qty",qty(sumBalances(product.balances)-(product.balances.Reserved||0))],
      ["Faulty Qty",qty(sumBalances(product.faulty))],
      ["Reserved Qty",qty(product.balances.Reserved||0)],
    ]}>
      {visibleLocations.length>0?<dl className="token-current-details">
        {visibleLocations.map((site)=>{
          const usable=product.balances[site]||0,faulty=product.faulty[site]||0;
          const stock=toy
            ? [usable>0?`${qty(usable)} ${site==="In Transit"?"in transit":"available"}`:"",faulty>0?`${qty(faulty)} faulty`:""].filter(Boolean).join(" · ")
            : `${qty(usable)} ${product.serviceHold?"in service":"usable"} · ${qty(faulty)} faulty`;
          return <div key={site}>
            <dt><span className="token-current-icon"><StoreIcon name="pin"/></span>{locationLabel(site)}</dt>
            <dd>{!toy||canViewFullWorkspace(actor)?<Link href={inventoryUrl({...route,txLocation:site})+"#inventory-history"}
              aria-label={`View transactions at ${locationLabel(site)}`} aria-current={q.txLocation===site?"true":undefined}>{stock}</Link>:stock}</dd>
          </div>;
        })}
      </dl>:toy&&<p>No stock at any location.</p>}
      {!!product.issues?.length&&<section aria-label="Service issues">
        <h3>Service Issues</h3>
        <ul>{product.issues.map(issue=><li key={issue}>{issue}</li>)}</ul>
      </section>}
      {(editable||canPrice||canSell||canMove||canMoveComponent||original?.href)&&
        <nav className="inventory-actions token-quick-actions inventory-print-hide" aria-label="Product quick actions">
          {editable&&<Link href={inventoryUrl({...route,txLocation:q.txLocation,edit:"details"})+"#edit-product"}>Edit Details</Link>}
          {canPrice&&<Link href={link("/admin/prices",{q:product.id,edit:productPriceKey(product.id)})+"#edit-price"}>Update Price</Link>}
          {canSell&&<Link href={`/admin/sales/new?${params}`}>New Sale</Link>}
          {canMoveComponent&&<Link href={link("/admin/components",{view:"new",part:product.id})}>Component Movement</Link>}
          {canMove&&<Link href={`/admin/transfers/new?purpose=Stock+Move&${params}`}>Stock Move</Link>}
          {original?.href&&<Link href={original.href}>View Original Transaction</Link>}
        </nav>}
      <OverviewSaleActions events={events}/>
    </ProductOverview>
    {q.updated==="1"&&<p role="status">Product details saved.</p>}
    {editable&&q.edit==="details"&&<ProductDetailsEditor id={product.id} issues={product.issues??[]} cancelHref={detailHref}
      fields={Object.fromEntries(quantityFields[product.category as "CPU"|"Monitor"|"RAM"|"SSD"].map(label=>[label,product.specifications[label]??""]))}/>}
    {canViewFullWorkspace(actor)&&<StockTransactionTimeline q={{...q,...route}} events={filterEvents(events,{txLocation:q.txLocation})}/>}
  </>;
}

const transactionCategories=["Laptop","Monitor","CPU","RAM","SSD"] as const;

function Transactions({q,events,title="All Transactions",showStockFilters=false}:{
  q:InventoryQuery;events:InventoryEvent[];title?:string;showStockFilters?:boolean;
}) {
  const result=filterEvents(events,q), size=50;
  const last=Math.max(1,Math.ceil(result.length/size));
  const page=Math.min(last,Math.max(1,Number.parseInt(q.page||"1",10)||1));
  const columns=["Date","What Happened","Token / Product ID","Model / Product","Location","Record","Details"];
  const carried=["view","model","tab","token","product","category","module","q"];
  const filters=[["txToken",q.txCategory==="Laptop"?"Token number":q.txCategory?"Product ID":"Token / Product ID"]];
  if(showStockFilters)filters.push(["txItem",q.txCategory==="Laptop"?"Laptop model":q.txCategory?"Product name":"Model or product name"]);
  if(!q.txCategory||q.txCategory==="Laptop")filters.push(["txConfig","Configuration"]);

  const categoryEvents=showStockFilters?filterEvents(events,{txCategory:q.txCategory}):events;
  const locations=new Set<string>(inventoryStockSites());
  if(showStockFilters)for(const event of events)for(const site of transactionLocations(event))locations.add(site);
  const scopeLink=(update:Record<string,string|undefined>)=>tabLink(q,update)+"#inventory-history";
  const clearHref=inventoryUrl(Object.fromEntries(
    [...carried.filter((key)=>key!=="q"),"txCategory","txLocation"].map((key)=>[key,q[key]]),
  ))+"#inventory-history";
  const visibleEvents=result.slice((page-1)*size,page*size);
  return <section id="inventory-history" className={`admin-card${showStockFilters?" inventory-available-section inventory-transactions":""}`}>
    <h2>{title}</h2>
    {showStockFilters&&<>
      <ul className="inventory-available-sites inventory-print-hide" data-all-sites aria-label="Transactions by location">
        <li><Link href={scopeLink({txLocation:undefined})} aria-current={!q.txLocation?"true":undefined}>
          <span>All locations</span>
        </Link></li>
        {[...locations].map((site)=><li key={site}><Link href={scopeLink({txLocation:site})} aria-current={q.txLocation===site?"true":undefined}>
          <span>{locationLabel(site)}</span>
        </Link></li>)}
      </ul>
      <nav className="inventory-actions inventory-print-hide" aria-label="Transaction product filters">
        {["",...transactionCategories].map((category)=><Link key={category}
          href={scopeLink({txCategory:category||undefined,transaction:undefined,txToken:undefined,txItem:undefined,txConfig:undefined})}
          aria-current={(q.txCategory||"")===category?"true":undefined}>{category||"All transactions"}</Link>)}
      </nav>
    </>}
    <Form key={inventoryUrl(q)} action={inventoryPath+"#inventory-history"} className="admin-stock-fields inventory-filter inventory-print-hide">
      {carried.map((key)=>q[key]&&<input type="hidden" key={key} name={key} value={q[key]}/>)}
      {!carried.some((key)=>q[key])&&<input type="hidden" name="view" value="transactions"/>}
      {showStockFilters&&q.txCategory&&<input type="hidden" name="txCategory" value={q.txCategory}/>}
      <label className="admin-field">Transaction type<select name="transaction" defaultValue={q.transaction||""}><option value="">All types</option>
        {[...new Set(categoryEvents.map(({type})=>type))].sort().map((type)=><option key={type} value={type}>{activityTitle(type)}</option>)}</select></label>
      {filters.map(([key,label])=><label key={key} className="admin-field">{label}<input name={key} defaultValue={q[key]}/></label>)}
      <label className="admin-field">Location<select name="txLocation" defaultValue={q.txLocation||""}><option value="">All locations</option>
        {(showStockFilters?[...locations]:[...stockColumns,"Location unverified"]).map((site)=><option key={site} value={site}>{locationLabel(site)}</option>)}</select></label>
      <label className="admin-field">Sort by<select name="txSort" defaultValue={q.txSort||""}>
        <option value="">Latest first</option>
        <option value="name-asc">Model / product A–Z</option>
        <option value="name-desc">Model / product Z–A</option>
      </select></label>
      <DateInput className="admin-field" label="From" name="from" defaultValue={q.from} />
      <DateInput className="admin-field" label="To" name="to" defaultValue={q.to} />
      <div className="inventory-actions"><button className="admin-primary">Apply filters</button><Link href={clearHref}>Clear filters</Link></div>
    </Form>
    {result.length?<div className="admin-stock-table inventory-table"><WorkspaceTable columnFilters rowDetails={visibleEvents.map((event)=><InventoryTransactionSummary key={event.key} event={event}/>)}>
      <thead><tr>{columns.map((column)=><th scope="col" key={column}>{column}</th>)}</tr></thead>
      <tbody>{visibleEvents.map((event)=><tr key={event.key}>
        <td>{displayDate(event.date)||"—"}</td><td><TransactionType type={event.type}/></td>
        <td>{event.itemHref&&!q.token&&!q.product?<Link href={event.itemHref}>{event.item}</Link>:event.item}</td>
        <td>{event.itemName||"—"}</td>
        <td>{activityLocation(event.type,event.from,event.to)||"—"}</td>
        <td>{event.href?<Link href={event.href}>{(!event.historical&&event.reference)||"View details"}</Link>:(!event.historical&&event.reference)||"—"}</td>
        <td/>
      </tr>)}</tbody></WorkspaceTable></div>:<p>{events.length?"No transactions match these filters.":"No transactions have been recorded for this stock yet."}</p>}
    {last>1&&<nav className="admin-pagination inventory-print-hide" aria-label="Transaction pages">
      {page>1&&<Link href={tabLink(q,{page:page-1})+"#inventory-history"}>Previous</Link>}
      <span>Page {page} of {last} · {result.length} records</span>
      {page<last&&<Link href={tabLink(q,{page:page+1})+"#inventory-history"}>Next</Link>}
    </nav>}
  </section>;
}

function Analysis({units,events}:{units:Unit[];events:InventoryEvent[]}) {
  const a=modelAnalysis(units,events),counts=stockCounts(units);
  const sources=a.byLocation.filter((row)=>row.surplus>0).map((row)=>({...row}));
  const transfers=a.byLocation.flatMap((row)=>{
    let remaining=row.shortage;
    return sources.flatMap((source)=>{
      const amount=Math.min(remaining,source.surplus);
      if(!amount||source.location===row.location)return [];
      remaining-=amount;source.surplus-=amount;
      return [{from:source.location,to:row.location,amount}];
    });
  });
  return <section className="admin-card">
    <h2>Sales &amp; Purchase Analysis</h2>
    <Details data={[["Total Units Received",qty(a.received)],["Total Units Sold",qty(a.sold)],["Current Physical Stock",qty(counts.total)],
      ["Available Stock",qty(counts.available)],["Service Stock",qty(counts.service)],["Returned Units",qty(a.returned)],["Replacement Units",qty(a.replacements)],
      ...a.salesWindows.map(({days,qty:count}):[string,string]=>[`Sales in Last ${days} Days`,qty(count)]),
      ["Stock Age",a.age===null?"No dated receiving records":`${a.age} days average · ${a.ageCoverage} of ${counts.total} units`],
      ["Customer Enquiries",a.enquiries===null?"No linked storefront listing":qty(a.enquiries)]]}/>
    <h3>Location comparison</h3>
    <div className="admin-stock-table"><WorkspaceTable><thead><tr>{["Location","Available","Sales · Last 30 Days","Shortfall","Surplus"].map((label)=><th scope="col" key={label}>{label}</th>)}</tr></thead>
      <tbody>{a.byLocation.map((row)=><tr key={row.location}><td>{locationLabel(row.location)}</td><td><Count value={row.stock}
        href={inventoryUrl({model:units[0].modelKey,tab:"tokens",location:row.location,status:"on-hand"})}/></td>
        <td>{row.last30}</td><td>{row.shortage}</td><td>{row.surplus}</td></tr>)}</tbody></WorkspaceTable></div>
    <h3>Transfer recommendations</h3>
    {transfers.length?<ul>{transfers.map(({from,to,amount})=><li key={`${from}:${to}`}>{qty(amount)} from {locationLabel(from)} to {locationLabel(to)}</li>)}</ul>:<p>No transfers suggested from recorded demand.</p>}
    <p><strong>Suggested Purchase Quantity</strong> · {qty(a.suggested)} after suggested transfers.</p>
    <p className="inventory-info">Uses recorded sales over the last 30 days as the target.</p>
  </section>;
}
