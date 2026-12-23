import "server-only";
import { cache } from "react";
import { emptyBalances,listInventory,type Listing } from "./inventory";
import { priceList,priceListPrice } from "./price-list";
import { storefrontStockSources,type StockSource } from "./storefront-stock";
import { stores } from "./store-contact";
import { isPublicListingField } from "./storefront-specs";
import type { Product } from "./products";

export type StoreCity=typeof stores[number]["city"];
export const storefrontCity=(value:unknown):StoreCity|undefined=>stores.find(({city})=>city.toLowerCase()===value)?.city;
const normalize=(value:string)=>value.toLowerCase().replace(/[^a-z0-9]/g,"");

function matchesListing(product:Product,source:StockSource) {
  if(product.options?.stockSource)return product.options.stockSource===source.id;
  if(product.category!==source.category||normalize(product.brand+product.model)!==normalize(source.brand+source.model))return false;
  const spec=(label:string)=>product.details.find(detail=>detail.label.toLowerCase()===label)?.value||"";
  return ["processor","ram"].every(label=>{
    const actual=source.specs.find(detail=>detail.label.toLowerCase()===label)?.value;
    return !actual||normalize(actual)===normalize(spec(label));
  });
}

export const storefrontCatalogue=cache((city:StoreCity)=>{
  const store=stores.find(store=>store.city===city)!;
  const site=store.stockLocation;
  const saved=listInventory().filter(({product})=>!product.id.startsWith("price-catalogue-"));
  const sources=new Map<string,StockSource[]>();
  for(const source of storefrontStockSources().values()){
    if((source.balances[site]??0)<=0)continue;
    const key=source.priceListKey??source.id;
    const group=sources.get(key)??[];
    group.push(source);
    sources.set(key,group);
  }
  return priceList(site).flatMap(({rows})=>rows.flatMap(row=>{
    const available=sources.get(row.productId?"product:"+row.productId:row.key)??[];
    if(!available.length)return [];
    const listings=saved.filter(({product})=>available.some(source=>matchesListing(product,source)));
    const listing=listings.find(row=>row.published);
    if(!listing&&listings.length)return [];
    const values=row.values;
    if(!values.Model||/^(unverified|unknown)$/i.test(values.Model))return [];
    const qty=available.reduce((sum,source)=>sum+source.balances[site],0);
    const category=available[0].category;
    const brand=values.Brand||available[0].brand;
    const displayModel=values.Series&&!values.Model.toLowerCase().startsWith(values.Series.toLowerCase()+" ")
      ?values.Series+" "+values.Model:values.Model;
    const offer=priceListPrice(values["Offer Price"]);
    const price=offer&&!/^(none|n\/a|—|-)$/i.test(offer) ? offer : "Ask for price";
    const details=Object.entries(values).filter(([label,value])=>value&&isPublicListingField(label)&&!/^(brand|model|condition|offer price)$/i.test(label)).map(([label,value])=>({label,value}));
    const specs=[values.Processor,values.RAM,values.SSD,values["Screen Size"]].filter(Boolean);
    const product:Product={...listing?.product,id:`price-catalogue-${city.toLowerCase()}-${row.key}`,
      category,brand,model:displayModel,price,qty,specs,condition:values.Condition as Product["condition"]||undefined,
      summary:listing?.product.summary||([brand,displayModel].filter(Boolean).join(" ")+(specs.length?" · "+specs.join(" · "):"")),
      details:[...details,...(listing?.product.details??[]).filter(({label})=>isPublicListingField(label)&&
        !Object.keys(values).some(key=>key.toLowerCase()===label.toLowerCase())&&!/^(qty|condition|offer price)$/i.test(label))],
      options:{...listing?.product.options,stockSource:undefined,trackedAvailability:false,website:{...listing?.product.options?.website,title:undefined}}};
    const result:Listing={product,balances:{...emptyBalances,[site]:qty},published:true,version:listing?.version??0};
    return [{...result,existingId:listing?.product.id,city}];
  }));
});

export function storefrontListing(id:string) {
  const generated=id.match(/^price-catalogue-(bangalore|chennai)-[a-f0-9]{64}$/);
  const city=storefrontCity(generated?.[1]);
  if(city)return storefrontCatalogue(city).find(row=>row.product.id===id);
  for(const store of stores) {
    const listing=storefrontCatalogue(store.city).find(row=>row.existingId===id);
    if(listing)return listing;
  }
}
