import { TransactionType } from "@/app/admin/components/transaction-type";
import { WhatsAppShare } from "@/app/admin/components/whatsapp-share";
import { stockOperationActions, stockOperationHistory, stockOperationShareMessage } from "@/lib/stock-operation-history";
import { HistoryItems } from "@/app/admin/components/history-items";
import { historyPageSize } from "@/lib/history-pagination";
import { operationLabels, referenceSearch } from "@/lib/operation-references";
import { WorkspaceTable } from "@/app/admin/workspace-table";
import { DateInput } from "@/app/components/date-input";
import { displayDate, parseDisplayDate } from "@/lib/date-format";
import Form from "next/form";
import Link from "next/link";
import "./history.css";



function OperationActions({row}:{row:ReturnType<typeof stockOperationHistory>[number]}) {
  const {editHref,deleteHref}=stockOperationActions(row);
  return <div className="history-actions">
    <WhatsAppShare message={stockOperationShareMessage(row)}/>
    {editHref && <Link href={editHref}>Edit</Link>}
    {deleteHref && <Link href={deleteHref}>Delete</Link>}
  </div>;
}

export function OperationHistory({params,fixedPurpose,actionPath="/admin/transfers"}:{
  params:Record<string,string|string[]|undefined>;fixedPurpose?:string;actionPath?:string;
}) {
  const q=typeof params.q==="string"?params.q.trim().slice(0,150):"";
  const purpose=fixedPurpose ?? (typeof params.purpose==="string"&&operationLabels.has(params.purpose)?params.purpose:"");
  const date=typeof params.date==="string"?parseDisplayDate(displayDate(params.date)):"";
  const requestedPage=typeof params.page==="string"?Number.parseInt(params.page,10):1;
  const query=q.toLowerCase();
  const token=/^(?:token\s+)?(\d+)$/i.exec(q)?.[1];
  const rows=stockOperationHistory().filter((row)=>(!date||row.date===date)&&(!purpose||row.purpose===purpose)&&(!query||
    (row.receipts ?? [row]).some(receipt=>referenceSearch(receipt.reference).includes(referenceSearch(q))) ||
    [row.route,row.notes].some((value)=>value?.toLowerCase().includes(query))||
    row.items.some((item)=>[item.reference,item.name,`Token ${item.reference}`].some((value)=>value.toLowerCase().includes(query))||
      (token!==undefined&&item.range&&Number(token)>=item.range[0]&&Number(token)<=item.range[1]))));
  const size=historyPageSize;
  const last=Math.max(1,Math.ceil(rows.length/size));
  const page=Math.min(last,Math.max(1,requestedPage||1));
  const pageHref=(page:number)=>actionPath+"?"+new URLSearchParams({q,purpose,...(date?{date}:{}),page:String(page)});

  return <section className="admin-card">
      {fixedPurpose && <h2>{operationLabels.get(fixedPurpose) ?? fixedPurpose} History</h2>}
      <Form action={actionPath} className="admin-stock-fields stock-history-filters">
        <label className="admin-field">Search<input name="q" defaultValue={q} placeholder="Reference, token, product or model"/></label>
        {fixedPurpose ? <input type="hidden" name="purpose" value={fixedPurpose}/> : <label className="admin-field">Operation<select name="purpose" defaultValue={purpose}>
          <option value="">All operations</option>
          {[...operationLabels].map(([value,label])=><option key={value} value={value}>{label}</option>)}
        </select></label>}
        <DateInput className="admin-field" label="Operation date" name="date" defaultValue={date}/>
        <div className="admin-pagination"><button className="admin-primary">Search</button>{(q||(!fixedPurpose&&purpose)||date)&&<Link href={fixedPurpose ? actionPath+"?"+new URLSearchParams({purpose:fixedPurpose}) : actionPath}>Clear</Link>}</div>
      </Form>
      {rows.length?<div className="admin-stock-table admin-history-table transfer-history-table"><WorkspaceTable columnFilters>
        <thead><tr>{[
          ["Operation","history-fit"],["Reference","history-fit"],["Date","history-fit history-date"],["Token / Product","history-fit history-description"],
          ["From → To","history-route"],["Qty","history-fit"],["Notes","history-notes"],["Actions","history-fit"],
        ].map(([name,style])=><th key={name} className={style} scope="col">{name}</th>)}</tr></thead>
        <tbody>{rows.slice((page-1)*size,page*size).map((row)=><tr key={row.href}>
          <td><TransactionType type={row.purpose} label={operationLabels.get(row.purpose)}/></td>
          <td className="history-fit" data-column-value={(row.receipts ?? [row]).map(receipt=>receipt.reference).join(" ")}>
            <Link href={row.href}>{row.reference}</Link>
          </td>
          <td className="history-fit history-date">{displayDate(row.date)}</td>
          <td className="history-description" data-column-value={row.items.flatMap(item=>[item.reference,item.name]).join(" ")}>
            <HistoryItems items={row.items}/>
          </td>
          <td className="history-route">{row.route}</td><td className="history-fit">{row.items.length > 0 && row.items.every(item=>item.quantity!=null) && row.items.reduce((total,item)=>total+(item.quantity??0),0)}</td>
          <td className="history-notes"><span title={row.notes}>{row.notes}</span></td>
          <td className="history-fit"><OperationActions row={row}/></td>
        </tr>)}</tbody>
      </WorkspaceTable></div>:<p>{q||purpose||date?"No matching stock operations.":"No stock operations have been recorded."}</p>}
      {last>1&&<nav className="admin-pagination" aria-label="History pages">
        {page>1&&<Link href={pageHref(page-1)}>Previous</Link>}<span>Page {page} of {last}</span>
        {page<last&&<Link href={pageHref(page+1)}>Next</Link>}
      </nav>}
    </section>;
}
