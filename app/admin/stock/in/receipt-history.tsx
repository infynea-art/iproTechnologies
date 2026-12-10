"use client";

import { WhatsAppShare } from "@/app/admin/components/whatsapp-share";
import { HistoryItems, type HistoryItem } from "@/app/admin/components/history-items";
import { WorkspaceTable } from "@/app/admin/workspace-table";
import { displayDate } from "@/lib/date-format";
import { DateInput } from "@/app/components/date-input";
import Link from "next/link";
import { historyPageSize } from "@/lib/history-pagination";
import { useState } from "react";

export type HistoryRow = {
  id: string; number: string; date: string; category: string; model: string; quantity: number | null; location: string; author: string;
  first: number | null; last: number | null; product: string | null; identifiers?:string[]; recorded?:boolean; editable?:boolean; items?:HistoryItem[];
  href?:string; references?:string[]; categories?:string[]; editHref?:string; deleteHref?:string; message?:string;
};

export function ReceiptHistory({ rows }: { rows: HistoryRow[] }) {
  const [page,setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [location, setLocation] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const query = search.trim().toLowerCase();
  const shown = rows.filter((row) => {
    const token = Number(query);
    const matches = !query || [row.number, row.category, row.model, row.author, row.product,...(row.identifiers ?? []),...(row.references ?? []),...(row.items ?? []).flatMap(item=>[item.reference,item.name])].some((value) => value?.toLowerCase().replace(/\s*-\s*/g,"-").includes(query.replace(/\s*-\s*/g,"-"))) ||
      (Number.isInteger(token) && (row.items ?? []).some(item=>item.range && token>=item.range[0] && token<=item.range[1]));
    return matches && (!category || (row.categories ?? [row.category]).includes(category)) && (!location || row.location === location) &&
      (!from || row.date >= from) && (!to || row.date <= to);
  });

  const last = Math.max(1,Math.ceil(shown.length/historyPageSize));
  const current = Math.min(page,last);
  return <section className="admin-card">
    <h2>Stock IN History</h2>

    {!rows.length ? <p>No Stock IN receipts found.</p> : <>
      <div className="admin-stock-fields">
        <label className="admin-field">Search<input placeholder="Receipt, product, model or token" value={search} onChange={(event) => {setSearch(event.target.value);setPage(1);}} /></label>
        <label className="admin-field">Category<select value={category} onChange={(event) => {setCategory(event.target.value);setPage(1);}}><option value="">All categories</option>
          {[...new Set(rows.flatMap(row=>row.categories ?? [row.category]))].map((value) => <option key={value}>{value}</option>)}
        </select></label>
        <label className="admin-field">Location<select value={location} onChange={(event) => {setLocation(event.target.value);setPage(1);}}><option value="">All locations</option>
          {[...new Set(rows.map((row) => row.location))].map((value) => <option key={value}>{value}</option>)}
        </select></label>
        <DateInput className="admin-field" label="From" value={from} onDateChange={(date) => {setFrom(date);setPage(1);}} />
        <DateInput className="admin-field" label="To" value={to} onDateChange={(date) => {setTo(date);setPage(1);}} />
      </div>
      <div className="admin-stock-table admin-history-table">
        <WorkspaceTable columnFilters>
          <thead><tr>{[
            ["Receipt","history-fit"],["Date","history-fit"],["Category",""],["Token / Product",""],
            ["Quantity","history-fit"],["Location","history-route"],["Created by",""],["Status",""],["Actions","history-fit"],
          ].map(([name,style])=><th key={name} className={style} scope="col">{name}</th>)}</tr></thead>
          <tbody>{shown.slice((current-1)*historyPageSize,current*historyPageSize).map((row) => <tr key={row.id}>
            <td className="history-fit"><Link href={row.href ?? `/admin/stock/in/${row.id}`}>{row.number}</Link></td>
            <td className="history-fit">{displayDate(row.date)}</td><td>{row.category}</td>
            <td data-column-value={[row.model,row.product,...(row.identifiers ?? []),...(row.items ?? []).flatMap(item=>[item.reference,item.name])].filter(Boolean).join(" ")}>
              <HistoryItems items={row.items ?? [{reference:row.product ?? "",name:row.model,
                kind:row.first!==null && row.last!==null ? "laptop" : "quantity",
                range:row.first!==null && row.last!==null ? [row.first,row.last] : undefined}]}/>
            </td><td className="history-fit">{row.quantity}</td>
            <td className="history-route">{row.location}</td><td>{row.author}</td><td>{!row.recorded && "Confirmed"}</td>
            <td className="history-fit"><div className="history-actions">
              {row.message && <WhatsAppShare message={row.message}/>}
              {row.editHref && <Link href={row.editHref}>Edit</Link>}
              {row.deleteHref && <Link href={row.deleteHref}>Delete</Link>}
            </div></td>
          </tr>)}</tbody>
        </WorkspaceTable>
      </div>
      {last>1 && <nav className="admin-pagination" aria-label="Stock IN history pages">
        {current>1 && <button type="button" onClick={()=>setPage(current-1)}>Previous</button>}
        <span>Page {current} of {last}</span>
        {current<last && <button type="button" onClick={()=>setPage(current+1)}>Next</button>}
      </nav>}
      {!shown.length && <p>No matching receipts.</p>}
    </>}
  </section>;
}
