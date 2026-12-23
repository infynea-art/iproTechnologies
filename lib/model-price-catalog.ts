import { inventoryUnits,isAvailable } from "./workspace-inventory";
import { quantityProducts } from "./quantity-receipts.mjs";
import { laptopPriceKey,modelPrices,productPriceKey } from "./model-prices.mjs";

type PriceLabel="Offer Price"|"Final Price";
type CatalogRow={key:string;category:string;brand:string;name:string;configuration:string;available:number;
  assigned:{offer:string|null;final:string|null};current:Record<PriceLabel,string>};

export function modelPriceCatalog(location=""):CatalogRow[] {
  const pricing=modelPrices();
  const groups=new Map<string,{row:CatalogRow;offers:Set<string>;finals:Set<string>}>();
  for(const unit of inventoryUnits()){
    if(!isAvailable(unit)||location&&unit.site!==location)continue;
    const key=laptopPriceKey(unit.fields);
    if(!key)continue;
    let group=groups.get(key);
    if(!group){
      group={row:{key,category:"Laptop",brand:unit.brand,name:[unit.brand,unit.series,unit.model].filter(Boolean).join(" "),
        configuration:[unit.processor,unit.fields.RAM,unit.fields.SSD].filter(Boolean).join(" · "),
        available:0,assigned:pricing.get(key)??{offer:null,final:null},current:{"Offer Price":"","Final Price":""}},
        offers:new Set(),finals:new Set()};
      groups.set(key,group);
    }
    group.row.available++;
    group.offers.add(unit.prices["Offer Price"]);
    group.finals.add(unit.prices["Final Price"]);
  }
  const display=(values:Set<string>)=>values.size>1?"Varies by token":[...values][0]??"";
  const laptops=[...groups.values()].map(({row,offers,finals})=>({...row,current:{
    "Offer Price":display(offers),"Final Price":display(finals),
  }}));
  const products=quantityProducts().map(product=>{
    const key=productPriceKey(product.id);
    return {key,category:product.category,brand:product.specifications.Brand?.split(" | ")[0].trim()||"Unspecified",name:product.name,configuration:product.id,
      available:product.serviceHold?0:location?product.balances[location]??0:Object.entries(product.balances).reduce((sum,[site,qty])=>sum+(site==="Reserved"?0:qty),0),
      assigned:pricing.get(key)??{offer:null,final:null},
      current:{"Offer Price":product.specifications["Offer Price"]??"","Final Price":product.specifications["Final Price"]??""}};
  });
  return [...laptops,...products.filter(row=>row.available>0)]
    .sort((a,b)=>a.category.localeCompare(b.category)||a.name.localeCompare(b.name,"en-IN",{numeric:true})||a.configuration.localeCompare(b.configuration));
}

export const modelPriceColumns=[
  ["name","Model / Product"],["configuration","Configuration"],["category","Category"],["available","Available"],
  ["offer","Offer Price"],["final","Final Price"],
] as const;

const collator=new Intl.Collator("en-IN",{numeric:true,sensitivity:"base"});

export function sortModelPriceRows(rows:CatalogRow[],column:string,direction:string) {
  const sort=modelPriceColumns.find(([key])=>key===column)?.[0] ?? "name";
  const sign=direction==="desc"?-1:1;
  const value=(row:CatalogRow)=>{
    if(sort!=="offer"&&sort!=="final")return row[sort];
    const text=row.current[sort==="offer"?"Offer Price":"Final Price"].replace(/[₹,\s]/g,"");
    return /^\d+(?:\.\d+)?$/.test(text)?Number(text):undefined;
  };
  return [...rows].sort((a,b)=>{
    const left=value(a),right=value(b);
    if(left===undefined&&right!==undefined)return 1;
    if(right===undefined&&left!==undefined)return -1;
    const order=typeof left==="number"&&typeof right==="number"?left-right:collator.compare(String(left??""),String(right??""));
    return sign*order||collator.compare(a.name,b.name)||collator.compare(a.configuration,b.configuration);
  });
}
