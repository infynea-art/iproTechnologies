import { displayTimestamp } from "@/lib/date-format";
import { canUseLocation,hasWorkspacePermission } from "@/lib/workspace-policy.mjs";
import { Suspense } from "react";
import Image from "next/image";
import Link from "next/link";
import { notFound,redirect } from "next/navigation";
import { capturePriceListChanges,priceList,priceListLocations,priceListPrice,recentPriceListChanges } from "@/lib/price-list";
import { locationLabel } from "@/lib/service-workflow";
import { readAdminSession } from "../session";
import { PriceListExport,PriceListLocation,PriceListEditor,PriceListPreview } from "./controls";
import { ToyPriceList,ToyPriceLists } from "./toys";
import "./price-list.css";

const path = "/admin/price-list";
const artwork = new Set(["lenovo","dell","hp","apple","cpu","monitor","accessories","keyboard","mouse"]);
const artSrc = (name:string) => `/price-list/${name}.webp`;
const columnWeights:Record<string,number> = {
  "S.No":3,Brand:6,Series:6.5,Model:10,"Processor Brand":5.7,Processor:10,RAM:13,
  "RAM Upgrade Option":5.8,SSD:5.3,"Screen Size":5,Resolution:7,"Touch / Non Touch":5.3,
  Graphics:8,Condition:6.5,"Offer Price":7,"Stand Type":12,Ports:8,
};

export default function PriceListPage(props:PageProps<"/admin/price-list">) {
  return <Suspense fallback={<p className="admin-inventory" role="status">Loading price list…</p>}>
    <PriceListContent {...props}/>
  </Suspense>;
}

