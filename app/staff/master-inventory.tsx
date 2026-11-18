import Link from "next/link";
import { inventoryState, masterRecords, readImport, sourceColumns, type SourceFields } from "@/lib/master-inventory";
import { ActionForm, Submit } from "./action-form";
import { confirmMasterInventory, uploadMasterInventory } from "./master-actions";

const masterPath = "/admin?view=stock&section=all-details";
const pageSize = 25;
const names = new Intl.Collator("en-IN", { numeric: true, sensitivity: "base" });

export type MasterQuery = {
  import?: string;
  importPage?: string;
  masterPage?: string;
  token?: string;
  status?: string;
  linked?: string;
};

function onPage<T>(items: T[], requested?: string) {
  const pages = Math.max(1, Math.ceil(items.length / pageSize));
  const number = typeof requested === "string" && /^[1-9]\d{0,5}$/.test(requested) ? Number(requested) : 1;
  const page = Math.min(pages, number);
  return { rows: items.slice((page - 1) * pageSize, page * pageSize), page, pages };
}

function url(params: Record<string, string>, anchor?: string) {
  const query = new URLSearchParams(Object.entries(params).filter(([, value]) => value));
  return masterPath + (query.size ? `&${query}` : "") + (anchor ? `#${anchor}` : "");
}

export function MasterInventory({ staffId, query }: { staffId: number; query: MasterQuery }) {
  const importId = typeof query.import === "string" ? query.import : "";
  const staged = /^[a-f0-9-]{36}$/.test(importId) ? readImport(importId, staffId) : undefined;
  return (
    <>
      <section className="staff-card">
        <h2>Import All Details</h2>
        <p className="section-copy">Upload an Excel workbook or a UTF-8 CSV, TSV, or TXT export with the 23 All Details columns.</p>
        <ActionForm key={importId} action={uploadMasterInventory}>
          <label>Spreadsheet<input type="file" name="spreadsheet" accept=".xlsx,.csv,.tsv,.txt" required /></label>
          <Submit>Validate and preview</Submit>
        </ActionForm>
        <details className="master-header-guide">
          <summary>Required column headers</summary>
          <p>{sourceColumns.join(" · ")}</p>
        </details>
      </section>
      {staged ? <ImportReview id={importId} staged={staged} requested={query.importPage} />
        : importId && <p className="staff-error" role="alert">This import preview is unavailable. Upload the spreadsheet again.</p>}
      <MasterRegister query={query} />
    </>
  );
}

