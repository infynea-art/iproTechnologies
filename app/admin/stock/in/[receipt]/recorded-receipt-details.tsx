import { stockItemsWhatsAppMessage } from "@/lib/transfer-whatsapp";
import { EditRecordedReceipt } from "./edit-receipt";
import { WhatsAppShare } from "@/app/admin/components/whatsapp-share";
import Link from "next/link";
import { ReceiptItemRows } from "./receipt-item-rows";
import { HistoryItems } from "@/app/admin/components/history-items";
import { StockOperationReceipt } from "@/app/admin/components/stock-operation-receipt";
import { displayDate } from "@/lib/date-format";
import { WorkspaceTable } from "@/app/admin/workspace-table";
import type { RecordedReceipt } from "@/lib/recorded-receipts";
import { recordedAmount } from "@/lib/recorded-sales";

export type ReceiptDetailLine = RecordedReceipt["lines"][number] & {editHref?:string;editLabel?:string;receiptId?:string;sourceIndex?:number};
type ReceiptLine = ReceiptDetailLine;
type ReceiptDetails = Omit<RecordedReceipt,"lines"> & {lines:ReceiptLine[]};
type Field = [string,string|number|null|undefined];
const specificationFields = ["Brand","Series","Model","Processor Brand","Processor","Variant","RAM","RAM Upgrade Option",
  "SSD","Graphics","Screen Size","Resolution","Touch / Non Touch","Keyboard Backlight","Condition"];
const mainSpecs = ["Processor","RAM","SSD"];
const fieldAliases:Record<string,string[]> = {
  "Touch / Non Touch":["Touch","Touch / NOn Touch"],
  "Keyboard Backlight":["Keyboard BL"],
};
const specificationValue=(line:ReceiptLine,label:string)=>line.fields[label] ||
  fieldAliases[label]?.map(alias=>line.fields[alias]).find(Boolean) || "";

function configurationGroups(lines:ReceiptLine[]) {
  const groups = new Map<string,ReceiptLine[]>();
  for (const line of lines) {
    const key = line.laptop && line.model && line.identifiers.length
      ? JSON.stringify([line.date,line.location,line.category,line.model,...specificationFields.map(label=>specificationValue(line,label))]
        .map(value=>value.trim().toLowerCase().replace(/\s+/g," ")))
      : String(line.index);
    const group = groups.get(key) ?? [];
    group.push(line);
    groups.set(key,group);
  }
  return [...groups.values()];
}

function quantityOf(lines:ReceiptLine[]) {
  return lines.every(line=>line.quantity!==null) ? lines.reduce((sum,line)=>sum+(line.quantity??0),0) : null;
}

function identifiersOf(lines:ReceiptLine[]) {
  return [...new Set(lines.flatMap(line=>line.identifiers))];
}

function StockIdentifiers({line,identifiers=line.identifiers,showSerial=false}:{line:ReceiptLine;identifiers?:string[];showSerial?:boolean}) {
  return <div className="receipt-token-links">{identifiers.map(id=><Link key={id}
    href={`/admin/inventory?${new URLSearchParams({[line.laptop?"token":"product"]:id})}#inventory-history`}>{id}</Link>)}
    {showSerial&&line.fields["Serial Number"]&&<small className="receipt-inline-serial">Serial: <span>{line.fields["Serial Number"]}</span></small>}
  </div>;
}

function receiptLineEditHref(line:ReceiptLine,editor:string) {
  return line.edit||line.detailEdit ? editor : line.editHref;
}

function ReceiptUnitDetails({lines}:{lines:ReceiptLine[]}) {
  return <div className="admin-stock-table receipt-unit-table" role="region" aria-label="Token specifications" tabIndex={0}>
    <WorkspaceTable compact>
      <thead><tr>{["Token number","Model","Processor","RAM","SSD","Graphics","Touch","Location","Serial number"]
        .map(label=><th key={label} scope="col">{label}</th>)}</tr></thead>
      <tbody>{lines.flatMap(line=>{
        const identifiers=line.identifiers.length?line.identifiers:[null];
        const serial=identifiers.length===1?line.fields["Serial Number"]:"";
        return identifiers.map(identifier=><tr key={`${line.index}:${identifier??""}`}>
          <td>{identifier&&<StockIdentifiers line={line} identifiers={[identifier]}/>}</td>
          <td>{line.fields.Model||line.model}</td>
          <td>{line.fields.Variant||line.fields.Processor}</td>
          <td>{line.fields.RAM}</td>
          <td>{line.fields.SSD}</td>
          <td>{line.fields.Graphics}</td>
          <td>{specificationValue(line,"Touch / Non Touch")}</td>
          <td>{line.location}</td>
          <td>{serial}</td>
        </tr>);
      })}</tbody>
    </WorkspaceTable>
  </div>;
}

