import { inventoryUnits,isAvailable } from "../workspace-inventory";
import { quantityProducts } from "../quantity-receipts.mjs";
import { saleLocations } from "../workspace-sales.mjs";
import { transactionLocationsFor } from "../workspace-policy.mjs";
import { purchaseImpact } from "../administration-approval";
import { fold,pricingRules,type Pricing } from "./store";

export type StockOption = {id:string;product:string;kind:"laptop"|"quantity";brand:string;model:string;category:string;processor:string;ram:string;ssd:string;screen:string;condition:string;quantity:number;location:string;retail:number};
export function availableB2BStock():StockOption[] {
  const laptops:StockOption[]=inventoryUnits().filter(isAvailable).map(unit=>({
    id:unit.token,product:[unit.brand,unit.series,unit.model].filter(Boolean).join(" "),kind:"laptop",brand:unit.brand,model:unit.model,
    category:"Laptop",processor:unit.processor,ram:unit.fields.RAM||"",ssd:unit.fields.SSD||"",screen:unit.fields["Screen Size"]||"",
    condition:unit.condition,quantity:1,location:unit.site,retail:purchaseImpact(unit.prices["Offer Price"]),
  }));
  const locations=transactionLocationsFor("sales",saleLocations);
  return [...laptops,...quantityProducts().filter(product=>!product.serviceHold).flatMap(product=>locations.filter(site=>(product.balances[site]??0)>0).map(site=>({
    id:product.id,product:product.name,kind:"quantity" as const,brand:product.specifications.Brand||"",model:product.specifications.Model||product.name,
    category:product.category,processor:product.specifications.Processor||"",ram:product.specifications.RAM||"",ssd:product.specifications.SSD||"",
    screen:product.specifications["Screen Size"]||"",condition:product.specifications.Condition||"",quantity:product.balances[site],location:site,
    retail:purchaseImpact(product.specifications["Offer Price"]),
  })))];
}
export function wholesalePrice(stock:StockOption,category:string,quantity:number,rules:Pricing[]) {
  const names=[stock.id,stock.product,stock.model].map(fold);
  return rules.filter(rule=>rule.category===category&&names.includes(fold(rule.product))&&rule.quantity<=quantity)
    .sort((a,b)=>b.quantity-a.quantity||names.indexOf(fold(a.product))-names.indexOf(fold(b.product)))[0]?.price;
}
export function salePricingOptions(stock=availableB2BStock()) {
  const rules=pricingRules();
  return stock.map(item=>({id:item.id,location:item.location,kind:item.kind,group:fold(item.product),
    rules:rules.filter(rule=>[item.id,item.product,item.model].some(value=>fold(value)===fold(rule.product)))
      .sort((a,b)=>b.quantity-a.quantity||Number(fold(b.product)===fold(item.id))-Number(fold(a.product)===fold(item.id)))
      .map(({category,quantity,price})=>({category,quantity,price}))}));
}
