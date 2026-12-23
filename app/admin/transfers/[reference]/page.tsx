import { cleanLaptopRemarks } from "@/lib/laptop-remarks.mjs";
import { transportMethodLabel } from "@/lib/record-display";
import { canViewFullWorkspace,canUseLocation,hasWorkspacePermission } from "@/lib/workspace-policy.mjs";
import { WhatsAppShare } from "@/app/admin/components/whatsapp-share";
import { stockOperationReferences } from "@/lib/operation-references";
import { StockOperationReceipt } from "@/app/admin/components/stock-operation-receipt";
import { masterOptions,masterRows } from "@/lib/workspace-policy.mjs";
import { WorkspaceTable } from "@/app/admin/workspace-table";
import { displayDate, operationDate } from "@/lib/date-format";
import { Suspense } from "react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { readAdminSession } from "@/app/admin/session";
import { staffDb } from "@/lib/staff-db.mjs";
import { isServiceTransfer, transferDisplayIssues, transferPurposeLabel, transferCarrierMethods, transferPurposes, stockTransferReferences, transferTable } from "@/lib/stock-transfers.mjs";
import { groupTransferItems, transferCpuDetails, transferItemSpecifications, type TransferItem } from "@/lib/transfer-items";
import { transferWhatsAppMessage } from "@/lib/transfer-whatsapp";
import { recordedMoves } from "@/lib/recorded-moves";
import { workspaceRecordLink } from "@/lib/data-checks";
import { MoveDelete, MoveEditor } from "./move-actions";

type Move={purpose:string;status:string;departed_on:string;source:string;destination:string;dispatch:string;author:string};
type Item={kind:string;stock_id:string;category:string;faulty:number;sent:number;snapshot:string};
type Event={id:number;type:string;occurred_on:string;author:string;details:string};

function moveBillItems(items:TransferItem[]) {
  return groupTransferItems(items).map((item,line)=>{
    const laptop=item.kind==="laptop";
    const {Processor,RAM,SSD,Touch,Condition}=transferItemSpecifications(item.fields);
    const ids=[...item.references].join(", ");
    const cpu=item.category==="CPU"?transferCpuDetails(item.name,item.fields):undefined;
    return {line,name:cpu?.title || item.name || item.category || (laptop?"Laptop":"Product"),quantity:item.quantity,unit_price:null,
      description:[
        ...(laptop?[Processor,RAM,SSD,Touch&&`Touch: ${Touch}`,Condition]:[]),
        ...(cpu?.details.map(([label,value])=>`${label}: ${value}`) ?? []),
        item.remarks?`Remarks: ${item.remarks}`:"",
        item.faulty?"Faulty":"",
        ids?`${laptop?(item.references.size===1?"Token":"Tokens"):"Product ID"} ${ids}`:"",
      ].filter(Boolean)};
  });
}

