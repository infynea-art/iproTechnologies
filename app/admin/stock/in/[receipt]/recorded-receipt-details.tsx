import { operationMessage, WhatsAppShare } from "@/app/admin/components/whatsapp-share";
import Link from "next/link";
import { ReceiptItemRows } from "./receipt-item-rows";
import { HistoryItems } from "@/app/admin/components/history-items";
import { StockOperationReceipt } from "@/app/admin/components/stock-operation-receipt";
import { WorkspaceTable } from "@/app/admin/workspace-table";
import { workspaceRecordLink } from "@/lib/data-checks";
import { displayDate } from "@/lib/date-format";
import { amountLabel } from "@/lib/record-display";
import type { RecordedReceipt } from "@/lib/recorded-receipts";
import { recordedAmount } from "@/lib/recorded-sales";

export type ReceiptDetailLine = RecordedReceipt["lines"][number] & {editHref?:string;editLabel?:string};
type ReceiptLine = ReceiptDetailLine;
type ReceiptDetails = Omit<RecordedReceipt,"lines"> & {lines:ReceiptLine[]};
type Field = [string,string|number|null|undefined];
const specificationFields = ["Brand","Series","Model","Processor Brand","Processor","Variant","RAM","RAM Upgrade Option",
  "SSD","Graphics","Screen Size","Resolution","Touch / Non Touch","Keyboard Backlight","Condition"];
const mainSpecs = ["Processor","RAM","SSD"];

function configurationGroups(lines:ReceiptLine[]) {
  const groups = new Map<string,ReceiptLine[]>();
  for (const line of lines) {
    const key = line.laptop && line.model && line.identifiers.length
      ? JSON.stringify([line.date,line.location,line.category,line.model,...specificationFields.map(label=>line.fields[label] ?? "")]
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

function StockIdentifiers({line}:{line:ReceiptLine}) {
  return <div className="receipt-token-links">{line.identifiers.map(id=><Link key={id}
    href={`/admin/inventory?${new URLSearchParams({[line.laptop?"token":"product"]:id})}#inventory-history`}>{id}</Link>)}</div>;
}

function EditLink({line}:{line:ReceiptLine}) {
  const href=line.edit ? workspaceRecordLink(line.edit) : line.editHref;
  return href && <Link href={href}
    aria-label={line.editLabel ?? (line.identifiers.length ? `Edit ${line.identifiers.join(", ")}` : "Edit receiving details")}>{line.editLabel ?? "Edit"}</Link>;
}

export function RecordedReceiptDetails({receipt,business,tab,href,deletable,manageDeletion}:{
  receipt:ReceiptDetails;business:string;tab:unknown;href?:string;deletable?:{href:string;reference:string}[];manageDeletion?:boolean;
}) {
  const groups = configurationGroups(receipt.lines);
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
        {receipt.lines.some(line=>line.edit || line.editHref) && <Link href="#receipt-editor">Edit Receipt</Link>}
        <WhatsAppShare message={operationMessage(`Stock IN · ${receipt.number}`,receipt.date,[
          ["Receiving location",receipt.location],["Quantity",receipt.quantity],
          ...groups.map((lines):[string,string]=>[lines[0].model || lines[0].category || "Item",identifiersOf(lines).join(", ")]),
        ])}/>
        {!!deletable?.length && <Link href="#receipt-delete" data-danger="true">Delete Receipt</Link>}
      </>}>
      <section className="admin-card">
        <h2>Receiving details</h2>
        <Values compact values={[
          ["Transaction date",displayDate(receipt.date)],["Category",receipt.category],["Location",receipt.location],
          ["Quantity",receipt.quantity],["Configurations",groups.length>1 ? groups.length : null],
          ...receivingFields.filter(([label])=>label!=="Location"),
        ]}/>
        <div className="admin-stock-table receipt-configuration-table" id="receipt-editor">
          <table className="admin-fit-table" role="table">
          <thead role="rowgroup"><tr role="row">{["Token / Product ID","Item & specifications","Category","Quantity","Actions"]
            .map(label=><th key={label} scope="col" role="columnheader">{label}</th>)}</tr></thead>
          <tbody role="rowgroup">{groups.map(lines=>{
            const first=lines[0];
            const ids=identifiersOf(lines);
            const grouped=lines.length>1;
            const specs=mainSpecs.map(label=>first.fields[label]).filter(Boolean);
            return <ReceiptItemRows key={first.index}
              identifiers={grouped ? <HistoryItems rangeAfter={1} items={[{reference:ids.join(", "),identifiers:ids,name:"",kind:"laptop"}]}/> : <StockIdentifiers line={first}/>}
              item={<><strong>{first.model}</strong>{specs.length>0 && <p>{specs.join(" · ")}</p>}</>}
              category={first.category} quantity={quantityOf(lines)} actions={!grouped && <EditLink line={first}/>}
              details={<>
                  <Values values={specificationFields.filter(label=>!mainSpecs.includes(label)).map(label=>[label,first.fields[label]])}/>
                  <div className="admin-stock-table receipt-units-table">
                    <WorkspaceTable compact>
                      <thead><tr>{["Token / Product ID","Item details","Actions"].map(label=><th key={label} scope="col">{label}</th>)}</tr></thead>
                      <tbody>{lines.map(line=><tr key={line.index}>
                        <td><StockIdentifiers line={line}/></td>
                        <td><Values values={[
                          ["Transaction date",line.date!==receipt.date ? displayDate(line.date) : ""],
                          ["Location",line.location!==receipt.location ? line.location : ""],
                          ["Serial number",line.fields["Serial Number"]],["QC completed",line.fields["QC Completed"]],
                          ["Supplier",line.fields.Supplier],["Purchase reference",line.fields["Purchase Reference"]],
                          ["Unit purchase cost",amountLabel(line.fields["Unit Purchase Cost (INR)"])],
                          ["Supplier payment account",line.fields["Supplier Payment Account"]],
                          ["Supplier payment date",displayDate(line.fields["Supplier Payment Date"])],
                          ["Supplier amount paid",amountLabel(line.fields["Supplier Amount Paid (INR)"])],
                          ["Supplier payment reference",line.fields["Supplier Payment Ref"]],["Remarks",line.remarks],
                        ]}/></td>
                        <td><EditLink line={line}/></td>
                      </tr>)}</tbody>
                    </WorkspaceTable>
                  </div>
              </>}/>
          })}</tbody>
          </table>
        </div>
      </section>
      {!!deletable?.length && <details className="admin-card" id="receipt-delete" open={manageDeletion}>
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
