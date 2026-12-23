"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import sharp from "sharp";
import { readAdminSession } from "../session";
import { administrativeAudit,hasWorkspacePermission } from "@/lib/workspace-policy.mjs";
import { emptyBalances,getListing,inventoryDb,listInventory,storefrontSpecNames } from "@/lib/inventory";
import { storefrontStockSources } from "@/lib/storefront-stock";
import { componentType } from "@/lib/stock-family";
import { transact } from "@/lib/staff-db.mjs";
import type { CategoryId,Product,ProductDetail } from "@/lib/products";
import { categoryLabels,conditions,defaultSpecs,editableDetail,listingUrl,type ListingResult } from "./listing-fields";

const text=(form:FormData,key:string)=>String(form.get(key)??"").trim();
const inr=new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR",minimumFractionDigits:0,maximumFractionDigits:2});

async function photosFrom(form:FormData) {
  const files=form.getAll("photos").filter((file):file is File=>file instanceof File&&file.size>0);
  if(files.length>8||files.reduce((size,file)=>size+file.size,0)>16*1024*1024)throw Error("Choose up to eight photos totalling 16 MB or less.");
  const images=[];
  for(const file of files) {
    const image=sharp(Buffer.from(await file.arrayBuffer()),{limitInputPixels:32_000_000});
    const format=(await image.metadata()).format;
    if(!["jpeg","png","webp"].includes(format??""))throw Error("Use JPEG, PNG or WebP photos.");
    const data=await image.rotate().resize({width:1800,height:1800,fit:"inside",withoutEnlargement:true}).webp({quality:85}).toBuffer();
    images.push({id:randomUUID(),data});
  }
  return images;
}

