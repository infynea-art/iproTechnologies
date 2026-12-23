"use client";

import { AmountInput } from "@/app/components/amount-input";

import { useActionState,useEffect,useRef,useState,type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { saveRow } from "./actions";

export function PriceListLocation({value,options,allowAll=true,recent=false}:{value:string;options:{value:string;label:string}[];allowAll?:boolean;recent?:boolean}) {
  const router = useRouter();
  return <label className="price-list-location">Location
    <select value={value} onChange={event=>{
      const location = event.target.value;
      const query=new URLSearchParams({...location&&{location},...recent&&{recent:"1"}});
      router.push("/admin/price-list"+(query.size?"?"+query:""));
    }}>
      {allowAll&&<option value="">All sales locations</option>}
      {options.map(option=><option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
  </label>;
}

export function PriceListEditor({location,row,cancelHref}:{
  location:string;row:{key:string;version:string;modified:boolean;offerManaged?:boolean;values:Record<string,string>};cancelHref:string;
}) {
  const [error,action,pending] = useActionState(saveRow,"");
  return <section id="price-list-editor" className="admin-card price-list-controls">
    <h2>Edit {row.values.Model}</h2>
    <p>These changes apply to this price list view. Inventory and sale prices are managed separately.</p>
    <form action={action}>
      <input type="hidden" name="location" value={location}/>
      <input type="hidden" name="key" value={row.key}/>
      <input type="hidden" name="version" value={row.version}/>
      <div className="admin-stock-fields">
        {Object.entries(row.values).map(([column,value])=><label key={column} className="admin-field">{column}
          {column==="Offer Price"?row.offerManaged?<input value={value} readOnly title="Managed in Prices"/>:<AmountInput name={column} defaultValue={value} min={0} max={999999999.99} multiple/>
            :<input name={column} defaultValue={value} maxLength={160} required={column==="Model"}/>}
        </label>)}
      </div>
      {error&&<p role="alert">{error}</p>}
      <div className="inventory-actions">
        <button type="submit" disabled={pending}>Save changes</button>
        {row.modified&&<button type="submit" name="operation" value="reset" formNoValidate disabled={pending}>Reset to inventory</button>}
        <Link href={cancelHref}>Cancel</Link>
      </div>
    </form>
  </section>;
}

export function PriceListPreview({children}:{children:ReactNode}) {
  const viewport = useRef<HTMLDivElement>(null);
  const [width,setWidth] = useState(0);
  const [level,setLevel] = useState(100);
  useEffect(()=>{
    const current = viewport.current;
    if (!current) return;
    const observer = new ResizeObserver(([entry])=>setWidth(entry.contentRect.width));
    observer.observe(current);
    return ()=>observer.disconnect();
  },[]);
  const layoutWidth = Math.max(1024,width);
  const zoom = width ? width/layoutWidth*level/100 : 1;
  return <>
    <div className="inventory-actions price-list-controls" role="group" aria-label="Price list zoom">
      <button type="button" aria-label="Zoom out" onClick={()=>setLevel(value=>Math.max(50,value-25))} disabled={level<=50}>−</button>
      <button type="button" onClick={()=>setLevel(100)} aria-label="Fit to view">Fit</button>
      <button type="button" aria-label="Zoom in" onClick={()=>setLevel(value=>Math.min(400,value+25))} disabled={level>=400}>+</button>
      <output aria-live="polite">{level}%</output>
    </div>
    <div className="price-list-scroll" role="region" aria-label="Printable price list" tabIndex={0} ref={viewport}>
      <div className="price-list-zoomed" style={width ? {width:layoutWidth,zoom} : undefined}>{children}</div>
    </div>
  </>;
}

function drawText(context:CanvasRenderingContext2D,element:HTMLElement,origin:DOMRect,zoom:number) {
  const source = element.querySelector("a") || element;
  const style = getComputedStyle(element);
  context.fillStyle = style.color;
  context.font = `${style.fontWeight} ${Number.parseFloat(style.fontSize)*zoom}px ${style.fontFamily}`;
  context.textBaseline = "middle";
  const walker = document.createTreeWalker(source,NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const text = node.textContent || "";
    let line = "", left = 0, top = 0, height = 0;
    const drawLine = () => { if (line) context.fillText(line,left-origin.left,top-origin.top+height/2); };
    for (let index=0;index<text.length;index++) {
      range.setStart(node,index);
      range.setEnd(node,index+1);
      const rect = range.getBoundingClientRect();
      if (line && Math.abs(rect.top-top)>1) {
        drawLine();
        line = "";
      }
      if (!line) ({left,top,height}=rect);
      line += text[index];
    }
    drawLine();
  }
}

async function renderPriceList(productsOnly=false) {
  const sheet = document.getElementById("price-list-sheet");
  if (!sheet) throw new Error("Price list unavailable");
  const content = productsOnly ? sheet.querySelector<HTMLElement>(".price-list-sections") : sheet;
  if (!content) throw new Error("Price list content unavailable");
  const images = Array.from(content.querySelectorAll("img"));
  await Promise.all([document.fonts.ready,...images.map(image=>image.decode())]);
  const origin = content.getBoundingClientRect();
  const zoom = origin.width/content.offsetWidth;
  const scale = Math.min(3/zoom,4096/origin.width,8192/origin.height,Math.sqrt(15_000_000/(origin.width*origin.height)));
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(origin.width*scale);
  canvas.height = Math.ceil(origin.height*scale);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Image export unavailable");
  context.scale(scale,scale);
  context.fillStyle = getComputedStyle(sheet).backgroundColor;
  context.fillRect(0,0,origin.width,origin.height);
  const bounds = (element:Element) => {
    const rect = element.getBoundingClientRect();
    return [rect.left-origin.left,rect.top-origin.top,rect.width,rect.height] as const;
  };
  const drawImage = (image:HTMLImageElement) => context.drawImage(image,...bounds(image));
  if (!productsOnly) {
    sheet.querySelectorAll<HTMLImageElement>(":scope > img, .price-list-brand-header > img").forEach(drawImage);
    const headline = sheet.querySelector<HTMLElement>(".price-list-hero-title");
    if (headline) {
      const [left,top,width,height] = bounds(headline);
      const style = getComputedStyle(headline);
      const gradient = context.createLinearGradient(left,top,left+width,top);
      gradient.addColorStop(0,style.getPropertyValue("--headline-start").trim());
      gradient.addColorStop(1,style.getPropertyValue("--headline-end").trim());
      context.fillStyle = gradient;
      context.fillRect(left,top,width,height);
      drawText(context,headline,origin,zoom);
    }
  }

  for (const section of sheet.querySelectorAll<HTMLElement>(".price-list-section")) {
    context.save();
    const style = getComputedStyle(section);
    const [x,y,width,height] = bounds(section);
    const radius = Number.parseFloat(style.borderTopLeftRadius)*zoom;
    context.beginPath();
    context.roundRect(x,y,width,height,radius);
    context.clip();
    for (const cell of section.querySelectorAll<HTMLElement>("th,td")) {
      const cellStyle = getComputedStyle(cell);
      const [left,top,cellWidth,cellHeight] = bounds(cell);
      context.fillStyle = cellStyle.backgroundColor;
      context.fillRect(left,top,cellWidth,cellHeight);
      const divider = Number.parseFloat(cellStyle.borderBottomWidth)*zoom;
      if (divider>0) {
        context.fillStyle = cellStyle.borderBottomColor;
        context.fillRect(left,top+cellHeight-divider,cellWidth,divider);
      }
      const image = cell.querySelector("img");
      if (image) drawImage(image);
      else drawText(context,cell,origin,zoom);
    }
    context.strokeStyle = style.borderBottomColor;
    context.lineWidth = 2*zoom;
    context.beginPath();
    context.roundRect(x,y,width,height,radius);
    context.stroke();
    context.restore();
  }
  const empty = sheet.querySelector<HTMLElement>(".price-list-empty");
  if (empty) drawText(context,empty,origin,zoom);

  const image = await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,"image/png"));
  if (!image) throw new Error("Could not create the image");
  return image;
}

async function exportImage(location:string,filename?:string) {
  const url = URL.createObjectURL(await renderPriceList());
  const link = document.createElement("a");
  link.href = url;
  link.download = filename ? filename+".png" : `iPro-price-list-${(location || "all-locations").replace(/[^a-z0-9]+/gi,"-").toLowerCase()}.png`;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(()=>URL.revokeObjectURL(url),10_000);
}

async function printPriceList(productsOnly:boolean) {
  const url = URL.createObjectURL(await renderPriceList(productsOnly));
  const page = document.createElement("div");
  page.className = "price-list-print-page";
  const image = new window.Image();
  image.alt = productsOnly ? "Price list product sections" : "Full price list";
  image.src = url;
  const cleanup = () => {
    window.removeEventListener("afterprint",cleanup);
    page.remove();
    URL.revokeObjectURL(url);
  };
  try {
    await image.decode();
    page.append(image);
    document.body.append(page);
    window.addEventListener("afterprint",cleanup,{once:true});
    window.print();
  } catch (error) {
    cleanup();
    throw error;
  }
}

export function PriceListExport({location,filename}:{location:string;filename?:string}) {
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  async function run(action:()=>Promise<void>,failure:string) {
    setBusy(true);
    setError("");
    try { await action(); }
    catch { setError(failure); }
    finally { setBusy(false); }
  }
  return <>
    <button type="button" onClick={()=>run(()=>exportImage(location,filename),"Image export failed. Try again.")} disabled={busy}>Download PNG</button>
    <details className="price-list-print-options">
      <summary>Print / Save PDF</summary>
      <div className="inventory-actions">
        <button type="button" onClick={()=>run(()=>printPriceList(false),"Full price list printing failed. Try again.")} disabled={busy}>Full price list</button>
        <button type="button" onClick={()=>run(()=>printPriceList(true),"Product sections printing failed. Try again.")} disabled={busy}>Product sections only</button>
      </div>
    </details>
    {busy&&<span role="status">Preparing price list…</span>}
    {error&&<span role="alert">{error}</span>}
  </>;
}
