import { quantityProducts } from "./quantity-receipts.mjs";

const currency = new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR",maximumFractionDigits:2,minimumFractionDigits:0});

export function toyPrice(value:string|undefined) {
  const amount=String(value??"").replace(/[₹,\s]/g,"");
  return /^\d+(?:\.\d+)?$/.test(amount)?currency.format(Number(amount)):"—";
}

export function toyInventory(allowed:(site:string)=>boolean) {
  return quantityProducts().filter(product=>product.category==="Toys").flatMap(product=>{
    const locations=Object.entries(product.balances).filter(([site])=>site!=="Reserved"&&site!=="In Transit"&&site!=="Other"&&allowed(site));
    if(!locations.length)return [];
    return [{...product,toyCategory:product.specifications["Toy Category"]||"Other Toys",
      available:locations.reduce((sum,[,quantity])=>sum+Math.max(0,quantity),0)}];
  });
}

export function availableToyPrices(allowed:(site:string)=>boolean,mode:"retail"|"wholesale") {
  const field=mode==="retail"?"Offer Price":"Wholesale Price";
  return toyInventory(allowed).flatMap(toy=>{
    const price=toyPrice(toy.specifications[field]);
    return toy.available>0&&price!=="—"?[{...toy,price}]:[];
  });
}