export async function saveListing(id:string,_:ListingResult,form:FormData):Promise<ListingResult> {
  const actor=await readAdminSession();
  const creating=!id;
  if(!actor||!hasWorkspacePermission(actor,"Storefront","View")||!hasWorkspacePermission(actor,"Storefront",creating?"Create":"Edit")) {
    return {error:"Your role does not have permission to save this listing."};
  }
  const existing=id?getListing(id):undefined;
  if(id&&(!existing||existing.version!==Number(form.get("version"))))return {error:"This listing changed. Reopen it before saving."};
  const category=text(form,"category") as CategoryId;
  const brand=text(form,"brand"),model=text(form,"model");
  const price=text(form,"price"),summary=text(form,"summary"),title=text(form,"title");
  const stockSource=text(form,"stockSource");
  const condition=conditions.find((value)=>value===form.get("condition"));
  if(!Object.hasOwn(categoryLabels,category)||(!brand&&!stockSource)||!model||brand.length>90||model.length>140||title.length>140||summary.length>600||
    ((price||!stockSource)&&!/^\d{1,8}(\.\d{1,2})?$/.test(price)))return {error:"Enter a category, brand, model, and valid offer price in rupees."};
  if(existing&&existing.product.category!==category)return {error:"The category of an existing listing cannot be changed."};
  const labels=form.getAll("specLabel");
  const values=form.getAll("specValue");
  const allowedLabels=new Map([
    ...storefrontSpecNames().filter(({active})=>active).map(({label})=>[label.toLowerCase(),label] as const),
    ...defaultSpecs[category].map((label)=>[label.toLowerCase(),label] as const),
    ...(existing?.product.details??[]).map(({label})=>[label.toLowerCase(),label] as const),
  ]);
  const presetId=text(form,"presetStock");
  const preset=presetId?storefrontStockSources().get(presetId):undefined;
  if(preset?.category===category)for(const {label} of preset.specs)allowedLabels.set(label.toLowerCase(),label);
  const details:ProductDetail[]=[];
  const names=new Set<string>();
  if(labels.length!==values.length||labels.length>70)return {error:"Enter up to 70 specifications."};
  for(const [index,raw] of labels.entries()) {
    const label=allowedLabels.get(String(raw).trim().toLowerCase()),value=String(values[index]).trim();
    if(!value)continue;
    if(!label||label.length>80||value.length>350||!editableDetail(label)||names.has(label.toLowerCase()))return {error:"Choose unique specification names from Administration and enter a valid value."};
    names.add(label.toLowerCase());
    details.push({label,value});
  }
  const highlights=text(form,"highlights").split(/\r?\n/).map((value)=>value.trim()).filter(Boolean);
  const promotion=text(form,"promotion"),priority=text(form,"priority"),bookingAmount=text(form,"bookingAmount");
  const validity=text(form,"validity"),terms=text(form,"terms");
  if(highlights.length>12||highlights.some((value)=>value.length>150)||promotion.length>70||
    priority&&!/^\d{1,4}$/.test(priority)||bookingAmount&&!/^\d{1,8}(\.\d{1,2})?$/.test(bookingAmount)||validity.length>150||terms.length>2500) {
    return {error:"Check the limits on highlights, promotion and reservation settings."};
  }
  const published=form.get("published")==="yes";
  if(published!==Boolean(existing?.published)&&!hasWorkspacePermission(actor,"Storefront","Confirm"))return {error:"Publishing access is required to change visibility."};
  if(stockSource&&stockSource!==existing?.product.options?.stockSource&&storefrontStockSources().get(stockSource)?.category!==category) {
    return {error:"Choose a linked stock item in the same category."};
  }
  const upgrades:NonNullable<NonNullable<Product["options"]>["upgrades"]>={};
  if(category==="laptops")for(const part of ["ram","ssd"] as const) {
    const capacity=form.getAll(part+"Capacity"),prices=form.getAll(part+"Price"),ids=form.getAll(part+"Component");
    if(capacity.length>12||capacity.length!==prices.length||capacity.length!==ids.length)return {error:"Enter up to 12 upgrade options per component type."};
    upgrades[part]=[];
    const capacities=new Set<string>();
    for(const [index,raw] of capacity.entries()) {
      const label=String(raw).trim();
      if(!label)continue;
      const componentId=String(ids[index]),price=String(prices[index]);
      const prior=existing?.product.options?.upgrades?.[part]?.[index];
      const item=componentId?getListing(componentId):undefined;
      const unchangedComponent=prior&&prior.capacity===label&&(prior.componentId??"")===componentId;
      if(label.length>40||capacities.has(label.toLowerCase())||!/^\d{1,8}(\.\d{1,2})?$/.test(price)||
        (!unchangedComponent&&(!item||componentType(item.product)?.toLowerCase()!==part))) {
        return {error:"Enter a capacity, price and matching component for each upgrade."};
      }
      capacities.add(label.toLowerCase());
      upgrades[part].push({capacity:label,extraPrice:Number(price),componentId,disabled:form.get(part+"Disabled-"+index)==="yes"});
    }
  }
  const listingId=id||brand+"-"+model;
  const newId=id||listingId.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"").slice(0,105)+"-"+randomUUID().slice(0,8);
  const previous=existing?.product;
  const images=await photosFrom(form).catch((error:unknown)=>error instanceof Error&&/^(Choose|Use)/.test(error.message)?error.message:"One of the photos could not be read. Use JPEG, PNG or WebP.");
  if(typeof images==="string")return {error:images};
  const existingPhotos=previous?.options?.photos??[];
  const newPhotos=images.map(({id})=>({src:"/product-media/"+id,alt:brand+" "+model}));
  const photoChoices=new Map([
    ...existingPhotos.map((photo,index)=>["saved:"+index,photo] as const),
    ...newPhotos.map((photo,index)=>["new:"+index,photo] as const),
  ]);
  const order=text(form,"photoOrder");
  let keys:unknown;
  try {keys=order?JSON.parse(order):[...photoChoices.keys()];}
  catch {return {error:"The photo order could not be read. Reopen the listing and try again."};}
  if(!Array.isArray(keys)||keys.length>16||new Set(keys).size!==keys.length||
    keys.some((key)=>typeof key!=="string"||!photoChoices.has(key))||
    newPhotos.some((_,index)=>!keys.includes("new:"+index))) {
    return {error:"Use a valid order with up to 16 photos per listing."};
  }
  const photos=keys.map((key)=>photoChoices.get(key)!);
  const removedPhotos=existingPhotos.filter((photo)=>!photos.some((keep)=>keep.src===photo.src));
  const video=previous?.options?.video;
  const videoFile=form.get("video");
  const upload=videoFile instanceof File&&videoFile.size?videoFile:undefined;
  if((video&&upload||form.get("removeVideo")==="yes"||removedPhotos.length>0)&&form.get("confirmMediaRemoval")!=="yes")
    return {error:"Confirm the removal of the selected uploads before saving."};
  if(upload&&upload.size>12*1024*1024)return {error:"Upload an MP4 video of 12 MB or less."};
  const videoData=upload?Buffer.from(await upload.arrayBuffer()):undefined;
  if(videoData&&(videoData.length<12||videoData.toString("ascii",4,8)!=="ftyp"))return {error:"Choose an MP4 video."};
  if((upload?.size??0)+form.getAll("photos").reduce<number>((size,file)=>size+(file instanceof File?file.size:0),0)>19*1024*1024){
    return {error:"Upload less than 19 MB at a time."};
  }
  const videoId=videoData?randomUUID():undefined;
  const product:Product={
    id:newId,category,brand,model,summary,specs:highlights,price:price?inr.format(Number(price)):"Ask for price",condition,qty:previous?.qty??0,details,
    options:{
      ...previous?.options,stockSource:stockSource||undefined,upgrades:category==="laptops"?upgrades:previous?.options?.upgrades,
      website:{title:title||undefined,description:summary||undefined,promotion:promotion||undefined,featured:form.get("featured")==="yes",priority:priority?Number(priority):undefined},
      photos,
      video:videoId?{src:"/product-media/"+videoId}:form.get("removeVideo")==="yes"?undefined:video,
      bookingPolicy:category==="laptops"?{
        enabled:form.get("allowReservations")==="yes",amount:bookingAmount?Number(bookingAmount):undefined,validity:validity||undefined,terms:terms||undefined,
      }:previous?.options?.bookingPolicy,
    },
  };
  const db=inventoryDb();
  const saved=transact(()=>{
    if(existing) {
      const changes=db.prepare("UPDATE inventory SET published=?,version=version+1 WHERE id=? AND version=?").run(Number(published),id,existing.version);
      if(!changes.changes)return false;
    } else {
      db.prepare("INSERT INTO inventory(id,product,published,balances) VALUES (?,?,?,?)")
        .run(newId,JSON.stringify(product),Number(published),JSON.stringify(emptyBalances));
    }
    db.prepare(`INSERT INTO storefront_listing_edits(product_id,product) VALUES (?,?)
      ON CONFLICT(product_id) DO UPDATE SET product=excluded.product`).run(newId,JSON.stringify(product));
    const insert=db.prepare("INSERT INTO media(id,product_id,content_type,data) VALUES (?,?,?,?)");
    for(const {id,data} of images)insert.run(id,newId,"image/webp",data);
    if(videoId&&videoData)insert.run(videoId,newId,"video/mp4",videoData);
    const requestedRemoval=removedPhotos.map(({src})=>src);
    if(video?.src&&video.src!==product.options?.video?.src)requestedRemoval.push(video.src);
    const active=new Set([...(product.options?.photos??[]).map(({src})=>src),product.options?.video?.src,product.options?.video?.captions,...product.options?.showcaseSequence?.frames??[]]);
    const remove=db.prepare("DELETE FROM media WHERE id=? AND product_id=?");
    for(const src of requestedRemoval) {
      const mediaId=src.match(/^\/product-media\/([a-f0-9-]{36})$/)?.[1];
      if(mediaId&&!active.has(src))remove.run(mediaId,newId);
    }
    administrativeAudit(actor.id,"Storefront",creating?"Create listing":"Update listing",newId,
      previous?{product:previous,published:existing?.published}:null,{product,published});
    return true;
  });
  if(!saved)return {error:"This listing changed while you were saving. Reopen it and try again."};
  revalidatePath("/admin");
  revalidatePath("/admin/transactions");
  revalidatePath("/");
  revalidatePath("/laptops/[id]","page");
  revalidatePath("/laptops/[id]/details","page");
  redirect(listingUrl(newId)+"&saved=1");
}

