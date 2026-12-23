import Image from "next/image";
import Link from "next/link";
import { Suspense } from "react";
import { notFound,redirect } from "next/navigation";
import { readAdminSession } from "@/app/admin/session";
import { StoreIcon } from "@/app/store-icon";
import { getListing,availableBalances } from "@/lib/inventory";
import { storefrontStockSources } from "@/lib/storefront-stock";
import { priceList,priceListPrice } from "@/lib/price-list";
import { storefrontCatalogue } from "@/lib/storefront-catalogue";
import { stores } from "@/lib/store-contact";
import { hasWorkspacePermission } from "@/lib/workspace-policy.mjs";
import { processorGeneration } from "@/lib/processor-generation.mjs";
import { storefrontProduct } from "@/lib/storefront-specs";
import { listingName,listingPath,listingUrl } from "../listing-fields";
import "./configuration.css";

export default function ConfigurationPage(props:PageProps<"/admin/storefront/configuration">) {
  return <Suspense fallback={<p role="status">Loading configuration…</p>}><Configuration {...props}/></Suspense>;
}

async function Configuration({searchParams}:PageProps<"/admin/storefront/configuration">) {
  const actor=await readAdminSession();
  if(!actor)redirect("/admin/login");
  if(!hasWorkspacePermission(actor,"Storefront","View"))notFound();
  const query=await searchParams;
  const listing=typeof query.listing==="string"?getListing(query.listing):undefined;
  const sourceId=listing?.product.options?.stockSource??(typeof query.stock==="string"?query.stock:"");
  const source=storefrontStockSources().get(sourceId);
  if(!listing&&!source)notFound();
  const product=listing?storefrontProduct(listing.product):undefined;
  const title=[product?.brand??source?.brand,product?listingName(product):source?.model].filter(Boolean).join(" ");
  const balances=listing?availableBalances(listing):source!.balances;
  const photos=product?.options?.photos??[];
  const canEdit=hasWorkspacePermission(actor,"Storefront",listing?"Edit":"Create");
  const edit=listing?listingUrl(listing.product.id):listingPath+"&new=1&stock="+encodeURIComponent(sourceId);
  const editPhotos=edit+"&photos=1#listing-photos";
  const slots=Array.from({length:Math.max(3,photos.length)},(_,index)=>({
    index,photo:photos[index],label:["Front","Side","Keyboard"][index]??`Photo ${index+1}`,
  }));
  const displayed=new Map((source?.specs??[]).map(detail=>[detail.label.toLowerCase(),detail]));
  for(const detail of product?.details??[]) {
    if(!displayed.has(detail.label.toLowerCase()))displayed.set(detail.label.toLowerCase(),detail);
  }
  const laptop=(product?.category??source?.category)==="laptops";
  const processor=displayed.get("processor")?.value.trim()??"";
  const variant=displayed.get("variant")?.value.trim()||processor;
  const generation=displayed.get("processor generation")?.value||processorGeneration(variant)||processor;
  const ordinal=generation.match(/\b\d{1,2}(?:st|nd|rd|th)\b/i)?.[0];
  if(variant){
    const value=ordinal&&!/\b\d{1,2}(?:st|nd|rd|th)\b/i.test(variant)?`${variant} ${ordinal} Gen`:variant;
    displayed.set("processor",{label:"Processor",value});
  }
  const ramUpgrade=displayed.get("ram upgrade option")??displayed.get("ram upgrade");
  if(laptop&&ramUpgrade?.value.trim().toLowerCase()==="yes"){
    displayed.set(ramUpgrade.label.toLowerCase(),{...ramUpgrade,value:"Upgradable to 32 GB"});
  }
  if(laptop){
    const storage=displayed.get("ssd")??displayed.get("storage");
    const capacity=storage?.value.trim();
    displayed.set(storage?.label.toLowerCase()??"ssd",{
      label:storage?.label??"SSD",value:capacity?`${capacity} · Upgradable to 2 TB`:"Upgradable to 2 TB",
    });
  }
  const specs=[...displayed.values()].filter(({label,value})=>value&&!/^(brand|series|model|condition|qty|offer price|processor generation|variant)$/i.test(label));
  const order=["processor","screen size","resolution","ram","ram upgrade option","ram upgrade","ssd","storage","keyboard backlight","touch / non touch","graphics"];
  const rank=(label:string)=>{const index=order.indexOf(label.toLowerCase());return index<0?order.length:index;};
  specs.sort((a,b)=>rank(a.label)-rank(b.label));
  const offers=stores.flatMap(({city,stockLocation})=>{
    const row=source&&priceList(stockLocation).flatMap(group=>group.rows).find(row=>
      row.key===source.priceListKey||row.productId&&source.id==="product:"+row.productId);
    const price=row?priceListPrice(row.values["Offer Price"]):listing?
      storefrontCatalogue(city).find(row=>row.existingId===listing.product.id)?.product.price:undefined;
    return price?[{city,price}]:[];
  });
  return <main className="storefront-configuration">
    <header className="storefront-configuration-bar">
      <div><Link href={listingPath}>← Storefront Settings</Link><span> / {title}</span></div>
      {canEdit&&<Link href={edit}>Edit details</Link>}
    </header>
    <section className="storefront-configuration-media" aria-label="Product images">
      <div className="storefront-configuration-bar"><h2>Product Images</h2>{canEdit&&<Link href={editPhotos}>Bulk Upload</Link>}</div>
      <form action="/admin/storefront/configuration/photos" method="get">
        {listing&&<input type="hidden" name="listing" value={listing.product.id}/>}
        <div className="storefront-configuration-gallery">
          {slots.map(({index,photo,label})=><div className="storefront-configuration-tile" key={index}>
            <div className="storefront-configuration-preview">{photo?
              <Image src={photo.src} alt={photo.alt||`${title} — ${label}`} fill sizes="(max-width: 600px) 45vw, 25vw" unoptimized/>:
              <StoreIcon name="laptop"/>}</div>
            <div className="storefront-configuration-caption">
              <label>{photo&&<input type="checkbox" name="photo" value={index} aria-label={`Select ${label}`}/>} {label}</label>
              {photo&&<a href={photo.src} download aria-label={`Download ${label}`}><StoreIcon name="download"/></a>}
            </div>
          </div>)}
          {canEdit&&<Link href={editPhotos} className="storefront-configuration-tile">
            <span className="storefront-configuration-preview"><span aria-hidden="true">＋</span></span>
            <span className="storefront-configuration-caption">Add images</span>
          </Link>}
        </div>
        <div className="storefront-configuration-tools">
          {canEdit&&photos.length>1&&<Link href={editPhotos}>Rearrange</Link>}
          {photos.length?<><button type="submit" name="scope" value="selected">Download Selected</button>
            <button type="submit" name="scope" value="all">Download All</button></>:<span>Images upload pending</span>}
        </div>
      </form>
    </section>
    <section className="storefront-configuration-specs">
      <h1>Model: {title}</h1>
      <ul>{specs.map(({label,displayLabel,value})=><li key={label}><span aria-hidden="true">✅ </span><strong>{displayLabel||label}:</strong> {value}</li>)}</ul>
      <p className="storefront-configuration-offer"><strong>Offer:</strong> {offers.length?
        offers.map(({city,price})=>`${city} ${price}`).join(" · "):product?.price||"Not set"}</p>
    </section>
    <footer className="storefront-configuration-bar">
      <span>Stock availability · {stores.map(({city,stockLocation})=>`${city} ${Math.max(0,balances[stockLocation]??0)}`).join(" · ")}</span>
      <Link href={"/admin/inventory?q="+encodeURIComponent(source?.model??product?.model??"")}>Inventory</Link>
    </footer>
  </main>;
}