function ImportReview({ id, staged, requested }: {
  id: string;
  staged: NonNullable<ReturnType<typeof readImport>>;
  requested?: string;
}) {
  const summary = staged.summary;
  const rows = staged.rows ?? [];
  const counts = { ready: 0, existing: 0, duplicate: 0, invalid: 0 };
  for (const row of rows) counts[row.disposition]++;
  const sorted = [...rows].sort((a, b) => Number(a.disposition === "ready") - Number(b.disposition === "ready") || a.row - b.row);
  const preview = onPage(sorted, requested);
  const labels = { ready: "Ready", existing: "Existing token", duplicate: "Duplicate in upload", invalid: "Invalid" } as const;
  return (
    <section className="staff-card" id="import-review">
      <h2>{summary ? "Import summary" : "Import preview"}</h2>
      <p className="section-copy">{staged.name}</p>
      <dl className="staff-balances master-import-counts">
        <div><dt>Data rows</dt><dd>{summary?.total ?? rows.length}</dd></div>
        <div className="stock-total"><dt>{summary ? "Imported" : "Ready to import"}</dt><dd>{summary?.imported ?? counts.ready}</dd></div>
        <div><dt>Existing tokens</dt><dd>{summary?.existing ?? counts.existing}</dd></div>
        <div><dt>Duplicate rows</dt><dd>{summary?.duplicate ?? counts.duplicate}</dd></div>
        <div><dt>Invalid rows</dt><dd>{summary?.invalid ?? counts.invalid}</dd></div>
      </dl>
      {summary ? (
        <p className="section-copy">Import complete. Existing records were kept.</p>
      ) : (
        <>
          <p className="section-copy">Review the rows before confirming. Existing tokens, duplicate rows, and invalid rows will be skipped.</p>
          {counts.ready > 0 ? (
            <ActionForm action={confirmMasterInventory.bind(null, id)}>
              <Submit>{`Import ${counts.ready} new ${counts.ready === 1 ? "record" : "records"}`}</Submit>
            </ActionForm>
          ) : <p className="section-copy">There are no new records ready to import.</p>}
          <div className="staff-table-wrap" role="region" tabIndex={0} aria-label="Spreadsheet validation">
            <table className="staff-transaction-table">
              <thead><tr><th scope="col">Sheet row</th><th scope="col">Token</th><th scope="col">Model</th><th scope="col">Validation</th><th scope="col">Original fields</th></tr></thead>
              <tbody>{preview.rows.map((row) => (
                <tr key={row.row}>
                  <th scope="row">{row.row}</th>
                  <td>{row.token || "—"}</td>
                  <td>{[row.fields?.Brand, row.fields?.Series, row.fields?.Model].filter(Boolean).join(" ") || "—"}</td>
                  <td>{labels[row.disposition]}{row.error && <div className="muted">{row.error}</div>}</td>
                  <td>{row.fields ? <OriginalFields fields={row.fields} preview /> : "—"}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          <Pagination page={preview.page} pages={preview.pages} link={(page) => url({ import: id, importPage: String(page) }, "import-review")} />
        </>
      )}
    </section>
  );
}

function MasterRegister({ query }: { query: MasterQuery }) {
  const records = masterRecords().sort((a, b) => names.compare(a.token, b.token));
  const term = typeof query.token === "string" ? query.token.trim().slice(0, 180) : "";
  const statuses = [...new Set(records.flatMap(({ status }) => status ? [status] : []))].sort(names.compare);
  const status = typeof query.status === "string" && statuses.includes(query.status) ? query.status : "";
  const matches = records.filter((record) => (!status || record.status === status) && (
    [record.token, record.serial, record.brand, record.model].some((value) => value?.toLowerCase().includes(term.toLowerCase()))
  ));
  const visible = onPage(matches, query.masterPage);

  return (
    <section className="staff-card" id="master-register">
      <div className="staff-title">
        <h2>Master laptop inventory</h2>
        <Link href={url({ linked: "1" })} className="button button-outline">Catalogue-linked token tools</Link>
      </div>
      <form action="/admin" className="staff-search master-search">
        <input type="hidden" name="view" value="stock" />
        <input type="hidden" name="section" value="all-details" />
        <label>Find a token, serial or model<input type="search" name="token" defaultValue={term} maxLength={180} /></label>
        <label>Status<select name="status" defaultValue={status}>
          <option value="">All statuses</option>
          {statuses.map((value) => <option key={value}>{value}</option>)}
        </select></label>
        <button type="submit" className="button button-outline">Search</button>
      </form>
      <p className="section-copy">{matches.length} {matches.length === 1 ? "laptop" : "laptops"}{term || status ? ` of ${records.length}` : ""}</p>
      {matches.length > 0 && (
        <div className="staff-table-wrap" role="region" tabIndex={0} aria-label="Master laptop inventory">
          <table className="staff-transaction-table">
            <thead><tr><th scope="col">Token</th><th scope="col">Brand / Model</th><th scope="col">Serial number</th><th scope="col">Condition</th><th scope="col">Physical location</th><th scope="col">Status</th><th scope="col">Details</th></tr></thead>
            <tbody>{visible.rows.map((record) => (
              <tr key={record.token}>
                <th scope="row">{record.token}</th>
                <td>{[record.brand, record.fields?.Series, record.model].filter(Boolean).join(" ") || "—"}</td>
                <td>{record.serial || "—"}</td>
                <td>{record.fields?.Condition || "—"}</td>
                <td>{record.location || "—"}</td>
                <td>{record.status || "—"}</td>
                <td>{record.fields ? <OriginalFields fields={record.fields} /> : <span className="muted">Catalogue-linked record</span>}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      <Pagination page={visible.page} pages={visible.pages} link={(page) => url({ token: term, status, masterPage: String(page) }, "master-register")} />
    </section>
  );
}

function OriginalFields({ fields, preview = false }: { fields: SourceFields; preview?: boolean }) {
  const state = preview ? inventoryState(fields) : undefined;
  return (
    <details>
      <summary>View all 23 fields</summary>
      {state && <p>Physical location {state.physicalLocation ?? "—"} · Status {state.status ?? "—"}</p>}
      <dl className="specs master-source-fields">
        {sourceColumns.map((column) => <div key={column}><dt>{column}</dt><dd>{fields[column] || <span className="muted">Blank</span>}</dd></div>)}
      </dl>
    </details>
  );
}

function Pagination({ page, pages, link }: { page: number; pages: number; link: (page: number) => string }) {
  if (pages === 1) return null;
  return (
    <nav className="staff-actions master-pagination" aria-label="Table pages">
      {page > 1 && <Link className="button button-outline" href={link(page - 1)}>Previous page</Link>}
      <span className="muted">Page {page} of {pages}</span>
      {page < pages && <Link className="button button-outline" href={link(page + 1)}>Next page</Link>}
    </nav>
  );
}
