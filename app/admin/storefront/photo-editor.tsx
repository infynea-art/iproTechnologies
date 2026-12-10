"use client";

import { useEffect,useRef,useState } from "react";
import Image from "next/image";
import type { Product } from "@/lib/products";

export type ListingPhoto={key:string;src:string;file?:File};

export function PhotoEditor({photos,onChange}:{photos:ListingPhoto[];onChange:(value:ListingPhoto[])=>void}) {
  const objectUrls=useRef<string[]>([]);
  const sequence=useRef(0);
  const dragged=useRef("");
  const [message,setMessage]=useState("");
  useEffect(()=>{
    const urls=objectUrls.current;
    return ()=>urls.forEach((url)=>URL.revokeObjectURL(url));
  },[]);
  function move(key:string,to:number) {
    const from=photos.findIndex((photo)=>photo.key===key);
    if(from<0||from===to||to<0||to>=photos.length)return;
    const next=[...photos];
    next.splice(from,1);
    next.splice(to,0,photos[from]);
    onChange(next);
    setMessage("Photo moved to position "+(to+1)+".");
  }
  return <>
    <label>Choose photos
      <small>Select multiple JPEG, PNG or WebP files at once. Drag to reorder. The first photo is the main image.</small>
      <input name="photos" type="file" multiple accept="image/jpeg,image/png,image/webp" onChange={(event)=>{
        const files=Array.from(event.target.files??[]);
        event.target.value="";
        if(!files.length)return;
        const uploadCount=photos.filter((photo)=>photo.file).length;
        const uploadSize=photos.reduce((sum,photo)=>sum+(photo.file?.size??0),0)+files.reduce((sum,file)=>sum+file.size,0);
        if(photos.length+files.length>16||uploadCount+files.length>8||uploadSize>16*1024*1024) {
          setMessage("Keep up to 16 photos per listing and add up to eight new photos totalling 16 MB per save.");
          return;
        }
        const added=files.map((file)=>{
          const src=URL.createObjectURL(file);
          objectUrls.current.push(src);
          return {key:"pending:"+sequence.current++,src,file};
        });
        onChange([...photos,...added]);
        setMessage(files.length===1?"One photo added.":files.length+" photos added.");
      }}/>
    </label>
    <p className="sf-hint" role="status">{message}</p>
    {photos.length>0&&<ol className="sf-media sf-photo-order" aria-label="Photo order">
      {photos.map(({key,src},index)=><li key={key} className="sf-media-card" data-photo-position={index} draggable
        onDragStart={(event)=>{dragged.current=key;event.dataTransfer.setData("text/plain",key);event.dataTransfer.effectAllowed="move";}}
        onDragEnd={()=>{dragged.current="";}}
        onDragOver={(event)=>{if(dragged.current){event.preventDefault();event.dataTransfer.dropEffect="move";}}}
        onDrop={(event)=>{event.preventDefault();move(dragged.current,index);dragged.current="";}}>
        <span className="sf-photo-preview"><Image src={src} alt="" fill unoptimized draggable={false}/></span>
        <span className="sf-photo-label" onPointerDown={(event)=>{
          if(event.pointerType==="mouse")return;
          event.currentTarget.setPointerCapture(event.pointerId);
        }} onPointerUp={(event)=>{
          if(event.pointerType==="mouse")return;
          const target=document.elementFromPoint(event.clientX,event.clientY)?.closest<HTMLElement>("[data-photo-position]");
          if(target)move(key,Number(target.dataset.photoPosition));
        }}><span aria-hidden="true">⠿</span> {index===0?"Main image":"Photo "+(index+1)}</span>
        <div className="sf-photo-buttons">
          <button type="button" aria-label={"Move photo "+(index+1)+" earlier"} disabled={index===0} onClick={()=>move(key,index-1)}>←</button>
          <button type="button" aria-label={"Move photo "+(index+1)+" later"} disabled={index===photos.length-1} onClick={()=>move(key,index+1)}>→</button>
          <button type="button" aria-label={"Remove photo "+(index+1)} onClick={()=>{
            onChange(photos.filter((photo)=>photo.key!==key));setMessage("Photo removed from the order.");
          }}>Remove</button>
        </div>
      </li>)}
    </ol>}
  </>;
}

export function initialPhotos(product?:Product):ListingPhoto[] {
  return (product?.options?.photos??[]).map(({src},index)=>({key:"saved:"+index,src}));
}
