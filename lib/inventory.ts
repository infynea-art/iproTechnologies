import "server-only";
import { cache } from "react";
import { masterRows } from "./workspace-policy.mjs";
import { products, type Product } from "./products";
import { staffDb, transact } from "./staff-db.mjs";
import { storefrontStockSources } from "./storefront-stock";
import { stockFamily } from "./stock-family";

export const locations = ["Warehouse", "Bangalore store", "Chennai store", "Other", "Unassigned"] as const;
export type Location = (typeof locations)[number];
export type Balances = Record<Location, number>;
export const emptyBalances: Balances = { Warehouse: 0, "Bangalore store": 0, "Chennai store": 0, Other: 0, Unassigned: 0 };
export const inventoryCategories = {
  laptops: "Laptops", desktops: "Desktops", monitors: "Monitors", accessories: "Accessories and parts",
} as const;

export type Listing = { product: Product; balances: Balances; published: boolean; version: number };
type InventoryRow = { id: string; product: string; balances: string; published: number; version: number };

function seedInventory() {
  const db = staffDb();
  if (db.prepare("SELECT 1 FROM settings WHERE key = 'inventory-seeded'").get()) return;
  transact(() => {
    const result = db.prepare("INSERT OR IGNORE INTO settings (key) VALUES ('inventory-seeded')").run();
    if (!result.changes) return;
    const insert = db.prepare("INSERT INTO inventory (id, product, published, balances) VALUES (?, ?, 1, ?)");
    for (const product of products) {
      insert.run(product.id, JSON.stringify(product), JSON.stringify({ ...emptyBalances, Unassigned: product.qty }));
    }
  });
}

export function inventoryDb() {
  seedInventory();
  return staffDb();
}

export const storefrontSpecNames=cache(()=>masterRows("Storefront Specification Names").map((row)=>({
  label:String(row.original),heading:String(row.value),active:Boolean(row.active),
})));

function decode(row: InventoryRow): Listing {
  const balances = JSON.parse(row.balances) as Balances;
  const product = JSON.parse(row.product) as Product;
  product.qty = Object.values(balances).reduce((sum, count) => sum + count, 0);
  product.details = [
    ...product.details.filter(({ label }) => label !== "Qty" && label !== "Offer price").map(({label,value})=>{
      const heading=storefrontSpecNames().find((row)=>row.label.toLowerCase()===label.toLowerCase())?.heading;
      return {label,value,displayLabel:heading&&heading.toLowerCase()!==label.toLowerCase()?heading:undefined};
    }),
    { label: "Qty", value: String(product.qty) },
    { label: "Offer price", value: product.price },
  ];
  return { product, balances, published: Boolean(row.published), version: row.version };
}

const listingQuery=`SELECT i.id,coalesce(e.product,i.product) AS product,i.balances,i.published,i.version
  FROM inventory i LEFT JOIN storefront_listing_edits e ON e.product_id=i.id`;

export function listInventory(publishedOnly = false) {
  const db = inventoryDb();
  const rows = (publishedOnly
    ? db.prepare(listingQuery+" WHERE i.published = 1 ORDER BY i.rowid")
    : db.prepare(listingQuery+" ORDER BY i.rowid")).all() as InventoryRow[];
  return rows.map(decode);
}

export function topSellingListing(ids: string[]) {
  if (!ids.length) return undefined;
  return (inventoryDb().prepare(`
    SELECT product_id
    FROM movements JOIN movement_records ON movement_records.movement_id = movements.id
    WHERE movement_type = 'sale' AND product_id IN (${ids.map(() => "?").join(", ")})
    GROUP BY product_id
    HAVING SUM(quantity) > 0
    ORDER BY SUM(quantity) DESC, product_id ASC
    LIMIT 1
  `).get(...ids) as { product_id: string } | undefined)?.product_id;
}

export function getListing(id: string) {
  const row = inventoryDb().prepare(listingQuery+" WHERE i.id = ?").get(id) as InventoryRow | undefined;
  if (row) return decode(row);
}

export function availableBalances({ product, balances }: Listing): Balances {
  if(product.options?.stockSource) {
    const source=storefrontStockSources().get(product.options.stockSource);
    const available={...emptyBalances};
    if(source)for(const location of locations)available[location]=Math.max(0,source.balances[location]??0);
    return available;
  }
  if (!product.options?.trackedAvailability) return balances;
  const available = { ...emptyBalances };
  const rows = inventoryDb().prepare("SELECT location, count(*) AS quantity FROM inventory_units WHERE product_id = ? AND status = 'On hand' GROUP BY location").all(product.id) as { location: Location; quantity: number }[];
  for (const { location, quantity } of rows) if (locations.includes(location)) available[location] = quantity;
  return available;
}

export function availableQuantity(listing: Listing) {
  return Object.values(availableBalances(listing)).reduce((sum, count) => sum + count, 0);
}

export type MovementProduct = Pick<Product, "brand" | "model" | "price" | "condition" | "details">;

export type Movement = {
  id: number; product_id: string; recorded_at: number; quantity: number; source: string | null;
  destination: string | null; reference: string; notes: string; email: string;
  occurred_on: string | null; customer: string | null; phone: string | null;
  sale_amount: number | null; payment_reference: string | null;
  movement_type: string | null; product_snapshot: string | null; token: string | null;
  serial_numbers: string | null; remarks: string | null; final_price: number | null; payment_details: string | null;
  laptop_token: string | null; previous_component: string | null; component_context: string | null;
};

export function movementHistory(ids: string[]) {
  if (!ids.length) return [];
  return inventoryDb().prepare(`
    SELECT movements.id, product_id, recorded_at, quantity, source, destination, reference, notes, email,
      occurred_on, customer, phone, sale_amount, payment_reference,
      movement_type, product_snapshot, movement_records.token, serial_numbers, movement_records.remarks, movement_records.final_price, payment_details,
      laptop_token, previous_component, component_context
    FROM movements JOIN staff ON staff.id = staff_id
    LEFT JOIN movement_details ON movement_details.movement_id = movements.id
    LEFT JOIN movement_records ON movement_records.movement_id = movements.id
    LEFT JOIN movement_components ON movement_components.movement_id = movements.id
    WHERE product_id IN (${ids.map(() => "?").join(", ")})
    ORDER BY movements.id DESC
  `).all(...ids) as Movement[];
}


export type InventoryUnit = {
  token: string; product_id: string; serial: string; location: Location | null; status: string;
  remarks: string; final_price: number | null; sale_between: string; circle_price: number | null; circle_final_price: number | null;
};

export function productSnapshot(product: Product): MovementProduct {
  const { brand, model, price, condition, details } = product;
  return { brand, model, price, condition, details: details.filter(({ label }) => !["Brand", "Condition", "Qty", "Offer price"].includes(label)) };
}

export function isComponent(product: Product) {
  return stockFamily(product) === "components";
}
