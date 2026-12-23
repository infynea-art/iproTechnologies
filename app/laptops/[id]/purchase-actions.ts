"use server";

import { randomUUID } from "node:crypto";
import { emptyBalances } from "@/lib/inventory";
import { storefrontListing } from "@/lib/storefront-catalogue";
import { laptopPurchase } from "@/lib/laptop-purchase";
import { staffDb, transact } from "@/lib/staff-db.mjs";

export type EnquiryState = { message: string; reference?: string };

export async function requestLaptop(id: string, _state: EnquiryState, form: FormData): Promise<EnquiryState> {
  const value = (field: string) => {
    const input = form.get(field);
    return typeof input === "string" ? input.trim() : "";
  };
  const name = value("name");
  const rawPhone = value("phone");
  const phone = rawPhone.replace(/[\s()-]/g, "").replace(/^\+91(?=\d{10}$)/, "");
  const email = value("email");
  const date = value("collection");
  const store = value("store");
  const ram = value("ram");
  const ssd = value("ssd");
  const kind = value("intent");
  if (!name || name.length > 100 || rawPhone.length > 25 || !/^\+?[1-9]\d{9,14}$/.test(phone) ||
      email.length > 254 || (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) ||
      (kind !== "callback" && kind !== "reservation")) return { message: "Enter your name and a valid phone number and email address, if provided." };
  if (date && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date !== new Date(date).toJSON()?.slice(0, 10))) {
    return { message: "Choose a valid collection date." };
  }

  return transact(() => {
    const listing = storefrontListing(id);
    if (!listing?.published || listing.product.category !== "laptops") return { message: "This laptop listing is no longer available." };
    const purchase = laptopPurchase(listing);
    if (kind === "reservation" && purchase.bookingPolicy?.enabled === false) return { message: "Online reservation requests are disabled for this laptop. You can request a callback." };
    const selectedStore = purchase.stores.find(({ stockLocation }) => stockLocation === store);
    if (!selectedStore) return { message: "Choose a preferred store." };
    if (kind === "reservation" && !selectedStore.quantity) return { message: "Stock is no longer confirmed at this store. You can still request a callback." };
    const ramOption = purchase.ramOptions.find(({ capacity, locations }) => capacity === ram && locations.includes(selectedStore.stockLocation));
    const ssdOption = purchase.ssdOptions.find(({ capacity, locations }) => capacity === ssd && locations.includes(selectedStore.stockLocation));
    if ((ram && !ramOption) || (ssd && !ssdOption)) return { message: "An upgrade is no longer available at this store. Refresh to see current options." };
    const configuration = JSON.stringify({ model: purchase.name, ram: ram || purchase.installedRam, ssd: ssd || purchase.installedSsd });
    const total = purchase.basePrice + (ramOption?.extraPrice ?? 0) + (ssdOption?.extraPrice ?? 0);
    if (!Number.isFinite(total) || kind==="reservation"&&purchase.basePrice<=0) return { message: "Ask the store to confirm current pricing." };
    const db = staffDb();
    const recordId=listing.existingId??listing.product.id;
    if(!listing.existingId)db.prepare("INSERT OR IGNORE INTO inventory(id,product,published,balances) VALUES (?,?,0,?)")
      .run(recordId,JSON.stringify(listing.product),JSON.stringify(emptyBalances));
    const now = Date.now();
    const recent = db.prepare("SELECT reference FROM laptop_enquiries WHERE phone = ? AND product_id = ? AND kind = ? AND store = ? AND configuration = ? AND status = 'new' AND created_at >= ? LIMIT 1")
      .get(phone, recordId, kind, store, configuration, now - 15 * 60_000);
    if (recent) return { reference: String(recent.reference), message: "Your request is already with the store." };
    const { count } = db.prepare("SELECT count(*) AS count FROM laptop_enquiries WHERE phone = ? AND created_at >= ?").get(phone, now - 60 * 60_000) as { count: number };
    if (count >= 5) return { message: "You’ve reached the request limit. Please call or message the store for help." };
    const reference = `IPRO-${randomUUID().slice(0, 12).toUpperCase()}`;
    db.prepare("INSERT INTO laptop_enquiries (reference, product_id, created_at, customer, phone, email, kind, store, collection_date, configuration, total) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(reference, recordId, now, name, phone, email, kind, store, date, configuration, Math.round(total * 100));
    return { reference, message: kind === "reservation" ? "Reservation request sent. The store will confirm stock and arrange payment with you." : "Callback requested. The store will contact you about this configuration." };
  });
}