async function PriceListContent({searchParams}:PageProps<"/admin/price-list">) {
  const actor = await readAdminSession();
  if (!actor) redirect("/admin/login");
  const owner=actor.role==="Owner / Super Admin";
  if(!hasWorkspacePermission(actor,"Inventory","View"))notFound();
  const query = await searchParams;
  if(query.toys==="retail"||query.toys==="wholesale")return <ToyPriceList mode={query.toys}
    allowed={site=>canUseLocation(actor,site)} canExport={hasWorkspacePermission(actor,"Inventory","Export")}/>;
  const locations = priceListLocations().filter(site=>canUseLocation(actor,site));
  if(!owner&&!locations.length)notFound();
  const location = typeof query.location==="string" && locations.includes(query.location) ? query.location : owner?"":locations[0];
  const href = (edit="") => {
    const params = new URLSearchParams();
    if (location) params.set("location",location);
    if (edit) params.set("edit",edit);
    return params.size ? path+"?"+params : path;
  };
  capturePriceListChanges([location]);
  const recent=query.recent==="1";
  const changes=recent?recentPriceListChanges(location):[];
  const sections = priceList(location);
  const bangalore = location==="Bangalore store";
  const editing = owner&&typeof query.edit==="string" && !!query.edit;
  const selected = editing?sections.flatMap(section=>section.rows).find(row=>row.key===query.edit):undefined;
  const sectionTable = (section:typeof sections[number])=>{
    const {id,title,columns,rows}=section;
    const weights = columns.map(column=>columnWeights[column] || 6);
    const total = weights.reduce((sum,weight)=>sum+weight,3);
    return <section key={id} className="price-list-section" data-section={id} aria-label={title}>
      <table>
        <colgroup><col style={{width:`${300/total}%`}}/>{columns.map((column,index)=><col key={column} style={{width:`${100*weights[index]/total}%`}}/>)}</colgroup>
        <thead>
          <tr><th className="price-list-banner" colSpan={columns.length+1}>
            {artwork.has(id) ? <Image unoptimized loading="eager" src={artSrc(id)} alt={title} width={730} height={35}/> : title}
          </th></tr>
          <tr><th scope="col">S.No</th>{columns.map(column=><th key={column} scope="col">{column}</th>)}</tr>
        </thead>
        <tbody>{rows.map(({key,values},index)=><tr key={key}>
          <td className="price-list-emphasis">{index+1}</td>
          {columns.map(column=>{
            const value = values[column] || "";
            return <td key={column} data-column={column} className={column==="Offer Price" ? "price-list-offer" : column==="Model" ? "price-list-emphasis" : undefined}
              data-condition={column==="Condition" ? value.toLowerCase() : undefined}
              data-answer={["yes","no","yes/no"].includes(value.toLowerCase()) ? value.toLowerCase() : undefined}>
              {column==="Offer Price" ? priceListPrice(value) : column==="Model" && editing ?
                <Link href={href(key)+"#price-list-editor"} aria-label={`Edit ${value}, row ${index+1} in ${title}`}>{value}</Link> : value}
            </td>;
          })}
        </tr>)}</tbody>
      </table>
    </section>;
  };
  const accessories = sections.filter(({id})=>id==="keyboard" || id==="mouse");
  return <main className="admin-inventory price-list">
    <header className="inventory-panel-title price-list-controls">
      <h1>Price List</h1>
      <div className="inventory-actions">
        <Link href={href()+(href().includes("?")?"&":"?")+(recent?"recent=0":"recent=1")}>{recent?"Back to Price List":"Recent Details"}</Link>
        <PriceListLocation recent={recent} allowAll={owner} value={location} options={locations.map(site=>({value:site,label:locationLabel(site)}))}/>
        {owner&&<Link href={href(editing ? "" : "1")}>{editing ? "Done editing" : "Edit Price List"}</Link>}
        {!recent&&hasWorkspacePermission(actor,"Inventory","Export")&&<PriceListExport location={location}/>}
      </div>
    </header>
    <ToyPriceLists/>
    {query.saved==="1"&&<p role="status" className="price-list-controls">Price list updated.</p>}
    {selected ? <PriceListEditor key={selected.version} location={location} row={selected} cancelHref={href("1")}/> :
      editing&&<p className="price-list-controls">Select a model to edit its displayed details and offer price.</p>}
    {recent?<section className="admin-card price-list-controls">
      <h2>Recent Price List Changes</h2>
      {changes.length?<div className="admin-stock-table"><table>
        <thead><tr>{["Detected","Change","Model / Product","Configuration","Previous Price","Current Price"].map(column=><th key={column} scope="col">{column}</th>)}</tr></thead>
        <tbody>{changes.map(row=><tr key={row.id}><td>{displayTimestamp(row.recorded*1000)}</td><td>{row.kind}</td><td>{row.model}</td>
          <td>{row.configuration}</td><td>{row.previous||"—"}</td><td>{row.current||"—"}</td></tr>)}</tbody>
      </table></div>:<p>No changes recorded for this price list yet.</p>}
    </section>:<PriceListPreview>
      <article id="price-list-sheet" className="price-list-sheet">
        <div className="price-list-brand-header">
          <Image unoptimized className="price-list-art" src={artSrc("header")} width={4944} height={1449}
            alt="iPro Technologies. Work Smarter, Pay Less." priority/>
          <span className="price-list-hero-title" aria-label="Lightly Used Business Laptops">LIGHTLY USED BUSINESS</span>
        </div>
        <div className="price-list-sections">
          {sections.filter(({id})=>id!=="keyboard" && id!=="mouse").map(sectionTable)}
          {!!accessories.length&&<div className="price-list-accessories">{accessories.map(sectionTable)}</div>}
          {!sections.length&&<p className="price-list-empty">No stock is available for sale at this location.</p>}
        </div>
        <Image unoptimized loading="eager" className="price-list-art" src={artSrc(bangalore ? "footer-bangalore" : "footer")}
          width={bangalore ? 4562 : 4944} height={bangalore ? 811 : 867}
          alt={bangalore
            ? "iPro Technologies Bangalore. WhatsApp 6363725585. 234, 9th Main, HSR Layout Sector 6, Bangalore. Chai Paradise Building, ground floor."
            : "iPro Technologies Chennai. WhatsApp +91 8838167594. 8 Thiruvenkadam St, East Tambaram, Selaiyur, Chennai 600073. Prices and stock subject to availability."}/>
      </article>
    </PriceListPreview>}
  </main>;
}
