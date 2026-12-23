"use client";
import { AmountInput } from "@/app/components/amount-input";

import { startTransition,useActionState,useRef,useState } from "react";
import { SpecificationsEditor } from "./specifications-editor";
import { PhotoEditor,initialPhotos } from "./photo-editor";
import { ProductCover } from "@/app/product-details";
import type { CategoryId,Product } from "@/lib/products";
import { saveListing,deleteListingDraft } from "./actions";
import { categoryLabels,conditions,defaultSpecs,editableDetail,listingName,listingPath } from "./listing-fields";

export function ListingEditor({product,version,published,canPublish,canDelete,saved,stockSources,components,preset,specificationNames,openPhotos}:{
  openPhotos?:boolean;
  specificationNames:{label:string;heading:string;active:boolean}[];
  preset?:{id:string;category:CategoryId;brand:string;model:string;condition?:Product["condition"];specs:Product["details"]};
  stockSources:{id:string;category:CategoryId;label:string}[];
  components:{id:string;label:string;part:"ram"|"ssd"}[];
  product?:Product;version:number;published:boolean;canPublish:boolean;canDelete:boolean;saved:boolean;
}) {
  const [result,submit,pending]=useActionState(saveListing.bind(null,product?.id??""),{});
  const deletion=useRef<HTMLFormElement>(null);
  const [category,setCategory]=useState<CategoryId>(product?.category??preset?.category??"laptops");
  const [photos,setPhotos]=useState(()=>initialPhotos(product));
  const [upgradeCount,setUpgradeCount]=useState({ram:0,ssd:0});
  const source=product?.options?.stockSource??(preset?.category===category?preset.id:undefined);
  const suggested=new Map(preset?.category===category?preset.specs.map((row)=>[row.label.toLowerCase(),row]):[]);
  const defaultRows=defaultSpecs[category].map((label)=>({label,value:suggested.get(label.toLowerCase())?.value??""}));
  const specs=product?.details.filter(({label})=>editableDetail(label))??[...defaultRows,
    ...[...suggested.values()].filter((row)=>!defaultRows.some(({label})=>label.toLowerCase()===row.label.toLowerCase()))];
  const options=product?.options;
  const booking=options?.bookingPolicy;
  return <>
  <form className="sf-editor" action={submit} onSubmit={(event)=>{
    event.preventDefault();
    const form=new FormData(event.currentTarget);
    const replacingVideo=options?.video&&Boolean((form.get("video") as File|null)?.size);
    const removingPhotos=photos.filter(({file})=>!file).length<(options?.photos?.length??0);
    if(replacingVideo||removingPhotos||form.get("removeVideo")==="yes") {
      if(!window.confirm("Selected uploads will be permanently removed from this listing when saved. Are you sure?"))return;
      form.set("confirmMediaRemoval","yes");
    }
    form.delete("photos");
    let uploadIndex=0;
    const order=photos.map(({key,file})=>{
      if(!file)return key;
      form.append("photos",file);
      return "new:"+uploadIndex++;
    });
    form.set("photoOrder",JSON.stringify(order));
    startTransition(()=>submit(form));
  }}>
    <input type="hidden" name="version" value={version}/>
    {preset&&<input type="hidden" name="presetStock" value={preset.id}/>}
    <section className="sf-panel">
      <h2>Listing details</h2>
      <div className="sf-fields">
        <label>Category{product?<><input value={categoryLabels[category]} readOnly/><input type="hidden" name="category" value={category}/></>:
          <select name="category" value={category} onChange={(event)=>setCategory(event.target.value as CategoryId)}>
            {Object.entries(categoryLabels).map(([key,label])=><option key={key} value={key}>{label}</option>)}
          </select>}</label>
        <label>Brand<input name="brand" maxLength={90} defaultValue={product?.brand??preset?.brand} placeholder="Dell" required={!source}/></label>
        <label>Model<input name="model" maxLength={140} defaultValue={product?.model??preset?.model} placeholder="Latitude 5420" required/></label>
        <label>Storefront title <small>Optional. Uses the model name when blank.</small><input name="title" maxLength={140} defaultValue={options?.website?.title}/></label>
        <label>Offer price (₹)<AmountInput name="price" min="0" max="99999999.99" defaultValue={product?.price.replace(/[^0-9.]/g,"")} required={!source}/></label>
        <label>Condition<select name="condition" defaultValue={product?.condition??preset?.condition??""}><option value="">Not specified</option>
          {conditions.map((value)=><option key={value}>{value}</option>)}</select></label>
        <label className="sf-wide">Linked stock
          <small>Choose the matching configuration to show live availability.</small>
          <select key={category} name="stockSource" defaultValue={source??""}>
            <option value="">{product?"Use existing listing stock":"No stock linked"}</option>
            {source&&!stockSources.some(({id})=>id===source)&&<option value={source}>Current configuration · stock unavailable</option>}
            {stockSources.filter((record)=>record.category===category).map(({id,label})=><option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <label className="sf-wide">Short description<textarea name="summary" rows={2} maxLength={600} defaultValue={options?.website?.description??product?.summary}/></label>
        <label className="sf-wide">Highlights <small>Enter one feature per line.</small><textarea name="highlights" rows={3} defaultValue={product?.specs.join("\n")}/></label>
      </div>
    </section>
    <SpecificationsEditor key={category} rows={specs} names={specificationNames}/>
    <details className="sf-panel" id="listing-photos" open={openPhotos}>
      <summary>Photos and video</summary>
      <PhotoEditor photos={photos} onChange={setPhotos}/>
      <div className="sf-fields">
        <label>{options?.video?"Replace video":"Add video"} <small>MP4, up to 12 MB.</small><input name="video" type="file" accept="video/mp4"/></label>
      </div>
      {options?.video&&<div className="sf-video">
        <a href={options.video.src} target="_blank" rel="noreferrer">View saved video</a>
        <label className="sf-check"><input type="checkbox" name="removeVideo" value="yes"/>Remove video on save</label>
      </div>}
    </details>
    {category==="laptops"&&<details className="sf-panel">
      <summary>RAM and SSD upgrades</summary>
      <p className="sf-hint">Link an upgrade to the component customers can reserve. It appears when that component is stocked.</p>
      {(["ram","ssd"] as const).map((part)=>{
        const rows=options?.upgrades?.[part]??[];
        return <fieldset key={part} className="sf-upgrades"><legend>{part.toUpperCase()} options</legend>
          {Array.from({length:rows.length+upgradeCount[part]},(_,index)=>{
            const item=rows[index];
            return <div className="sf-fields" key={index}>
              <label>Capacity<input name={part+"Capacity"} maxLength={40} placeholder="16 GB" defaultValue={item?.capacity}/></label>
              <label>Extra price (₹)<AmountInput name={part+"Price"} min="0" max="99999999.99" defaultValue={item?.extraPrice}/></label>
              <label>Component<select name={part+"Component"} defaultValue={item?.componentId??""}>
                <option value="">Select component</option>
                {item?.componentId&&!components.some(({id})=>id===item.componentId)&&<option value={item.componentId}>Previously linked component</option>}
                {components.filter((component)=>component.part===part).map(({id,label})=><option key={id} value={id}>{label}</option>)}
              </select></label>
              <label className="sf-check"><input type="checkbox" name={part+"Disabled-"+index} value="yes" defaultChecked={item?.disabled}/>Disable option</label>
            </div>;
          })}
          {rows.length+upgradeCount[part]<12&&<button type="button" onClick={()=>setUpgradeCount({...upgradeCount,[part]:upgradeCount[part]+1})}>+ Add {part.toUpperCase()} option</button>}
        </fieldset>;
      })}
      <p className="sf-hint">Clear the capacity to remove an option.</p>
    </details>}
    <details className="sf-panel">
      <summary>Promotion and reservations</summary>
      <div className="sf-fields">
        <label>Promotion label<input name="promotion" maxLength={70} defaultValue={options?.website?.promotion??product?.details.find(({label})=>label.toLowerCase()==="promotion")?.value} placeholder="Limited Stock"/></label>
        {category==="laptops"&&<>
          <label>Featured order <small>Lower numbers appear first.</small><input name="priority" type="number" min={0} max={9999} defaultValue={options?.website?.priority}/></label>
          <label className="sf-check"><input type="checkbox" name="featured" value="yes" defaultChecked={options?.website?.featured}/>Feature on the home page when in stock</label>
          <label className="sf-check"><input type="checkbox" name="allowReservations" value="yes" defaultChecked={booking?.enabled!==false}/>Allow reservation requests</label>
          <label>Booking amount (₹)<AmountInput name="bookingAmount" min={0} max={99999999.99} defaultValue={booking?.amount}/></label>
          <label>Booking validity<input name="validity" maxLength={150} defaultValue={booking?.validity} placeholder="For example, 48 hours"/></label>
          <label className="sf-wide">Reservation terms<textarea name="terms" rows={3} maxLength={2500} defaultValue={booking?.terms}/></label>
        </>}
      </div>
    </details>
    <section className="sf-panel sf-save">
      {canPublish?<label>Visibility<select name="published" defaultValue={published?"yes":"no"}><option value="no">Hidden</option><option value="yes">Published</option></select></label>:
        <><input type="hidden" name="published" value={published?"yes":"no"}/><p>{published?"Published":"Hidden"}</p></>}
      {result.error?<p className="sf-error" role="alert">{result.error}</p>:saved&&<p className="sf-success" role="status">Listing saved.</p>}
      <div className="sf-buttons">
        <a href={listingPath}>Back to listings</a>
        {product&&canDelete&&!published&&<button className="sf-delete" type="button"
          onClick={()=>{if(window.confirm("This draft and its uploads will be permanently deleted. Are you sure?"))deletion.current?.requestSubmit();}}>Delete draft</button>}
        <button className="admin-primary" type="submit" disabled={pending}>{pending?"Saving…":product?"Save listing":"Create listing"}</button>
      </div>
    </section>
  </form>
  {product&&canDelete&&!published&&<form ref={deletion} action={deleteListingDraft.bind(null,product.id,version)}>
    <input type="hidden" value="yes" name="confirmDeletion"/>
  </form>}
  </>;
}

export function ListingPreview({product}:{product:Product}) {
  return <div className="sf-preview"><ProductCover product={product}/>
    <div><strong>{product.brand} {listingName(product)}</strong><p>{product.price}</p><small>{product.options?.website?.description||product.summary}</small></div>
  </div>;
}
