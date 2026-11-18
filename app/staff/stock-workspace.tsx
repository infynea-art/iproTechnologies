import { randomUUID } from "node:crypto";
import Link from "next/link";
import { inventoryCategories, listUnits, locations, movementHistory, type InventoryUnit, type Listing, type Movement, type MovementProduct } from "@/lib/inventory";
import { ActionForm, Submit } from "./action-form";
import { stockFamily } from "@/lib/stock-family";
import { moveStock, saveUnit } from "./actions";
import { MasterInventory, type MasterQuery } from "./master-inventory";
import { StockFilters, TransactionFields } from "./stock-controls";

const names = new Intl.Collator("en-IN", { numeric: true, sensitivity: "base" });
const rupees = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
const timestamp = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });

const sections = [
  ["in-out", "IN/OUT"], ["pc-all", "PC All"], ["all-details", "All Details"],
  ["transactions", "Transactions"], ["other-pc-all", "Other PC All"],
] as const;

function stockCategory(product: Listing["product"]) {
  return stockFamily(product) === "components"
    ? product.details.find(({ label }) => label === "Category")?.value ?? "RAM & SSD"
    : inventoryCategories[product.category];
}

const otherGroups = [
  ["cpu", "CPU & Accessories"], ["monitors", "Monitors"], ["components", "RAM & SSD"],
] as const;
const entryGroups = [
  ["laptops", "Laptop IN/OUT"], ["other", "Other IN/OUT"], ["components", "RAM & SSD IN/OUT"],
] as const;
const historyGroups = [
  ["lenovo", "Lenovo"], ["dell", "Dell"], ["hp", "HP"], ["apple", "Apple"], ...otherGroups,
] as const;

function stockHref(section: string, group?: string, brand?: string, model?: string) {
  const query = new URLSearchParams({ view: "stock", section });
  if (group) query.set("group", group);
  if (brand) query.set("brand", brand);
  if (model) query.set("model", model);
  return `/admin?${query}`;
}

function inGroup(listing: Listing, group: string) {
  const family = stockFamily(listing.product);
  if (group === "all") return true;
  if (group === "other") return family === "cpu" || family === "monitors";
  if (group === family) return true;
  return family === "laptops" && listing.product.brand.toLowerCase() === group;
}

export function StockWorkspace({ items, brand, model, section, group, staffId, masterQuery }: {
  items: Listing[]; brand?: string; model?: string; section?: string; group?: string; staffId: number; masterQuery: MasterQuery;
}) {
  const activeSection = sections.find(([value]) => value === section)?.[0] ?? "in-out";
  const groups = activeSection === "in-out" ? entryGroups
    : activeSection === "transactions" ? historyGroups
    : activeSection === "other-pc-all" ? otherGroups : [];
  const activeGroup = groups.find(([value]) => value === group)?.[0]
    ?? (activeSection === "in-out" || activeSection === "pc-all" ? "laptops" : "all");
  const eligible = items.filter((listing) => inGroup(listing, activeGroup));
  const catalog = new Map<string, Map<string, Listing[]>>();
  for (const listing of eligible) {
    const { brand, model } = listing.product;
    const models = catalog.get(brand) ?? new Map<string, Listing[]>();
    const variants = models.get(model) ?? [];
    variants.push(listing);
    models.set(model, variants);
    catalog.set(brand, models);
  }
  const brands = [...catalog.entries()].sort(([left], [right]) => names.compare(left, right)).map(([name, models]) => ({
    name,
    models: [...models.keys()].sort(names.compare),
  }));
  const selectedBrand = brand && catalog.has(brand) ? brand : "";
  const listings = selectedBrand && model ? catalog.get(selectedBrand)?.get(model) : undefined;
  const selectedModel = listings ? model ?? "" : "";
  const filtered = listings ?? (selectedBrand ? eligible.filter(({ product }) => product.brand === selectedBrand) : eligible);
  const linked = activeSection === "all-details" && masterQuery.linked === "1";
  const showMaster = activeSection === "all-details" && !linked;
  const href = stockHref(activeSection, activeGroup === "all" ? undefined : activeGroup) + (linked ? "&linked=1" : "");
  const title = listings ? `${selectedBrand} ${selectedModel}` : undefined;
  const activeLabel = sections.find(([value]) => value === activeSection)?.[1];

  return (
    <div className="staff-editor">
      <section className="staff-card">
        <nav className="staff-stock-nav" aria-label="Stock sections">
          {sections.map(([value, label]) => <Link key={value} className={`button ${value === activeSection ? "button-primary" : "button-outline"}`} aria-current={value === activeSection ? "page" : undefined} href={stockHref(value)}>{label}</Link>)}
        </nav>
        <h2>{activeLabel}</h2>
        {!!groups.length && (
          <nav className="staff-stock-nav" aria-label="Stock groups">
            {activeSection !== "in-out" && <Link className={`button ${activeGroup === "all" ? "button-primary" : "button-outline"}`} href={stockHref(activeSection)}>All groups</Link>}
            {groups.map(([value, label]) => <Link key={value} className={`button ${activeGroup === value ? "button-primary" : "button-outline"}`} aria-current={value === activeGroup ? "page" : undefined} href={stockHref(activeSection, value)}>{label}</Link>)}
          </nav>
        )}
        {linked && <Link className="button button-outline" href={stockHref("all-details")}>Back to master inventory</Link>}
        {!showMaster && <StockFilters brands={brands} brand={selectedBrand} model={selectedModel} href={href} />}
        {activeSection === "in-out" && !listings && (
          <p className="muted">{!eligible.length ? "No listings in this group. Create a listing in Inventory first." : "Choose a brand and model to record a transaction."}</p>
        )}
      </section>
      {activeSection === "in-out" && listings && (
        <StockPanel key={href + title} listings={listings} title={title} showVariants />
      )}
      {(activeSection === "pc-all" || activeSection === "other-pc-all") && (
        <section className="staff-card">
          <h2>{title ?? "Stock by model"}</h2>
          <StockBalances listings={filtered} />
          {listings ? <VariantStock listings={listings} /> : (
            <ModelStock listings={filtered} href={href} />
          )}
        </section>
      )}
      {activeSection === "transactions" && (
        <section className="staff-card">
          <h2>{title ?? "Transaction history"}</h2>
          <TransactionHistory listings={filtered} />
        </section>
      )}
      {showMaster && <MasterInventory staffId={staffId} query={masterQuery} />}
      {linked && <UnitRegister key={href + title} listings={filtered} selected={listings} brand={selectedBrand} model={selectedModel} token={masterQuery.token} />}
    </div>
  );
}