export async function deleteListingDraft(id:string,version:number,form:FormData) {
  if(form.get("confirmDeletion")!=="yes")return;
  const actor=await readAdminSession();
  if(!actor||!hasWorkspacePermission(actor,"Storefront","View")||!hasWorkspacePermission(actor,"Storefront","Delete Draft"))return;
  const listing=getListing(id);
  if(!listing||listing.published||listing.version!==version)redirect(listingUrl(id)+"&problem=changed");
  const db=inventoryDb();
  const removed=transact(()=>{
    const current=getListing(id);
    if(!current||current.published||current.version!==version)return false;
    const linked=db.prepare(`SELECT 1 WHERE EXISTS(SELECT 1 FROM inventory_units WHERE product_id=?)
      OR EXISTS(SELECT 1 FROM movements WHERE product_id=?) OR EXISTS(SELECT 1 FROM laptop_enquiries WHERE product_id=?)
      OR EXISTS(SELECT 1 FROM listing_activity WHERE listing_id=?)`).get(id,id,id,id);
    const linkedUpgrade=listInventory().some(({product})=>product.id!==id&&
      Object.values(product.options?.upgrades??{}).some((options)=>options.some((option)=>option.componentId===id)));
    if(linked||linkedUpgrade||Object.values(current.balances).some((quantity)=>quantity!==0))return false;
    db.prepare("DELETE FROM media WHERE product_id=?").run(id);
    db.prepare("DELETE FROM inventory WHERE id=?").run(id);
    administrativeAudit(actor.id,"Storefront","Delete listing draft",id,{name:listing.product.model},null);
    return true;
  });
  if(!removed)redirect(listingUrl(id)+"&problem=linked");
  revalidatePath("/admin");
  revalidatePath("/admin/transactions");
  redirect("/admin?section=storefront&deleted=1");
}
