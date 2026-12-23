import { activityLocation,activityTitle } from "@/lib/record-display";
import { readAdminSession } from "../../session";
import { displayDate } from "@/lib/date-format";
import { matchesServiceStockIssue,serviceStockNotes } from "@/lib/workspace-service";
import { inventorySpreadsheet } from "@/lib/inventory-spreadsheet";
import { quantityProducts } from "@/lib/quantity-receipts.mjs";
import { readInventoryQuery,filterEvents,filterUnits,inventoryEvents,inventoryUnits,laptopInventorySearch,matchingStockProducts,priceLabels,productStockBalances,productStockQuantity,stockSites } from "@/lib/workspace-inventory";

export async function GET(request:Request) {
  const user=await readAdminSession();
  if(!user || user.role!=="Owner / Super Admin") return new Response(null,{status:403});
  const params=new URL(request.url).searchParams;
  const q=readInventoryQuery(Object.fromEntries([...new Set(params.keys())].map(key=>{
    const values=params.getAll(key);
    return [key,values.length===1?values[0]:values];
  })));
  const units=inventoryUnits(), products=quantityProducts();
  const matching=filterUnits(units,q).filter((u)=>!q.token||u.token.toLowerCase()===q.token.toLowerCase());
  const history=q.view==="transactions"||q.tab==="transactions"||q.tab==="service"||q.tab==="analysis";
  const productView=q.view==="products"||Boolean(q.product||q.stockCategory);
  let rows:(string|number|null)[][];
  if(history) {
    const scope=q.product?{kind:"product" as const,items:[q.product]}:q.token||q.model?{kind:"laptop" as const,items:q.token?[q.token]:matching.map(({token})=>token)}:undefined;
    const events=filterEvents(inventoryEvents(units,products,scope),q).filter((event)=>q.tab!=="service"||/service|inspection|qc|component/i.test(event.type));
    rows=[["Date","Transaction Type","Token / Product ID","Model / Product","Processor","RAM","SSD","Qty","Location","Condition","Sold Amount","Reference","Remarks","Updated by"],
      ...events.map((e)=>[displayDate(e.date),activityTitle(e.type),e.item,e.itemName??"",e.processor,e.ram,e.ssd,e.qty,activityLocation(e.type,e.from,e.to),e.condition,e.amount,e.historical?"":e.reference,e.notes,e.actor])];
  } else if(productView) {
    const status=q.status||q.stockStatus;
    const balances=productStockBalances(products,status);
    const matches=matchingStockProducts(products,balances,{...q,status,category:q.stockCategory||q.category});
    const specifications=(p:typeof products[number])=>Object.entries(p.specifications).map(([key,value])=>`${key}: ${value}`).join(" · ");
    if(status||q.location) {
      const sites=q.location?[q.location]:[...new Set([...stockSites,...matches.flatMap((p)=>Object.keys(balances.get(p.id)??{}))])];
      rows=[["Product ID","Category","Product","Specifications",...sites,"Total Quantity"],
        ...matches.map((p)=>[p.id,p.category,p.name,specifications(p),
          ...sites.map((site)=>productStockQuantity(balances.get(p.id),site)),
          productStockQuantity(balances.get(p.id),q.location)])];
    } else {
      rows=[["Product ID","Category","Product","Specifications",...stockSites,"Usable Qty","Service Qty","Faulty Qty","Reserved Qty"],
        ...matches.map((p)=>[p.id,p.category,p.name,specifications(p),
            ...stockSites.map((site)=>(p.balances[site]||0)+(p.faulty[site]||0)),
            ...[false,true].map(service=>Boolean(p.serviceHold)===service
              ? Object.entries(p.balances).reduce((sum,[bucket,value])=>sum+(bucket==="Reserved"?0:value),0):0),
            Object.values(p.faulty).reduce((sum,value)=>sum+value,0),p.balances.Reserved||0])];
    }
  } else {
    const {matches:laptopRows}=laptopInventorySearch(units,q);
    const serviceNotes=q.status==="service"||q.stockStatus==="service"||q.filterAvailability==="service"?serviceStockNotes(laptopRows):undefined;
    rows=[["Token","Brand","Series","Model","Processor","RAM","SSD","Graphics","Condition","Location","Availability",
      ...(serviceNotes?["Issues"]:priceLabels),"Serial number"],
      ...laptopRows.filter((u)=>matchesServiceStockIssue(serviceNotes,u,q.serviceIssue)).map((u)=>[u.token,u.brand,u.series,u.model,u.processor,u.fields.RAM||"",u.fields.SSD||"",u.fields.Graphics||"",u.condition,u.site,u.status,...(serviceNotes?[serviceNotes.get(u.token)||"No issue recorded"]:priceLabels.map((label)=>u.prices[label])),u.serial])];
  }
  return new Response(new Uint8Array(inventorySpreadsheet(rows)),{headers:{
    "Content-Type":"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "Content-Disposition":'attachment; filename="ipro-inventory.xlsx"',"Cache-Control":"private, no-store",
  }});
}