function describeVariant(product: MovementProduct) {
  const labels = ["Processor", "RAM", "SSD", "Touch / non touch"];
  const specs = labels.map((label) => product.details.find((entry) => entry.label === label)?.value);
  if (specs[3]) specs[3] = `Touchscreen: ${specs[3]}`;
  return [...specs, product.condition].filter(Boolean).join(" · ") || product.model;
}

export function StockPanel({ listings, title = "Stock and movements", showVariants = false }: {
  listings: Listing[];
  title?: string;
  showVariants?: boolean;
}) {
  const ids = listings.map(({ product }) => product.id);
  const components = listings.every(({ product }) => stockFamily(product) === "components");

  return (
    <section className="staff-card">
      <h2>{title}</h2>
      <StockBalances listings={listings} />
      {showVariants && <VariantStock listings={listings} />}

      <h3>Record a transaction</h3>
      <ActionForm action={moveStock.bind(null, ids)}>
        <input type="hidden" name="request" value={randomUUID()} />
        {listings.length > 1 && (
          <label>Listing variant
            <select name="listing" required defaultValue="">
              <option value="">Choose a variant</option>
              {listings.map(({ product }) => (
                <option value={product.id} key={product.id}>{describeVariant(product)} · {product.price} · {product.qty} on hand</option>
              ))}
            </select>
          </label>
        )}
        <TransactionFields locations={locations} components={components} />
        <Submit>Record transaction</Submit>
      </ActionForm>

      <h3>Transaction history</h3>
      <TransactionHistory listings={listings} />
    </section>
  );
}

function StockBalances({ listings }: { listings: Listing[] }) {
  return (
    <dl className="staff-balances">
      <div className="stock-total"><dt>Total on hand</dt><dd>{listings.reduce((sum, { product }) => sum + product.qty, 0)}</dd></div>
      {locations.map((location) => <div key={location}><dt>{location}</dt><dd>{listings.reduce((sum, { balances }) => sum + balances[location], 0)}</dd></div>)}
    </dl>
  );
}

