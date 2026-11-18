import Link from "next/link";
import { MasterFilter } from "./master-filter";
import { masterRecords, sourceColumns, type SourceFields } from "@/lib/master-inventory";

const masterPath = "/admin?view=stock&section=all-details";
const pageSize = 25;
const names = new Intl.Collator("en-IN", { numeric: true, sensitivity: "base" });

type SourceColumn = keyof SourceFields;
type FilterName = "status" | "location" | `field${number}`;
type MasterRecord = ReturnType<typeof masterRecords>[number];

export type MasterQuery = Partial<Record<FilterName, string | string[]>> & {
  masterPage?: string;
  token?: string;
};

const mainColumns = ["Variant", "RAM", "SSD", "Graphics", "Condition"] as const satisfies readonly SourceColumn[];
const mainFields = new Set<SourceColumn>(["Token NO.", "Brand", "Series", "Model", ...mainColumns]);
const detailColumns = sourceColumns.filter((column) => !mainFields.has(column));

const commonColumns = new Set<SourceColumn>(["Brand", "Model", "RAM", "SSD", "Condition"]);
const sourceFilters = sourceColumns.map((column, index) => ({
  name: `field${index}` as const, column, label: column === "Location" ? "Original location" : column,
  common: commonColumns.has(column),
}));
const filters = [
  { name: "status", label: "Status", common: true },
  { name: "location", label: "Physical location", common: true },
  ...sourceFilters,
] as const;

function sourceValue(record: MasterRecord, column: SourceColumn) {
  if (record.fields) return record.fields[column];
  if (column === "Token NO.") return record.token;
  if (column === "Serial Number") return record.serial;
  if (column === "Brand") return record.brand ?? "";
  if (column === "Model") return record.model ?? "";
  return record.catalogueDetails.find(({ label }) => label.toLowerCase() === column.toLowerCase())?.value ?? "";
}

function filterValue(record: MasterRecord, filter: (typeof filters)[number]) {
  if ("column" in filter) return sourceValue(record, filter.column);
  return (filter.name === "status" ? record.status : record.location) ?? "";
}

function onPage<T>(items: T[], requested?: string) {
  const pages = Math.max(1, Math.ceil(items.length / pageSize));
  const number = typeof requested === "string" && /^[1-9]\d{0,5}$/.test(requested) ? Number(requested) : 1;
  const page = Math.min(pages, number);
  return { rows: items.slice((page - 1) * pageSize, page * pageSize), page, pages };
}

function url(params: Record<string, string | string[]>, anchor?: string) {
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(params)) {
    for (const item of Array.isArray(value) ? value : [value]) {
      if (item) query.append(name, item);
    }
  }
  return masterPath + (query.size ? `&${query}` : "") + (anchor ? `#${anchor}` : "");
}

export function MasterInventory({ query }: { query: MasterQuery }) {
  const records = masterRecords().sort((a, b) => names.compare(a.token, b.token));
  const term = typeof query.token === "string" ? query.token.trim().slice(0, 180) : "";
  const availableFilters = filters.map((filter) => {
    const values = [...new Set(records.map((record) => filterValue(record, filter)))].sort(names.compare);
    const requested = query[filter.name];
    const chosen = new Set((Array.isArray(requested) ? requested : [requested])
      .filter((value): value is string => Boolean(value))
      .map((value) => value.replace(/^v:/, "")));
    return { filter, values, selected: values.filter((value) => chosen.has(value)) };
  });
  const activeFilters = availableFilters.filter(({ selected }) => selected.length);
  const selections = Object.fromEntries(activeFilters.map(({ filter, selected }) => [filter.name, selected.map((value) => `v:${value}`)]));
  const matches = records.filter((record) => {
    const searchable = [record.token, record.serial, record.brand, record.fields?.Series, record.model].join(" ").toLowerCase();
    return searchable.includes(term.toLowerCase()) && activeFilters.every(({ filter, selected }) => selected.includes(filterValue(record, filter)));
  });
  const visible = onPage(matches, query.masterPage);

  return (
    <section className="staff-card" id="master-register">
      <h2>Master laptop inventory</h2>
      <form action="/admin" className="staff-form master-filters" key={url({ token: term, ...selections })}>
        <input type="hidden" name="view" value="stock" />
        <input type="hidden" name="section" value="all-details" />
        <div className="staff-fields">
          <label>Find a token, serial or model<input type="search" name="token" defaultValue={term} maxLength={180} /></label>
          {availableFilters.filter(({ filter }) => filter.common).map(({ filter, values, selected }) => (
            <MasterFilter key={filter.name} name={filter.name} label={filter.label} values={values} selected={selected} />
          ))}
        </div>
        <details open={activeFilters.some(({ filter }) => !filter.common) || undefined}>
          <summary>More filters</summary>
          <div className="staff-fields">
            {availableFilters.filter(({ filter }) => !filter.common).map(({ filter, values, selected }) => (
              <MasterFilter key={filter.name} name={filter.name} label={filter.label} values={values} selected={selected} />
            ))}
          </div>
        </details>
        <div className="staff-actions">
          <button type="submit" className="button button-primary">Apply filters</button>
          <a href={masterPath} className="button button-outline">Clear filters</a>
        </div>
      </form>
      <p className="section-copy">{matches.length} {matches.length === 1 ? "laptop" : "laptops"}{term || activeFilters.length ? ` of ${records.length}` : ""}</p>
      {matches.length > 0 && (
        <div className="staff-table-wrap" role="region" tabIndex={0} aria-label="Master laptop inventory">
          <table className="staff-transaction-table">
            <thead>
              <tr>
                <th scope="col">Token</th>
                <th scope="col">Brand / Model</th>
                {mainColumns.map((column) => <th key={column} scope="col">{column}</th>)}
                <th scope="col">Physical location</th>
                <th scope="col">Details</th>
              </tr>
            </thead>
            <tbody>{visible.rows.map((record) => (
              <tr key={record.token}>
                <th scope="row">{record.token}</th>
                <td>{[record.brand, record.fields?.Series, record.model].filter(Boolean).join(" ") || "—"}</td>
                {mainColumns.map((column) => <td key={column}>{sourceValue(record, column) || "—"}</td>)}
                <td>{record.location || "—"}</td>
                <td><RecordDetails record={record} /></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      <Pagination page={visible.page} pages={visible.pages} link={(page) => url({ token: term, ...selections, masterPage: String(page) }, "master-register")} />
    </section>
  );
}

function RecordDetails({ record }: { record: MasterRecord }) {
  const details = detailColumns.map((column) => [column, sourceValue(record, column)] as const);
  return (
    <details>
      <summary>View details</summary>
      <dl className="specs master-source-fields">
        <div><dt>Status</dt><dd>{record.status || "—"}</dd></div>
        {details.map(([column, value]) => <div key={column}><dt>{column}</dt><dd>{value || <span className="muted">Blank</span>}</dd></div>)}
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
