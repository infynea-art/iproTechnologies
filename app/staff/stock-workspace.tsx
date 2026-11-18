import { randomUUID } from "node:crypto";
import Link from "next/link";
import { locations, movementHistory, type Listing, type Movement, type MovementProduct } from "@/lib/inventory";
import { ActionForm, Submit } from "./action-form";
import { moveStock } from "./actions";
import { StockFilters, TransactionFields } from "./stock-controls";

const names = new Intl.Collator("en-IN", { numeric: true, sensitivity: "base" });
const rupees = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
const timestamp = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });

export function StockWorkspace({ items, brand, model }: { items: Listing[]; brand?: string; model?: string }) {
  const catalog = new Map<string, Map<string, Listing[]>>();
  for (const listing of items) {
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

  return (
    <div className="staff-editor">
      <section className="staff-card">
        <h2>Stock transactions</h2>
        <StockFilters brands={brands} brand={selectedBrand} model={listings ? model ?? "" : ""} />
        {!listings && <p className="muted">{selectedBrand ? "Choose a model to see its stock and transaction history." : "Choose a brand to see its models."}</p>}
      </section>
      {listings && <StockPanel key={JSON.stringify([selectedBrand, model])} listings={listings} title={`${selectedBrand} ${model}`} showVariants />}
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
  const byId = new Map(listings.map((listing) => [listing.product.id, listing.product]));
  const ids = [...byId.keys()];
  const history = movementHistory(ids);
  const total = listings.reduce((sum, { product }) => sum + product.qty, 0);

  return (
    <section className="staff-card">
      <h2>{title}</h2>
      <dl className="staff-balances">
        <div className="stock-total"><dt>Total on hand</dt><dd>{total}</dd></div>
        {locations.map((location) => (
          <div key={location}><dt>{location}</dt><dd>{listings.reduce((sum, { balances }) => sum + balances[location], 0)}</dd></div>
        ))}
      </dl>

      {showVariants && (
        <>
          <h3>Stock by variant</h3>
          <div className="staff-table-wrap" tabIndex={0} role="region" aria-label="Stock by variant">
            <table>
              <thead><tr><th scope="col">Variant</th><th scope="col">Offer price</th>{locations.map((location) => <th scope="col" key={location}>{location}</th>)}<th scope="col">Total</th></tr></thead>
              <tbody>
                {listings.map(({ product, balances }) => (
                  <tr key={product.id}>
                    <th scope="row"><Link href={`/admin?listing=${product.id}`}>{describeVariant(product)}</Link></th>
                    <td>{product.price}</td>
                    {locations.map((location) => <td key={location}>{balances[location]}</td>)}
                    <td>{product.qty}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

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
        <TransactionFields locations={locations} />
        <Submit>Record transaction</Submit>
      </ActionForm>

      <h3>Transaction history <span className="muted">({history.length})</span></h3>
      {history.length ? (
        <div className="staff-table-wrap" tabIndex={0} role="region" aria-label="Transaction history">
          <table className="staff-transaction-table">
            <thead><tr><th scope="col">Date</th><th scope="col">Type</th><th scope="col">Qty</th><th scope="col">From</th><th scope="col">To</th><th scope="col">Customer</th><th scope="col">Sold amount</th><th scope="col">Record</th></tr></thead>
            <tbody>
              {history.map((entry) => <TransactionRow key={entry.id} entry={entry} fallback={byId.get(entry.product_id)} />)}
            </tbody>
          </table>
        </div>
      ) : <p className="muted">No transactions recorded for this selection yet.</p>}
    </section>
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
