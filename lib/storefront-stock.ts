import "server-only";
import { cache } from "react";
import { createHash } from "node:crypto";
import { inventoryUnits,isAvailable } from "./workspace-inventory";
import { quantityProducts } from "./quantity-receipts.mjs";
import type { CategoryId,Condition,ProductDetail } from "./products";

export type StockSource={
  id:string;category:CategoryId;label:string;balances:Record<string,number>;
  brand:string;model:string;condition?:Condition;specs:ProductDetail[];
};

export const storefrontStockSources=cache(()=>{
  const sources=new Map<string,StockSource>();
  for(const unit of inventoryUnits()) {
    if(unit.brand==="Unverified"||unit.model==="Unverified")continue;
    const fields=unit.fields;
    const variantDetails=[
      {label:"Screen size",value:fields["Screen Size"]||fields["Screen size"]},
      {label:"Resolution",value:fields.Resolution},
      {label:"Touch / non touch",value:fields["Touch / NOn Touch"]||fields["Touch / non touch"]||fields.Touch},
      {label:"Keyboard backlight",value:fields["Keyboard BL"]||fields["Keyboard Backlight"]},
    ].filter(({value})=>Boolean(value));
    const displayKey=createHash("sha256").update(JSON.stringify(variantDetails.map(({label,value})=>[label,value.trim().toLowerCase()]))).digest("hex").slice(0,12);
    const id="laptop:"+unit.modelKey+":"+unit.configKey+":"+displayKey;
    const details=[unit.processor,fields.RAM,fields.SSD,unit.condition,
      ...variantDetails.map(({label,value})=>label+" "+value)].filter(Boolean).join(" · ");
    const source:StockSource=sources.get(id)??{id,category:"laptops" as const,
      label:[unit.brand,unit.series,unit.model].filter(Boolean).join(" ")+(details?" · "+details:""),
      brand:unit.brand,model:[unit.series,unit.model].filter(Boolean).join(" "),condition:unit.condition as Condition,
      specs:[
        {label:"Series",value:unit.series},{label:"Processor",value:unit.processor},{label:"RAM",value:fields.RAM},{label:"RAM Upgrade Option",value:fields["RAM Upgrade Option"]},
        {label:"SSD",value:fields.SSD},{label:"Graphics",value:fields.Graphics},...variantDetails,
      ].filter(({value})=>Boolean(value)),
      balances:{}};
    if(isAvailable(unit))source.balances[unit.site]=(source.balances[unit.site]??0)+1;
    sources.set(id,source);
  }
  for(const item of quantityProducts()) {
    if(!item.name)continue;
    const id="product:"+item.id;
    const category=item.category==="CPU"?"desktops":item.category==="Monitor"?"monitors":"accessories";
    sources.set(id,{id,category,label:item.name+" · "+item.category,balances:item.balances,brand:"",model:item.name,specs:[]});
  }
  return sources;
});
