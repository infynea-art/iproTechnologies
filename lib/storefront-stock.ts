import "server-only";
import { cache } from "react";
import { createHash } from "node:crypto";
import { inventoryUnits,isAvailable } from "./workspace-inventory";
import { laptopPriceListKey } from "./price-list";
import { serviceStockNotes } from "./workspace-service";
import { quantityProducts } from "./quantity-receipts.mjs";
import { isPublicListingField } from "./storefront-specs";
import type { CategoryId,Condition,ProductDetail } from "./products";

export type StockSource={
  id:string;priceListKey?:string;category:CategoryId;label:string;balances:Record<string,number>;
  brand:string;model:string;condition?:Condition;specs:ProductDetail[];
};

export const storefrontStockSources=cache(()=>{
  const sources=new Map<string,StockSource>();
  const units=inventoryUnits();
  const issues=serviceStockNotes(units.filter(isAvailable),false);
  for(const unit of units) {
    if(unit.brand==="Unverified"||unit.model==="Unverified")continue;
    const fields=unit.fields;
    const available=isAvailable(unit)&&![unit.remarks,fields.Remarks,issues.get(unit.token)].some(value=>value&&/\b(?:circle\s+sale|for\s+circle)\b/i.test(value));
    const variantDetails=[
      {label:"Screen size",value:fields["Screen Size"]||fields["Screen size"]},
      {label:"Resolution",value:fields.Resolution},
      {label:"Touch / non touch",value:fields["Touch / NOn Touch"]||fields["Touch / Non Touch"]||fields["Touch / non touch"]||fields.Touch},
      {label:"Keyboard backlight",value:fields["Keyboard BL"]||fields["Keyboard Backlight"]},
    ].filter(({value})=>Boolean(value));
    const displayKey=createHash("sha256").update(JSON.stringify(variantDetails.map(({label,value})=>[label,value.trim().toLowerCase()]))).digest("hex").slice(0,12);
    const id="laptop:"+unit.modelKey+":"+unit.configKey+":"+displayKey;
    const details=[unit.processor,fields.RAM,fields.SSD,unit.condition,
      ...variantDetails.map(({label,value})=>label+" "+value)].filter(Boolean).join(" · ");
    const existing=sources.get(id);
    const source:StockSource=existing&&(!available||Object.keys(existing.balances).length)?existing:{id,category:"laptops" as const,
      label:[unit.brand,unit.series,unit.model].filter(Boolean).join(" ")+(details?" · "+details:""),
      priceListKey:laptopPriceListKey(unit.brand,unit.model,unit.processor,fields.RAM||""),
      brand:unit.brand,model:[unit.series,unit.model].filter(Boolean).join(" "),condition:unit.condition as Condition,
      specs:[
        {label:"Series",value:unit.series},{label:"Processor",value:unit.processor},
        {label:"Processor generation",value:fields.Variant?fields.Processor:""},{label:"RAM",value:fields.RAM},{label:"RAM Upgrade Option",value:fields["RAM Upgrade Option"]||fields["RAM Upgrade"]},
        {label:"SSD",value:fields.SSD},{label:"Graphics",value:fields.Graphics},...variantDetails,
      ].filter(({value})=>Boolean(value)),
      balances:{}};
    if(available)source.balances[unit.site]=(source.balances[unit.site]??0)+1;
    sources.set(id,source);
  }
  for(const item of quantityProducts()) {
    if(!item.name||item.category==="Toys")continue;
    const id="product:"+item.id;
    const category=item.category==="CPU"?"desktops":item.category==="Monitor"?"monitors":"accessories";
    const brand=item.specifications.Brand?.split(" | ")[0].trim()||"";
    const model=brand&&item.name.toLowerCase().startsWith(brand.toLowerCase()+" ")?item.name.slice(brand.length+1):item.name;
    sources.set(id,{id,category,label:item.name+" · "+item.category,balances:item.serviceHold?{}:item.balances,brand,model,
      specs:Object.entries(item.specifications).filter(([label,value])=>value&&isPublicListingField(label)&&
        !/^(brand|model|condition|offer price|qty|quantity)$/i.test(label)).map(([label,value])=>({label,value}))});
  }
  return sources;
});