export function RecordedReceiptDetails({receipt,business,tab,href,deletable,manageDeletion,editing=false,corrected=false,canEdit=false,canDelete=canEdit}:{
  receipt:ReceiptDetails;business:string;tab:unknown;href?:string;deletable?:{href:string;reference:string}[];manageDeletion?:boolean;editing?:boolean;corrected?:boolean;canEdit?:boolean;canDelete?:boolean;
}) {
  const groups = configurationGroups(receipt.lines);
  const page=href??`/admin/stock/in/${receipt.id}`;
  const editHref=page+(page.includes("?")?"&":"?")+"edit=1#receipt-editor";
  const editableLines=receipt.lines.filter(line=>line.edit||line.detailEdit||line.editHref);
  const receivingFields:[string,string][] = [
    ["Location",receipt.location],["Received by",receipt.author],
    ...["Supplier","Purchase Reference"].map((label):[string,string]=>[label,
      [...new Set(receipt.lines.map(line=>line.fields[label]).filter(Boolean))].join(", ")]),
  ];
  const items = receipt.lines.map(line=>({
    line:line.index,name:line.model || line.category,quantity:line.quantity,unit_price:recordedAmount(line.fields["Unit Purchase Cost (INR)"]),
    description:[line.identifiers.join(", "), ...["Processor","RAM","SSD","Serial Number","Condition"].map(label=>line.fields[label]),line.remarks].filter(Boolean),
  }));
  return <main className="admin-inventory admin-stock-in">
    <StockOperationReceipt title="Stock IN" number={receipt.number} date={receipt.date} business={business}
      href={href ?? `/admin/stock/in/${receipt.id}`} tab={tab} fields={receivingFields} items={items}
      history={{label:"Stock IN History",href:href ? "/admin/transfers?"+new URLSearchParams({purpose:"Stock IN",date:receipt.date}) : "/admin/stock/in"}}
      actions={<>
        {canEdit&&editableLines.length>0&&<Link href={editHref}>Edit Receipt</Link>}
        {canDelete&&!!deletable?.length&&<Link href={page+"&delete=1#receipt-delete"} data-danger="true">Delete Receipt</Link>}
        <WhatsAppShare message={stockItemsWhatsAppMessage(`Stock IN · ${receipt.number}`,receipt.date,[
          ["Receiving location",receipt.location],
        ],receipt.lines.map(line=>({kind:line.laptop?"laptop":"quantity",name:line.model,category:line.category,
          fields:line.fields,reference:line.identifiers.join(", "),quantity:line.quantity})),"Items received")}/>
      </>}>
      {corrected&&<p role="status">Correction recorded.</p>}
      {editing&&canEdit&&<section className="admin-card" id="receipt-editor">
        <h2>Receipt corrections</h2>
        {editableLines.map(line=>line.edit||line.detailEdit?
          <EditRecordedReceipt key={line.index} receiptId={line.receiptId??receipt.id} line={line} index={line.sourceIndex??line.index} grouped={Boolean(href)}/>:
          <p key={line.index}><Link href={line.editHref!} replace>Edit {line.model||"posted receipt"}</Link></p>)}
      </section>}
      <section className="admin-card">
        <h2>Receiving details</h2>
        <Values compact values={[
          ["Transaction date",displayDate(receipt.date)],["Category",receipt.category],["Location",receipt.location],
          ["Quantity",receipt.quantity],["Configurations",groups.length>1 ? groups.length : null],
          ...receivingFields.filter(([label])=>label!=="Location"),
        ]}/>
        <div className="admin-stock-table receipt-configuration-table">
          <table className="admin-fit-table" role="table">
          <thead role="rowgroup"><tr role="row">{["Token / Product ID","Item & specifications","Category","Quantity","Actions"]
            .map(label=><th key={label} scope="col" role="columnheader">{label}</th>)}</tr></thead>
          <tbody role="rowgroup">{groups.map(lines=>{
            const first=lines[0];
            const ids=identifiersOf(lines);
            const grouped=lines.length>1;
            const specs=mainSpecs.map(label=>first.fields[label]).filter(Boolean);
            const remarks=new Map<string,string[]>();
            const editLinks=new Map<string,ReceiptLine>();
            for(const line of lines){
              const note=line.remarks.trim();
              if(note)remarks.set(note,[...new Set([...(remarks.get(note)??[]),...line.identifiers])]);
              const link=receiptLineEditHref(line,editHref);
              if(link&&!editLinks.has(link))editLinks.set(link,line);
            }
            return <ReceiptItemRows key={first.index}
              identifiers={grouped ? <HistoryItems rangeAfter={1} items={[{reference:ids.join(", "),identifiers:ids,name:"",kind:"laptop"}]}/> : <StockIdentifiers line={first} showSerial={first.laptop&&ids.length===1}/>}
              item={<><strong>{first.model}</strong>{specs.length>0&&<p>{specs.join(" · ")}</p>}
                {[...remarks].map(([note,tokens])=><p key={note}>
                  <strong>{grouped&&tokens.length&&tokens.length<ids.length?`Remarks for ${tokens.join(", ")}`:"Remarks"}</strong>{" · "}{note}
                </p>)}
              </>}
              category={first.category} quantity={quantityOf(lines)} actions={canEdit&&[...editLinks].map(([link,line])=>
                <Link key={link} href={link}>{editLinks.size>1&&line.identifiers.length?`Edit ${line.identifiers.join(", ")}`:line.editLabel??"Edit"}</Link>)}
              details={<ReceiptUnitDetails lines={lines}/>} />
          })}</tbody>
          </table>
        </div>
      </section>
      {canDelete&&manageDeletion&&!!deletable?.length && <details className="admin-card" id="receipt-delete" open={manageDeletion}>
        <summary>Delete a posted receipt</summary>
        <ul>{deletable.map(receipt=><li key={receipt.href}>
          <Link href={receipt.href+"?delete=1#receipt-delete"}>Delete {receipt.reference}</Link>
        </li>)}</ul>
      </details>}
    </StockOperationReceipt>
  </main>;
}

function Values({values,compact=false}:{values:Field[];compact?:boolean}) {
  const present = values.filter(([,value])=>value!=null && value!=="");
  if (!present.length) return null;
  return <dl className={compact ? "admin-token-details receipt-facts" : "admin-token-details"}>
    {present.map(([label,value])=><div key={label}><dt>{label}</dt><dd className={/date$/i.test(label)?"receipt-date-value":undefined}>{value}</dd></div>)}
  </dl>;
}