function VariantStock({ listings }: { listings: Listing[] }) {
  return (
    <div className="staff-table-wrap" tabIndex={0} role="region" aria-label="Stock by variant">
      <table>
        <thead><tr><th scope="col">Variant</th><th scope="col">Stock group</th><th scope="col">Offer price</th>{locations.map((location) => <th scope="col" key={location}>{location}</th>)}<th scope="col">Total</th></tr></thead>
        <tbody>
          {listings.map(({ product, balances }) => (
            <tr key={product.id}>
              <th scope="row">
                <Link href={`/admin?listing=${product.id}`}>{describeVariant(product)}</Link>
                <details className="staff-stock-specs">
                  <summary>Specifications</summary>
                  <dl className="specs">
                    {product.details.filter(({ label }) => !["Brand", "Qty", "Offer price"].includes(label)).map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
                  </dl>
                </details>
              </th>
              <td>{stockCategory(product)}</td><td>{product.price}</td>
              {locations.map((location) => <td key={location}>{balances[location]}</td>)}
              <td>{product.qty}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ModelStock({ listings, href }: { listings: Listing[]; href: string }) {
  const models = new Map<string, Listing[]>();
  for (const listing of listings) {
    const key = JSON.stringify([listing.product.brand, listing.product.model]);
    const group = models.get(key) ?? [];
    group.push(listing);
    models.set(key, group);
  }
  if (!models.size) return <p className="muted">No listings for this selection.</p>;
  return (
    <div className="staff-table-wrap" tabIndex={0} role="region" aria-label="Stock by model">
      <table>
        <thead><tr><th scope="col">Brand</th><th scope="col">Model</th><th scope="col">Stock group</th>{locations.map((location) => <th scope="col" key={location}>{location}</th>)}<th scope="col">Total</th></tr></thead>
        <tbody>
          {[...models.values()].sort((a, b) => names.compare(a[0].product.brand, b[0].product.brand) || names.compare(a[0].product.model, b[0].product.model)).map((group) => {
            const { id, brand, model } = group[0].product;
            const selection = new URLSearchParams({ brand, model });
            return (
              <tr key={id}>
                <td>{brand}</td><th scope="row"><Link href={`${href}&${selection}`}>{model}</Link></th>
                <td>{[...new Set(group.map(({ product }) => stockCategory(product)))].join(", ")}</td>
                {locations.map((location) => <td key={location}>{group.reduce((sum, { balances }) => sum + balances[location], 0)}</td>)}
                <td>{group.reduce((sum, { product }) => sum + product.qty, 0)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function TransactionHistory({ listings }: { listings: Listing[] }) {
  const byId = new Map(listings.map(({ product }) => [product.id, product]));
  const history = movementHistory([...byId.keys()]);
  if (!history.length) return <p className="muted">No transactions recorded for this selection yet.</p>;
  return (
    <div className="staff-table-wrap" tabIndex={0} role="region" aria-label="Transaction history">
      <table className="staff-transaction-table">
        <thead><tr><th scope="col">Date</th><th scope="col">Model</th><th scope="col">Type</th><th scope="col">Qty</th><th scope="col">From</th><th scope="col">To</th><th scope="col">Customer</th><th scope="col">Sold amount</th><th scope="col">Record</th></tr></thead>
        <tbody>{history.map((entry) => <TransactionRow key={entry.id} entry={entry} fallback={byId.get(entry.product_id)} />)}</tbody>
      </table>
    </div>
  );
}

function UnitRegister({ listings, selected, brand, model, token }: {
  listings: Listing[]; selected?: Listing[]; brand: string; model: string; token?: string;
}) {
  const products = new Map(listings.map(({ product }) => [product.id, product]));
  const query = typeof token === "string" ? token.trim().slice(0, 180) : "";
  const units = listUnits([...products.keys()]).filter((unit) => `${unit.token} ${unit.serial}`.toLowerCase().includes(query.toLowerCase()));
  const ids = selected?.map(({ product }) => product.id) ?? [];
  return (
    <section className="staff-card">
      <h2>Token register</h2>
      {!!ids.length ? (
        <details open>
          <summary>Assign a token to an existing unit</summary>
          <ActionForm action={saveUnit.bind(null, ids, null)}>
            <div className="staff-fields">
              {ids.length > 1 && (
                <label>Listing variant<select name="unit listing" required defaultValue="">
                  <option value="">Choose a variant</option>
                  {selected?.map(({ product }) => <option key={product.id} value={product.id}>{describeVariant(product)}</option>)}
                </select></label>
              )}
              <label>Token number<input name="unit token" maxLength={100} required /></label>
              <label>Location<select name="unit location" required defaultValue="">
                <option value="">Choose a location</option>
                {locations.map((location) => <option key={location}>{location}</option>)}
              </select></label>
            </div>
            <UnitFields />
            <Submit>Assign token</Submit>
          </ActionForm>
        </details>
      ) : <p className="muted">Choose a brand and model to assign a token. Assignment uses existing stock at the selected location.</p>}
      <h3>Tracked units</h3>
      <form action="/admin" className="staff-search">
        <input type="hidden" name="view" value="stock" />
        <input type="hidden" name="section" value="all-details" />
        <input type="hidden" name="linked" value="1" />
        {brand && <input type="hidden" name="brand" value={brand} />}
        {model && <input type="hidden" name="model" value={model} />}
        <label>Find a token or serial number<input type="search" name="token" defaultValue={query} maxLength={180} /></label>
        <button className="button button-outline" type="submit">Search</button>
      </form>
      {units.length ? (
        <div className="staff-table-wrap" tabIndex={0} role="region" aria-label="Tracked units">
          <table className="staff-transaction-table">
            <thead><tr><th scope="col">Token</th><th scope="col">Model</th><th scope="col">Variant</th><th scope="col">Serial number</th><th scope="col">Location</th><th scope="col">Status</th><th scope="col">Details</th></tr></thead>
            <tbody>{units.map((unit) => {
              const product = products.get(unit.product_id);
              if (!product) return null;
              return (
                <tr key={unit.token}>
                  <th scope="row">{unit.token}</th><td>{product.brand} {product.model}</td><td>{describeVariant(product)}</td><td>{unit.serial || "—"}</td><td>{unit.location ?? "—"}</td><td>{unit.status}</td>
                  <td><details>
                    <summary>View and edit</summary>
                    <p>Current offer price <strong>{product.price}</strong></p>
                    <dl className="specs">
                      {product.details.filter(({ label }) => !["Brand", "Qty", "Offer price"].includes(label)).map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
                    </dl>
                    <ActionForm action={saveUnit.bind(null, [unit.product_id], unit.token)}>
                      <UnitFields unit={unit} />
                      <Submit>Save unit details</Submit>
                    </ActionForm>
                  </details></td>
                </tr>
              );
            })}</tbody>
          </table>
        </div>
      ) : <p className="muted">No tracked units match this selection.</p>}
    </section>
  );
}

function UnitFields({ unit }: { unit?: InventoryUnit }) {
  return (
    <>
      <div className="staff-fields">
        <label>Serial number<input name="unit serial" maxLength={180} defaultValue={unit?.serial} /></label>
        <label>Final price (₹)<input name="unit final price" type="number" min="0" max="10000000" defaultValue={unit?.final_price ?? undefined} /></label>
        <label>Sale between<input name="sale between" maxLength={180} defaultValue={unit?.sale_between} /></label>
        <label>Circle price (₹)<input name="circle price" type="number" min="0" max="10000000" defaultValue={unit?.circle_price ?? undefined} /></label>
        <label>Circle final price (₹)<input name="circle final price" type="number" min="0" max="10000000" defaultValue={unit?.circle_final_price ?? undefined} /></label>
      </div>
      <label>Remarks<textarea name="unit remarks" maxLength={1000} rows={2} defaultValue={unit?.remarks} /></label>
    </>
  );
}

const transactionTypes: Record<string, string> = {
  sale: "Sale", receive: "Stock in", dispatch: "Stock out", transfer: "Transfer",
};

function TransactionRow({ entry, fallback }: { entry: Movement; fallback?: MovementProduct }) {
  const snapshot = entry.product_snapshot ? JSON.parse(entry.product_snapshot) as MovementProduct : undefined;
  const type = entry.movement_type ?? (!entry.source ? "receive" : entry.destination ? "transfer" : entry.sale_amount === null ? "dispatch" : "sale");
  const product = snapshot ?? fallback;
  const details = [
    ["Token numbers", entry.token],
    ["Serial numbers", entry.serial_numbers],
    ["Related laptop token", entry.laptop_token],
    ["Current or previous component", entry.previous_component],
    ["Replacement, source or destination", entry.component_context],
    ["Offer price at transaction", snapshot?.price],
    ["Final price per unit", entry.final_price === null ? null : rupees.format(entry.final_price)],
    ["Payment details", entry.payment_details],
    ["Payment reference", entry.payment_reference],
    ["Reference", entry.reference],
    ["Remarks", entry.remarks],
    ["Additional notes", entry.notes],
    ["Recorded by", entry.email],
    ["Status", "Recorded"],
  ];

  return (
    <tr>
      <td>{entry.occurred_on || timestamp.format(entry.recorded_at)}</td>
      <td>{product ? `${product.brand} ${product.model}` : "—"}</td>
      <td>{transactionTypes[type] ?? type}</td>
      <td>{entry.quantity}</td>
      <td>{entry.source || "—"}</td>
      <td>{entry.destination || "—"}</td>
      <td>{entry.customer || "—"}{entry.phone && <div className="muted">{entry.phone}</div>}</td>
      <td>{entry.sale_amount === null ? "—" : rupees.format(entry.sale_amount)}</td>
      <td>
        <details>
          <summary>View #{entry.id}</summary>
          {product && (
            <>
              <p><strong>{product.brand} {product.model}</strong></p>
              {!snapshot && <p className="muted">Older record. Specifications shown are from the current listing.</p>}
              <dl className="specs">
                {product.condition && <div><dt>Condition</dt><dd>{product.condition}</dd></div>}
                {product.details.filter(({ label }) => !["Brand", "Condition", "Qty", "Offer price"].includes(label)).map(({ label, value }) => (
                  <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
                ))}
              </dl>
            </>
          )}
          <dl className="specs">
            {details.filter(([, value]) => value).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
          </dl>
        </details>
      </td>
    </tr>
  );
}
