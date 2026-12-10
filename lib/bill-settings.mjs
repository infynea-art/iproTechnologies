import { adminSettings,locationSettings } from "./workspace-policy.mjs";
import { staffDb, transact } from "./staff-db.mjs";
import { workspaceSession } from "./admin-workspace.mjs";

export const billFields = [
  ["businessName", "Business name", 150],
  ["gstin", "GSTIN", 40],
  ["address", "Business address override", 500],
  ["email", "Business email", 254],
  ["prefix", "Document number prefix", 12],
  ["notes", "Notes", 1000],
  ["terms", "Terms and conditions", 6000],
  ["taxNote", "Tax or composition note", 500],
  ["bankDetails", "Bank details to print", 1200],
  ["signature", "Signature label", 100],
];

const defaults = {
  businessName: "", gstin: "", address: "", email: "", prefix: "SALE",
  notes: "Thanks for your business.",
  terms: [
    "1) Laptops are covered with a 3-month testing warranty and a 1-year service warranty from the date of purchase.",
    "*Testing warranty: Fully covered replacement, including spares and service.",
    "*Service warranty: Service support only; if any spare parts are consumed, spare charges must be paid by the customer.",
    "2) Warranty covers malfunctioning of the laptop and its spares, including the adapter, provided there is no liquid damage, physical damage, or burnt damage.",
    "3) Goods once sold cannot be returned or exchanged.",
  ].join("\n"),
  taxNote: "",
  bankDetails: "", signature: "Authorized Signature",
};

/** @param {number} [saleId] */
export function billSettings(saleId) {
  const db = staffDb();
  const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?");
  const snapshot = saleId && exists.get("workspace_sale_bill_settings")
    ? db.prepare("SELECT details FROM workspace_sale_bill_settings WHERE sale_id=?").get(saleId) : undefined;
  const active = exists.get("workspace_bill_settings")
    ? db.prepare("SELECT details FROM workspace_bill_settings WHERE id=1").get() : undefined;
  const configured = JSON.parse(String(active?.details ?? "{}"));
  const saved = JSON.parse(String(snapshot?.details ?? "{}"));
  const details = {...defaults,...(snapshot ? saved : configured)};
  for (const key of ["notes","terms","taxNote","bankDetails"]) {
    details[key] = details[key] || (snapshot ? defaults[key] : configured[key] || defaults[key]);
  }
  return details;
}

/** @param {string} session @param {FormData} form */
export function saveBillSettings(session, form) {
  const details = Object.fromEntries(billFields.map(([key]) => [key, String(form.get(String(key)) ?? "").trim()]));
  if (billFields.some(([key, , limit]) => details[key].length > Number(limit)) ||
    (details.prefix && !/^[A-Za-z0-9-]+$/.test(details.prefix)) ||
    (details.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(details.email))) return false;
  return transact(() => {
    const owner = workspaceSession(session);
    if (owner?.role !== "Owner / Super Admin") return false;
    const db = staffDb();
    db.exec(`CREATE TABLE IF NOT EXISTS workspace_bill_settings (
      id INTEGER PRIMARY KEY CHECK(id=1), details TEXT NOT NULL CHECK(json_valid(details)),
      updated_at INTEGER NOT NULL, updated_by INTEGER NOT NULL REFERENCES workspace_users(id)
    )`);
    db.prepare(`INSERT INTO workspace_bill_settings VALUES(1,?,unixepoch(),?)
      ON CONFLICT(id) DO UPDATE SET details=excluded.details,updated_at=excluded.updated_at,updated_by=excluded.updated_by`)
      .run(JSON.stringify(details),owner.id);
    return true;
  });
}

/** @param {number} id @param {string} business */
export function snapshotBillSettings(id, business, location="",saleTerms="") {
  const db = staffDb();
  db.exec(`CREATE TABLE IF NOT EXISTS workspace_sale_bill_settings (
    sale_id INTEGER PRIMARY KEY REFERENCES workspace_sales(id),
    details TEXT NOT NULL CHECK(json_valid(details))
  )`);
  const details=billSettings();
  const identity=adminSettings("business",{});
  const warranty=adminSettings("policies",{});
  const store=locationSettings().find((entry)=>entry.stockName===location);
  const warrantyTerms=Object.keys(warranty).length?[
    `Replacement warranty: ${warranty.replacementMonths} months. Service support: ${warranty.supportMonths} months.`,
    warranty.coverage,warranty.returnEligibility,warranty.replacementEligibility,warranty.repairWarranty,
  ].filter(Boolean).join("\n"):details.terms;
  const captured={...details,businessName:details.businessName||identity.name||business,
    address:store?.details.address||identity.address||details.address,email:identity.email||details.email,
    signature:identity.signature||details.signature,registration:identity.registration||"",contact:store?.details.phone||identity.phone||"",
    website:identity.website||"",logo:identity.logo||"",terms:saleTerms||warrantyTerms,policy:warranty,
    prefix:adminSettings("numbering",{}).sales||details.prefix};
  db.prepare("INSERT INTO workspace_sale_bill_settings VALUES (?,?)").run(id,JSON.stringify(captured));
}
