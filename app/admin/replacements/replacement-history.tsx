import { documentReferences } from "@/lib/workspace-policy.mjs";
import Link from "next/link";
import { StoreIcon } from "@/app/store-icon";
import { WorkspaceTable } from "@/app/admin/workspace-table";
import { displayDate } from "@/lib/date-format";
import { replacementHistory } from "@/lib/workspace-sales.mjs";

const currency = new Intl.NumberFormat("en-IN", {style:"currency",currency:"INR"});

export function ReplacementHistory({query}: {query:Record<string,string|string[]|undefined>}) {
  const size = 10;
  const page = typeof query.history === "string" && /^\d+$/.test(query.history)
    ? Math.min(100000,Math.max(1,Number(query.history))) : 1;
  const entries = replacementHistory(size+1,(page-1)*size);
  const references=new Map([...documentReferences("replacement"),...documentReferences("refund")]);

  function historyHref(target: number) {
    const params = new URLSearchParams();
    for (const [key,value] of Object.entries(query)) {
      if (typeof value === "string") params.set(key,value);
    }
    params.set("history",String(target));
    return `/admin/replacements?${params}#replacement-history`;
  }

  return <details className="replacement-panel replacement-history" id="replacement-history" open={query.history !== undefined}>
    <summary><StoreIcon name="history"/> Replacement and Return History</summary>
    <div className="replacement-history-content">
      {entries.length ? <div className="admin-stock-table">
        <WorkspaceTable columnFilters compact>
          <thead><tr>
            {["Date","Reference","Transaction","Customer","Returned token","Replacement token","Refund","Sale records"].map((label) =>
              <th key={label} scope="col">{label}</th>)}
          </tr></thead>
          <tbody>{entries.slice(0,size).map((entry) => <tr key={`${entry.source}:${entry.id}`}>
            <td>{displayDate(entry.occurred_on)}</td>
            <td>{entry.request?references.get(entry.request)||"—":"—"}</td>
            <td>{entry.replacement_token ? "Replacement" : entry.refund > 0 ? "Return & Refund" : "Return"}</td>
            <td>{entry.customer || "—"}</td>
            <td>{entry.token}</td>
            <td>{entry.replacement_token || "—"}</td>
            <td>{entry.refund > 0 ? <>
              {currency.format(entry.refund/100)}
              {entry.refund_account && <small className="replacement-history-account">{entry.refund_account}</small>}
            </> : "—"}</td>
            <td><div className="replacement-history-links">
              {entry.original_sale_id && <Link href={`/admin/sales/${entry.original_sale_id}?tab=payments#sale-payments`}>Original SALE-{entry.original_sale_id}</Link>}
              {entry.replacement_sale_id && <Link href={`/admin/sales/${entry.replacement_sale_id}`}>Replacement SALE-{entry.replacement_sale_id}</Link>}
              {!entry.original_sale_id && <Link href={`/admin/inventory?${new URLSearchParams({token:entry.token})}#inventory-history`}>View token history</Link>}
            </div></td>
          </tr>)}</tbody>
        </WorkspaceTable>
      </div> : <p>{page === 1 ? "No replacements or returns recorded yet." : "No entries on this page."}</p>}
      {(page > 1 || entries.length > size) && <nav className="admin-pagination" aria-label="Return history pages">
        {page > 1 && <Link href={historyHref(page-1)}>Previous</Link>}
        <span>Page {page}</span>
        {entries.length > size && <Link href={historyHref(page+1)}>Next</Link>}
      </nav>}
    </div>
  </details>;
}
