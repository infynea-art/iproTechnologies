import Image from "next/image";
import Link from "next/link";
import { toyCategories } from "@/lib/toy-catalog.mjs";
import { availableToyPrices } from "@/lib/toy-inventory";
import { PriceListExport,PriceListPreview } from "./controls";

export function ToyPriceLists({selected}:{selected?:"retail"|"wholesale"}) {
  return <nav className="inventory-actions price-list-controls" aria-label="Price lists">
    <Link href="/admin/price-list" aria-current={!selected?"page":undefined}>IT Price List</Link>
    <Link href="/admin/price-list?toys=retail" aria-current={selected==="retail"?"page":undefined}>Toys Retail</Link>
    <Link href="/admin/price-list?toys=wholesale" aria-current={selected==="wholesale"?"page":undefined}>Toys Wholesale</Link>
  </nav>;
}

export function ToyPriceList({mode,allowed,canExport}:{mode:"retail"|"wholesale";allowed:(site:string)=>boolean;canExport:boolean}) {
  const label=mode==="retail"?"Selling Price":"Wholesale Price";
  const title=mode==="retail"?"Toys Retail":"Toys Wholesale";
  const toys=availableToyPrices(allowed,mode);
  const categories=[...new Set([...toyCategories,...toys.map(toy=>toy.toyCategory)])];
  const grouped=categories.map(category=>({category,rows:toys.filter(row=>row.toyCategory===category)}));
  let number=0;
  return <main className="admin-inventory price-list">
    <header className="inventory-panel-title price-list-controls">
      <h1>{title}</h1>
      {canExport&&<div className="inventory-actions"><PriceListExport location="" filename={`sorci5-mart-toys-${mode}`}/></div>}
    </header>
    <ToyPriceLists selected={mode}/>
    <PriceListPreview>
      <article id="price-list-sheet" className="price-list-sheet toy-price-sheet" aria-label={title}>
        <Image className="price-list-art" src={`/toys/${mode}-header.webp`} alt={`Sorci5 Mart Toy Store. ${title} price list`}
          width={1600} height={mode==="retail"?415:430} unoptimized/>
        <div className="price-list-sections">
          {grouped.map(({category,rows},index)=>rows.length>0&&<section className="price-list-section toy-price-section" data-tone={index%3} key={category}>
            <table aria-label={category}>
              <colgroup><col style={{width:"7%"}}/><col/><col style={{width:"19%"}}/></colgroup>
              <thead>
                <tr><th colSpan={3} className="price-list-banner">{category}</th></tr>
                <tr><th scope="col">Sl. No.</th><th scope="col">Product / Model</th><th scope="col">{label}</th></tr>
              </thead>
              <tbody>{rows.map(toy=><tr key={toy.id}>
                <td>{++number}</td><td>{toy.name}</td><td className="price-list-offer">{toy.price}</td>
              </tr>)}</tbody>
            </table>
          </section>)}
          {!toys.length&&<p className="price-list-empty">No priced toys are currently available.</p>}
        </div>
        <Image className="price-list-art" src={`/toys/${mode}-footer.webp`} alt="Sorci5 Mart enquiries. +91 88847 66663"
          width={1600} height={247} unoptimized/>
      </article>
    </PriceListPreview>
  </main>;
}
