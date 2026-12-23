import Link from "next/link";
import {notFound} from "next/navigation";
import {employeeSubmenus} from "@/lib/employee-navigation";
import {canStartWorkspaceOperation,canUseLocation,hasWorkspacePermission,resolveWorkspaceLocation} from "@/lib/workspace-policy.mjs";
import {dashboardAccess,dashboardData,getDashboardPeriod,matchesServiceQueue,type DashboardActor} from "@/lib/dashboard/data";
import {staffDb} from "@/lib/staff-db.mjs";
import {canViewSaleDocument,saleTableExists} from "@/lib/workspace-sales.mjs";
import {customerDirectory} from "@/lib/customer-details";
import {filterUnits,isAvailable} from "@/lib/workspace-inventory";
import {displayDate} from "@/lib/date-format";
import {documentReferences} from "@/lib/workspace-policy.mjs";
import {dateToday} from "@/lib/service-workflow";

type Module="Inventory"|"Stock Operations"|"Sales"|"Returns & Replacements"|"Customers"|"Components"|"Finance"|"Reports"|"Service & QC";
type Query=Record<string,string|string[]|undefined>;
type Cell=string|number|{label:string;href:string};
const money=(amount:number|null)=>amount===null?"—":new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR"}).format(amount/100);

export function EmployeeModule({actor,module,path,query}:{actor:DashboardActor;module:Module;path:string;query:Query}){
  if(!hasWorkspacePermission(actor,module,"View"))notFound();
  const read=(name:string)=>typeof query[name]==="string"?query[name].trim().slice(0,250):"";
  const access=dashboardAccess(actor);
  const location=access.locations.find(site=>site.stockName===read("location"))?.stockName??"";
  const scope=(site:string)=>canUseLocation(actor,site)&&(!location||resolveWorkspaceLocation(site)===location);
  const custom=read("from")&&read("to");
  const period=(read("from")||read("to"))?getDashboardPeriod("custom",read("from")||"2000-01-01",read("to")||dateToday()):getDashboardPeriod(read("period")||"month","","");
  const paymentDetails=module==="Sales"&&read("view")==="payments";
  const seeFinance=hasWorkspacePermission(actor,"Sensitive","Finance & Account Balances");
  const effective={...access,stock:module==="Inventory"||module==="Reports",components:module==="Components",transfers:module==="Stock Operations",
    sales:module==="Sales"||module==="Returns & Replacements",finance:seeFinance&&(module==="Finance"||paymentDetails),service:module==="Service & QC"};
  const data=dashboardData(actor,effective,location,period,"day",true);
  let title:string=module;
  let columns:string[]=[];
  let rows:Cell[][]=[];
  let limited="";
  switch(module){
    case "Service & QC":{
      title="Service History";
      columns=["Reference","Date","Location","Service Type","Status"];
      const references=documentReferences("service");
      const type=read("type"),status=read("status"),queue=read("queue");
      rows=data.jobs.filter(job=>(!type||job.kind===type)&&(!status||job.status===status)&&
        (!queue||matchesServiceQueue(job,queue))).map(job=>[references.get(job.id)??job.id,displayDate(job.intake.date),job.intake.location,job.kind,job.status]);
      break;
    }
    case "Inventory":{
      title="Inventory";
      columns=["Token","Brand","Model","Processor","Location","Status"];
      const filters={status:read("status")||read("stockStatus"),brand:read("brand"),stockScope:read("stockScope")};
      rows=filterUnits(data.units,filters).filter(unit=>!read("token")||unit.token.toLowerCase()===read("token").toLowerCase())
        .map(unit=>[unit.token,unit.brand,unit.model,unit.processor,unit.site,isAvailable(unit)?"Available for Sale":unit.status??""]);
      if(!read("token")&&!read("brand")&&(read("view")==="products"||read("category"))){
        columns=["Product","Category","Location","Stock","Quantity"];
        rows=data.categoryStock.filter(row=>!read("category")||row.category===read("category"))
          .map(row=>[{label:row.name,href:"/admin/inventory?"+new URLSearchParams({view:"products",product:row.id,txLocation:row.site})},row.category,row.site,row.bucket,row.quantity]);
      }else if(read("view")==="transactions"){
        title="Inventory Transaction History";
        columns=["Date","Operation","Reference","Item","Location","Status"];
        rows=data.recent.map(row=>[displayDate(row.date),row.type,row.reference,row.item,row.location,row.status]);
      }
      break;
    }
    case "Stock Operations":
      title=path==="/admin/stock/in"?"Stock IN":"Transfer History";
      columns=["Date","Operation","Reference","Item","Location","Status"];
      rows=data.recent.filter(row=>path==="/admin/stock/in"?/stock in|receiv/i.test(row.type):/move|transfer|dispatch|received/i.test(row.type))
        .map(row=>[displayDate(row.date),row.type,row.reference,row.item,row.location,row.status]);
      break;
    case "Sales":
      title=paymentDetails?"Payment Details":"Sales History";
      if(paymentDetails){
        columns=["Sale","Location","Due","Outstanding"];
        if(seeFinance)rows=data.dueSales.map(row=>["SALE-"+row.id,row.location,displayDate(row.due),money(row.outstanding)]);
        else limited="Finance & Account Balances permission is required to view payment details.";
      }else{
        const nativeSales=saleTableExists("workspace_sales")?staffDb().prepare("SELECT id,seller_id,location FROM workspace_sales").all() as {id:number;seller_id:number;location:string}[]:[];
        const visibleSaleLinks=new Set(nativeSales.filter(row=>canViewSaleDocument(actor,row)).map(row=>"/admin/sales/"+row.id));
        columns=["Date","Token / Product","Model","Location","Quantity","Status",...(access.customerInfo?["Customer"]:[]),...(seeFinance?["Amount"]:[])];
        rows=data.periodSales.map(row=>[displayDate(row.date),row.href&&visibleSaleLinks.has(row.href)?{label:row.token||"Open Sale",href:row.href}:row.token,[row.brand,row.model].filter(Boolean).join(" "),row.location,row.quantity,row.status,
          ...(access.customerInfo?[row.customer]:[]),...(seeFinance?[money(row.amount)]:[])]);
      }
      break;
    case "Returns & Replacements":
      columns=["Date","Token / Product","Location","Quantity",...(seeFinance?["Amount"]:[])];
      rows=data.periodReturns.map(row=>[displayDate(row.date),row.token,row.location,row.quantity,...(seeFinance?[money(row.amount)]:[])]);
      break;
    case "Customers":
      title="Customer Details";
      columns=["Name","Phone","Email","Store","Purchases"];
      if(access.customerInfo)rows=customerDirectory().flatMap(row=>{
        const purchases=row.purchases.filter(purchase=>scope(purchase.store));
        return purchases.length?[[row.name,row.phone,row.email,[...new Set(purchases.map(purchase=>purchase.store))].join(", "),purchases.length]]:[];
      });
      else limited="Customer Information permission is required to view customer details.";
      break;
    case "Components":
      title=read("view")==="history"?"Component Transaction History":"Component Inventory";
      if(read("view")==="history"){
        columns=["Date","Operation","Reference","Item","Location"];
        rows=data.recent.filter(row=>/component|RAM|SSD/i.test(row.type)).map(row=>[displayDate(row.date),row.type,row.reference,row.item,row.location]);
      }else{
        columns=["Component","Category","Location","Stock","Quantity"];
        rows=data.categoryStock.map(row=>[row.name,row.category,row.site,row.bucket,row.quantity]);
      }
      break;
    case "Finance":
      title="Finance Overview";
      columns=["Account","Incoming","Outgoing","Balance"];
      if(seeFinance)rows=data.balanceRows.map(row=>[row.account.name,money(row.incoming),money(row.outgoing),money(row.balance)]);
      else limited="Finance & Account Balances permission is required to view account activity.";
      break;
    case "Reports":
      title=read("report")==="condition"?"Stock by Condition":"Stock by Location";
      if(read("report")==="condition"){
        columns=["Condition","Quantity"];
        const totals=new Map<string,number>();
        for(const unit of data.units)totals.set(unit.condition||"Unspecified",(totals.get(unit.condition||"Unspecified")??0)+1);
        rows=[...totals];
      }else{
        columns=["Location","Physical","Available","Service"];
        rows=data.byLocation.map(row=>[row.site,row.physical,row.available,row.service]);
      }
      break;
  }
  const submenus=employeeSubmenus(actor);
  const entry=module==="Sales"&&!paymentDetails?{href:"/admin/sales/new",label:"New Sale"}:
    module==="Components"?{href:"/admin/components?view=new",label:"New Movement"}:undefined;
  const search=read("q").toLowerCase();
  const filtered=rows.filter(row=>!search||row.map(cell=>typeof cell==="object"?cell.label:cell).join(" ").toLowerCase().includes(search));
  const page=Math.max(1,Math.min(Math.ceil(filtered.length/20),Number.parseInt(read("page"),10)||1));
  const asQuery=Object.fromEntries(Object.entries(query).flatMap(([key,value])=>typeof value==="string"?[[key,value]]:[]));
  const href=(target:number)=>path+"?"+new URLSearchParams({...asQuery,page:String(target)});
  return <main className="admin-inventory">
    <h1>{title}</h1>
    {entry&&canStartWorkspaceOperation(actor,module)&&(!submenus||submenus.includes(entry.href))&&
      <Link href={entry.href}>{entry.label}</Link>}
    {module==="Finance"&&<Link href="/admin/administration/payments?module=finance">Payment Accounts</Link>}
    <form className="admin-card admin-stock-filters" method="get" action={path}>
      {Object.entries(asQuery).filter(([key])=>!["q","location","page","period"].includes(key)).map(([key,value])=><input key={key} type="hidden" name={key} value={value}/>)}
      <label className="admin-field">Location<select name="location" defaultValue={location}><option value="">All authorized locations</option>
        {access.locations.map(site=><option key={site.id} value={site.stockName}>{site.name}</option>)}</select></label>
      {["Stock Operations","Sales","Returns & Replacements","Components","Finance"].includes(module)&&!custom&&
        <label className="admin-field">Period<select name="period" defaultValue={period.key}><option value="month">This Month</option><option value="today">Today</option><option value="last-month">Last Month</option><option value="week">This Week</option></select></label>}
      <label className="admin-field">Search<input type="search" name="q" defaultValue={read("q")}/></label>
      <button className="admin-primary">Apply</button>
    </form>
    {limited?<p role="status">{limited}</p>:<div className="admin-stock-table"><table>
      <thead><tr>{columns.map(column=><th key={column} scope="col">{column}</th>)}</tr></thead>
      <tbody>{filtered.slice((page-1)*20,page*20).map((row,index)=><tr key={index}>{row.map((cell,key)=><td key={key}>{typeof cell==="object"?<Link href={cell.href}>{cell.label}</Link>:cell}</td>)}</tr>)}
        {!filtered.length&&<tr><td colSpan={columns.length}>No records found.</td></tr>}</tbody>
    </table></div>}
    {filtered.length>20&&<nav className="admin-pagination" aria-label="Records pages">
      {page>1&&<Link href={href(page-1)}>Previous</Link>}<span>Page {page} of {Math.ceil(filtered.length/20)}</span>
      {page*20<filtered.length&&<Link href={href(page+1)}>Next</Link>}
    </nav>}
  </main>;
}