function MoveItemsTable({items}:{items:TransferItem[]}) {
  const rows=groupTransferItems(items).map(item=>({
    ...item,
    specs:item.kind==="laptop"?transferItemSpecifications(item.fields):undefined,
    cpu:item.category==="CPU"?transferCpuDetails(item.name,item.fields):undefined,
    productSpecs:item.kind==="laptop"?[]:Object.entries(item.fields ?? {}).filter(([key,value])=>
      value.trim()&&!/^(?:model(?: \/ product)?|product|condition|.*price.*)$/i.test(key)),
  }));
  const columns=(Object.keys(transferItemSpecifications()) as (keyof ReturnType<typeof transferItemSpecifications>)[])
    .filter(column=>rows.some(row=>row.specs?.[column]));
  const hasProductSpecs=rows.some(row=>row.cpu?.details.length||row.productSpecs.length>0);
  const hasRemarks=rows.some(row=>row.remarks);
  return <div className="admin-stock-table admin-move-laptop-preview" role="region" aria-label="Moved items" tabIndex={0}>
    <WorkspaceTable compact>
      <thead><tr>{["Token / Product ID","Model / Product","Category",...columns,
        ...(hasProductSpecs?["Product specifications"]:[]),"Quantity",...(hasRemarks?["Remarks"]:[])].map(column=><th key={column} scope="col">{column}</th>)}</tr></thead>
      <tbody>{rows.map((row,index)=><tr key={index}>
        <td className="admin-move-detail-wrap">{[...row.references].map((reference,position)=><span key={reference}>{position>0?", ":""}
          <Link href={`/admin/inventory?${new URLSearchParams({[row.kind==="laptop"?"token":"product"]:reference})}#inventory-history`}>{reference}</Link>
        </span>)}</td>
        <td>{row.cpu?.title || row.name}{row.cpu?.series&&<small className="admin-move-preview-category">{row.cpu.series}</small>}</td>
        <td>{row.category}{row.faulty?" · Faulty":""}</td>
        {columns.map(column=><td key={column}>{row.specs?.[column]}</td>)}
        {hasProductSpecs&&<td className="admin-move-detail-wrap">{row.cpu?<dl className="admin-move-preview-specs admin-move-cpu-specs">{row.cpu.details.map(([label,value])=>
          <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>:row.productSpecs.map(([label,value])=>`${label}: ${value}`).join(" · ")}</td>}
        <td>{row.quantity}</td>
        {hasRemarks&&<td className="admin-move-detail-wrap">{row.remarks}</td>}
      </tr>)}</tbody>
    </WorkspaceTable>
  </div>;
}

export default function TransferPage(props:PageProps<"/admin/transfers/[reference]">){
  return <Suspense fallback={<p className="admin-inventory" role="status">Loading move…</p>}><TransferContent {...props}/></Suspense>;
}

async function TransferContent({params,searchParams}:PageProps<"/admin/transfers/[reference]">){
  const owner=await readAdminSession();
  if(!owner)redirect("/admin/login");
  if(!hasWorkspacePermission(owner,"Stock Operations","View"))notFound();
  const editMove=hasWorkspacePermission(owner,"Stock Operations","Edit");
  const reverseMove=hasWorkspacePermission(owner,"Stock Operations","Reverse");
  const {reference}=await params;
  const {edit,delete:remove,result,tab}=await searchParams;
  if (reference.startsWith("record-")) {
    if(!canViewFullWorkspace(owner))notFound();
    const move = recordedMoves().find(move => move.key === reference || decodeURIComponent(move.key) === reference);
    if (!move) notFound();
    const href = `/admin/transfers/${move.key}`;
    const number = stockOperationReferences().get(href) ?? move.reference;
    const fields:[string,string][] = [["From",move.source],["To",move.destination],["Sent through",transportMethodLabel(move.sentThrough)],
      ["Carrier",move.carrier],["Received date",displayDate(move.receivedDate)],["Received by",move.receivedBy],["Reported issues",move.issues],["Remarks",move.notes]];
    return <main className="admin-inventory admin-transfers">
      <StockOperationReceipt title={transferPurposeLabel(move.purpose,move.source,move.destination)} number={number}
        date={move.date} business={owner.business} href={href} tab={tab} fields={fields} items={moveBillItems(move.items)}
        history={{label:"Transfer History",href:`/admin/transfers?${new URLSearchParams({purpose:move.purpose})}`}}
        actions={<>
          {owner.role==="Owner / Super Admin"&&move.edit && <Link href={workspaceRecordLink(move.edit)}>Edit Move</Link>}
          <WhatsAppShare message={transferWhatsAppMessage(
            `${transferPurposeLabel(move.purpose,move.source,move.destination)} · ${number}`,move.date,fields,move.items,
          )}/>
        </>}>
      <section className="admin-card">
        <h2>{transferPurposeLabel(move.purpose,move.source,move.destination)}</h2>
        <dl className="admin-token-details">
          {Object.entries({Date:displayDate(move.date),From:move.source,To:move.destination,
            "Sent Through":transportMethodLabel(move.sentThrough),"Carrier Name":move.carrier,"Received Date":displayDate(move.receivedDate),
            "Received By":move.receivedBy,"Reported issues":move.issues,Remarks:move.notes}).filter(([,value])=>value).map(([label,value])=>
            <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
        </dl>
        <MoveItemsTable items={move.items}/>
      </section>
      </StockOperationReceipt>
    </main>;
  }
  const id=Number(reference);
  if(!/^\d+$/.test(reference)||!Number.isSafeInteger(id)||!transferTable("workspace_transfers"))notFound();
  const db=staffDb();
  const move=db.prepare("SELECT t.*,u.name AS author FROM workspace_transfers t JOIN workspace_users u ON u.id=t.created_by WHERE t.id=?").get(id) as Move|undefined;
  if(!move||!canUseLocation(owner,move.source)||!canUseLocation(owner,move.destination))notFound();
  const details=JSON.parse(move.dispatch);
  const items=db.prepare("SELECT * FROM workspace_transfer_items WHERE transfer_id=? ORDER BY line").all(id) as Item[];
  const events=db.prepare("SELECT e.*,u.name AS author FROM workspace_transfer_events e JOIN workspace_users u ON u.id=e.user_id WHERE e.transfer_id=? ORDER BY e.id").all(id) as Event[];
  const number=stockOperationReferences().get(`/admin/transfers/${id}`) ?? stockTransferReferences().get(id);
  const version=events.filter((event)=>event.type==="Correction").at(-1)?.id??0;
  const service=isServiceTransfer(move.purpose)||details.includesService===true;
  const local=isServiceTransfer(move.purpose)&&move.source===move.destination;
  const issues=transferDisplayIssues(details,service);
  const editable=move.status==="Received"&&masterRows("Transfer Purposes",transferPurposes).some((row)=>row.original===move.purpose);

  const title = transferPurposeLabel(move.purpose,move.source,move.destination);
  const moveItems = items.map(item=>{
    const snapshot=JSON.parse(item.snapshot);
    return {kind:item.kind,reference:item.stock_id,category:item.category,
      issues:details.issuesByToken===true?transferDisplayIssues(snapshot,isServiceTransfer(move.purpose)||snapshot.movingService===true):[],
      name:snapshot.name||[snapshot.fields?.Brand,snapshot.fields?.Model].filter(Boolean).join(" ")||item.category,
      faulty:Boolean(item.faulty),quantity:item.sent,fields:snapshot.fields,remarks:item.kind==="laptop"?cleanLaptopRemarks(snapshot.remarks,true):snapshot.remarks};
  });
  const outside=move.destination==="Other"&&!local&&isServiceTransfer(move.purpose);
  const outsideFields:[string,string][]=outside?[["Destination",details.outsideDestination??""],["Purpose",details.outsidePurpose??""]]:[];
  const issueFields:[string,string][] = details.issuesByToken===true
    ? moveItems.filter(item=>item.issues.length).map(item=>[`${item.kind==="laptop"?"Token":"Product"} ${item.reference} issues`,item.issues.join(", ")])
    : [["Reported issues",issues.join(", ")]];
  return <main className="admin-inventory admin-transfers">
    <StockOperationReceipt title={title} number={number ?? String(id)} date={move.departed_on} business={owner.business}
      href={`/admin/transfers/${id}`} tab={tab} fields={[
        ...(local ? [["Location",move.source] as [string,string]] : [["From",move.source],["To",move.destination]] as [string,string][]),
        ...outsideFields,["Recorded by",move.author],["Sent through",transportMethodLabel(details.sentThrough)],["Carrier",details.carrier],...issueFields,
      ]} items={moveBillItems(moveItems)}
      history={{label:"Transfer History",href:`/admin/transfers?${new URLSearchParams({purpose:title})}`}}
      actions={<>
        {editable&&editMove && <Link href={`/admin/transfers/${id}?edit=1`}>Edit Move</Link>}
        {move.status!=="Cancelled" && <WhatsAppShare message={transferWhatsAppMessage(
          `${title} · ${number ?? id}`,move.departed_on,[
            [local?"Location":"From",move.source],["To",local?"":move.destination],...outsideFields,["Sent through",transportMethodLabel(details.sentThrough)],
            ["Carrier",details.carrier],...issueFields,
          ],moveItems,
        )}/>}
        {service&&<Link href="/admin/inventory?status=service">Service List</Link>}
        {editable&&reverseMove && <Link href={`/admin/transfers/${id}?delete=1`} data-danger="true">Delete Move</Link>}
      </>}>
    {result==="moved"&&<p role="status">{local?"Laptops marked for service at their current location.":service?"Laptops moved and added to the service list.":"Stock moved successfully."}</p>}
    {result==="edited"&&<p role="status">Move updated.</p>}
    {move.status==="Cancelled"&&<p role="status">This move was deleted.</p>}
    {editable&&editMove&&edit==="1"&&<MoveEditor key={version} id={id} date={move.departed_on} service={service&&details.issuesByToken!==true} local={local} issues={issues} version={version}
      outside={outside} outsideDestination={details.outsideDestination??""} outsidePurpose={details.outsidePurpose??""} sentThrough={details.sentThrough??""} carrier={details.carrier??""} carrierMethods={masterOptions("Transport Methods",transferCarrierMethods)}/>}
    {editable&&reverseMove&&remove==="1"&&<MoveDelete id={id}/>}
    <section className="admin-card">
      <h2>{transferPurposeLabel(move.purpose,move.source,move.destination)}</h2>
      <dl className="admin-token-details">
        {Object.entries({Date:displayDate(operationDate(move.departed_on)),...(local?{Location:move.source}:{From:move.source,To:move.destination}),[local?"Recorded by":"Moved by"]:move.author,
          "Sent Through":transportMethodLabel(details.sentThrough), "Carrier Name":details.carrier,...Object.fromEntries(outsideFields)}).filter(([,value])=>Boolean(value)).map(([label,value])=><div key={label}><dt>{label}</dt><dd>{String(value)}</dd></div>)}
      </dl>
      {(details.issuesByToken===true?moveItems.some(item=>item.issues.length>0):issues.length>0)&&<section><h3>Reported issues</h3>
        {details.issuesByToken===true? <dl className="admin-token-details">{issueFields.map(([label,value])=>
          <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
          : <ol>{issues.map((issue,index)=><li key={index}>{issue}</li>)}</ol>}
      </section>}
      <MoveItemsTable items={moveItems}/>
    </section>
    {events.some((event)=>["Correction","Delete"].includes(event.type))&&<section className="admin-card">
      <h2>Change History</h2>
      <ul>{events.filter((event)=>["Correction","Delete"].includes(event.type)).map((event)=>{
        const entry=JSON.parse(event.details);
        return <li key={event.id}>{event.type} · {displayDate(event.occurred_on)} · {event.author} · {entry.reason}</li>;
      })}</ul>
    </section>}
    </StockOperationReceipt>
  </main>;
}
