import { operationMessage, WhatsAppShare } from "@/app/admin/components/whatsapp-share";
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
import { isServiceTransfer, transferIssues, transferPurposeLabel, transferCarrierMethods, transferPurposes, stockTransferReferences, transferTable } from "@/lib/stock-transfers.mjs";
import { recordedMoves } from "@/lib/recorded-moves";
import { workspaceRecordLink } from "@/lib/data-checks";
import { MoveDelete, MoveEditor } from "./move-actions";

type Move={purpose:string;status:string;departed_on:string;source:string;destination:string;dispatch:string;author:string};
type Item={line:number;kind:string;stock_id:string;category:string;faulty:number;sent:number;snapshot:string};
type Event={id:number;type:string;occurred_on:string;author:string;details:string};

export default function TransferPage(props:PageProps<"/admin/transfers/[reference]">){
  return <Suspense fallback={<p className="admin-inventory" role="status">Loading move…</p>}><TransferContent {...props}/></Suspense>;
}

async function TransferContent({params,searchParams}:PageProps<"/admin/transfers/[reference]">){
  const owner=await readAdminSession();
  if(!owner)redirect("/admin/login");
  if(owner.role!=="Owner / Super Admin")notFound();
  const {reference}=await params;
  const {edit,delete:remove,result,tab}=await searchParams;
  if (reference.startsWith("record-")) {
    const move = recordedMoves().find(move => move.key === reference || decodeURIComponent(move.key) === reference);
    if (!move) notFound();
    const href = `/admin/transfers/${move.key}`;
    const number = stockOperationReferences().get(href) ?? move.reference;
    const billItems = move.items.map((item,index)=>({line:index,name:item.name || item.category,
      description:[item.reference,item.faulty?"Faulty":""].filter(Boolean),quantity:item.quantity,unit_price:null}));
    const fields:[string,string][] = [["From",move.source],["To",move.destination],["Sent through",move.sentThrough],
      ["Carrier",move.carrier],["Received date",displayDate(move.receivedDate)],["Received by",move.receivedBy],["Reported issues",move.issues],["Remarks",move.notes]];
    return <main className="admin-inventory admin-transfers">
      <StockOperationReceipt title={transferPurposeLabel(move.purpose,move.source,move.destination)} number={number}
        date={move.date} business={owner.business} href={href} tab={tab} fields={fields} items={billItems}
        history={{label:"Transfer History",href:`/admin/transfers?${new URLSearchParams({purpose:move.purpose})}`}}
        actions={<>
          {move.edit && <Link href={workspaceRecordLink(move.edit)}>Edit Move</Link>}
          <WhatsAppShare message={operationMessage(`${move.purpose} · ${number}`,move.date,[
            ...fields,...move.items.map((item,index):[string,string]=>[`Item ${index+1}`,
              [item.reference,item.name,item.quantity==null?"":`Qty ${item.quantity}`].filter(Boolean).join(" · ")]),
          ])}/>
        </>}>
      <section className="admin-card">
        <h2>{transferPurposeLabel(move.purpose,move.source,move.destination)}</h2>
        <dl className="admin-token-details">
          {Object.entries({Date:displayDate(move.date),From:move.source,To:move.destination,
            "Sent Through":move.sentThrough,"Carrier Name":move.carrier,"Received Date":displayDate(move.receivedDate),
            "Received By":move.receivedBy,"Reported issues":move.issues,Remarks:move.notes}).filter(([,value])=>value).map(([label,value])=>
            <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
        </dl>
        <div className="admin-stock-table admin-history-table"><WorkspaceTable>
          <thead><tr>{["Token / Product ID","Product","Category","Quantity"].map(column=><th key={column} scope="col">{column}</th>)}</tr></thead>
          <tbody>{move.items.map(item=><tr key={item.line}>
            <td>{item.reference && <Link href={`/admin/inventory?${new URLSearchParams({[item.kind==="laptop"?"token":"product"]:item.reference})}#inventory-history`}>{item.reference}</Link>}</td>
            <td>{item.name}</td><td>{item.category}{item.faulty?" · Faulty":""}</td><td>{item.quantity}</td>
          </tr>)}</tbody>
        </WorkspaceTable></div>
      </section>
      </StockOperationReceipt>
    </main>;
  }
  const id=Number(reference);
  if(!/^\d+$/.test(reference)||!Number.isSafeInteger(id)||!transferTable("workspace_transfers"))notFound();
  const db=staffDb();
  const move=db.prepare("SELECT t.*,u.name AS author FROM workspace_transfers t JOIN workspace_users u ON u.id=t.created_by WHERE t.id=?").get(id) as Move|undefined;
  if(!move)notFound();
  const details=JSON.parse(move.dispatch);
  const items=db.prepare("SELECT * FROM workspace_transfer_items WHERE transfer_id=? ORDER BY line").all(id) as Item[];
  const events=db.prepare("SELECT e.*,u.name AS author FROM workspace_transfer_events e JOIN workspace_users u ON u.id=e.user_id WHERE e.transfer_id=? ORDER BY e.id").all(id) as Event[];
  const number=stockOperationReferences().get(`/admin/transfers/${id}`) ?? stockTransferReferences().get(id);
  const version=events.filter((event)=>event.type==="Correction").at(-1)?.id??0;
  const service=isServiceTransfer(move.purpose);
  const local=service&&move.source===move.destination;
  const issues=transferIssues(details);
  const editable=move.status==="Received"&&masterRows("Transfer Purposes",transferPurposes).some((row)=>row.original===move.purpose);

  const title = transferPurposeLabel(move.purpose,move.source,move.destination);
  const billItems = items.map(item=>{
    const snapshot=JSON.parse(item.snapshot);
    return {line:item.line,name:snapshot.name||[snapshot.fields?.Brand,snapshot.fields?.Model].filter(Boolean).join(" ")||item.category,
      description:[`${item.kind==="laptop"?"Token":"Product ID"} ${item.stock_id}`,item.faulty?"Faulty":""].filter(Boolean),quantity:item.sent,unit_price:null};
  });
  return <main className="admin-inventory admin-transfers">
    <StockOperationReceipt title={title} number={number ?? String(id)} date={move.departed_on} business={owner.business}
      href={`/admin/transfers/${id}`} tab={tab} fields={[
        ...(local ? [["Location",move.source] as [string,string]] : [["From",move.source],["To",move.destination]] as [string,string][]),
        ["Recorded by",move.author],["Sent through",details.sentThrough],["Carrier",details.carrier],["Reported issues",issues.join(", ")],
      ]} items={billItems}
      history={{label:"Transfer History",href:`/admin/transfers?${new URLSearchParams({purpose:title})}`}}
      actions={<>
        {editable && <Link href={`/admin/transfers/${id}?edit=1`}>Edit Move</Link>}
      {move.status!=="Cancelled" && <WhatsAppShare message={operationMessage(`${title} · ${number ?? id}`,move.departed_on,[
        ...items.map((item,index):[string,string]=>{
          const fields=JSON.parse(item.snapshot).fields;
          const line=billItems[index];
          return [`Item ${index+1}`,[line.name,...line.description,fields?.Processor,fields?.RAM,fields?.SSD,
            line.quantity ? `Qty ${line.quantity}` : ""].filter(Boolean).join(" · ")];
        }),
        [local?"Location":"From",move.source],["To",local?"":move.destination],["Sent through",details.sentThrough],
        ["Carrier",details.carrier],["Reported issues",issues.join(", ")],
      ])}/>}
        {service&&<Link href="/admin/inventory?status=service">Service List</Link>}
        {editable && <Link href={`/admin/transfers/${id}?delete=1`} data-danger="true">Delete Move</Link>}
      </>}>
    {result==="moved"&&<p role="status">{local?"Laptops marked for service at their current location.":service?"Laptops moved and added to the service list.":"Stock moved successfully."}</p>}
    {result==="edited"&&<p role="status">Move updated.</p>}
    {move.status==="Cancelled"&&<p role="status">This move was deleted.</p>}
    {editable&&edit==="1"&&<MoveEditor key={version} id={id} date={move.departed_on} service={service} local={local} issues={issues} version={version}
      sentThrough={details.sentThrough??""} carrier={details.carrier??""} carrierMethods={masterOptions("Transport Methods",transferCarrierMethods)}/>}
    {editable&&remove==="1"&&<MoveDelete id={id}/>}
    <section className="admin-card">
      <h2>{transferPurposeLabel(move.purpose,move.source,move.destination)}</h2>
      <dl className="admin-token-details">
        {Object.entries({Date:displayDate(operationDate(move.departed_on)),...(local?{Location:move.source}:{From:move.source,To:move.destination}),[local?"Recorded by":"Moved by"]:move.author,
          "Sent Through":details.sentThrough, "Carrier Name":details.carrier}).filter(([,value])=>Boolean(value)).map(([label,value])=><div key={label}><dt>{label}</dt><dd>{String(value)}</dd></div>)}
      </dl>
      {!!issues.length&&<section><h3>Reported issues</h3><ol>{issues.map((issue,index)=><li key={index}>{issue}</li>)}</ol></section>}
      <div className="admin-stock-table admin-history-table"><WorkspaceTable>
        <thead><tr>{["Token / Product ID","Product","Category","Quantity"].map((column)=><th key={column} scope="col">{column}</th>)}</tr></thead>
        <tbody>{items.map((item)=>{
          const snapshot=JSON.parse(item.snapshot);
          return <tr key={item.line}>
            <td><Link href={`/admin/inventory?${new URLSearchParams({[item.kind==="laptop"?"token":"product"]:item.stock_id})}#inventory-history`}>{item.stock_id}</Link></td>
            <td>{snapshot.name||[snapshot.fields?.Brand,snapshot.fields?.Model].filter(Boolean).join(" ")}</td>
            <td>{item.category}{item.faulty?" · Faulty":""}</td><td>{item.sent}</td>
          </tr>;
        })}</tbody>
      </WorkspaceTable></div>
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
