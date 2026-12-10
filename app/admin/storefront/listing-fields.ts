import type { CategoryId,Condition,Product } from "@/lib/products";
import { isPublicListingField } from "@/lib/storefront-specs";

export const categoryLabels:Record<CategoryId,string>={laptops:"Laptops",desktops:"Desktops",monitors:"Monitors",accessories:"Accessories and parts"};
export const conditions:Condition[]=["Excellent","Good","Fair","Service","Faulty","For Circle"];
export const editableDetail=(label:string)=>isPublicListingField(label)&&!/^(brand|model|qty|quantity|stock quantity|listed quantity|offer price|condition|promotion)$/i.test(label.trim());
export const defaultSpecs:Record<CategoryId,string[]>={
  laptops:["Series","Processor","RAM","SSD","Screen size","Resolution","Touch / non touch","Graphics","Warranty"],
  desktops:["Series","Processor","RAM","SSD","Graphics","Wi-Fi","Ports","Warranty"],
  monitors:["Screen size","Resolution","Panel type","Refresh rate","Ports","Warranty"],
  accessories:["Category","Series","Compatibility","Warranty"],
};

export type ListingResult={error?:string};
export const listingPath="/admin?section=storefront";
export const listingUrl=(id:string)=>listingPath+"&listing="+encodeURIComponent(id);
export const listingName=(product:Product)=>product.options?.website?.title||product.model;
