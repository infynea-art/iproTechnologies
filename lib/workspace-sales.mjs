import { cardSwipeCharge,isSwipeReceivingAccount } from "./card-swipe-charge.mjs";
import { assignedPriceFields,laptopPriceKey,modelPrices } from "./model-prices.mjs";
import { saleComponentKinds,replacementReturnStock, salePartSpecifications, saleItemsWithComponentCharges } from "./sale-component-changes.mjs";
import { customerReferenceLabel } from "./customer-reference.mjs";
import { canStartWorkspaceOperation,canConfirmWorkspaceOperation,canUseLocation,hasWorkspacePermission,accountAvailableTo,administrativeAudit,assignDocumentReference,masterOptions,paymentAccountScope,savePaymentAccountScope,transactionLocationsFor } from "./workspace-policy.mjs";
import { componentCapacity, installedCapacity, knownComponentCapacity, laptopPartCompatible, ramGeneration } from "./component-capacity.mjs";
import { createHash, randomUUID } from "node:crypto";
import { snapshotBillSettings } from "./bill-settings.mjs";
import { workspaceSession } from "./admin-workspace.mjs";
import { receiptLocations } from "./laptop-receipts.mjs";
import { quantityProducts } from "./quantity-receipts.mjs";
import { permanentDeletionScope, staffDb, transact } from "./staff-db.mjs";
import { validDraftId } from "./stock-drafts.mjs";

export const saleLocations = receiptLocations;
export const configurablePaymentMethods = ["Bank Accounts", "Current Account", "Card", "Other"];
export const paymentMethods = ["Cash", ...configurablePaymentMethods];
const fixedCashAccounts = saleLocations.map((location, index) => ({ id: -index - 1, location, name: "Cash", method: "Cash" }));
export const bargainingCategories = ["Neutral", "Green", "Green+", "Red", "Red++"];
export const customerReferences = ["Google", "Google Maps", "Instagram", "Facebook", "WhatsApp", "YouTube", "OLX", "Website", "Walk-In", "Friend Referral", "Existing Customer", "Corporate", "Other"];

const locationAliases = { Warehouse: ["Warehouse"], "Bangalore store": ["Bangalore store", "BLR Store"], "Chennai store": ["Chennai store", "Chennai Store"] };

/** @param {string} name */
export function saleTableExists(name) {
  return Boolean(staffDb().prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name));
}

function nextSaleId() {
  const highest = Number(staffDb().prepare("SELECT coalesce(max(id),0) AS highest FROM workspace_sales").get()?.highest);
  return Math.max(highest,permanentDeletionScope("sale").highest())+1;
}

const saleHasSalesperson = () => staffDb().prepare("PRAGMA table_info(workspace_sales)").all()
  .some((column)=>column.name==="salesperson");

function ensureSaleSalesperson() {
  if(!saleHasSalesperson())staffDb().exec("ALTER TABLE workspace_sales ADD COLUMN salesperson TEXT");
}

// Sale display queries join workspace_sales as s and workspace_users as u.
export function saleSalespersonSql() {
  return saleHasSalesperson() ? "COALESCE(NULLIF(s.salesperson,''),u.name)" : "u.name";
}

function initializeSales() {
  const db = staffDb();
  db.exec(`
    CREATE TABLE IF NOT EXISTS workspace_payment_accounts (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE, method TEXT NOT NULL,
      location TEXT NOT NULL, UNIQUE(name, method, location)
    );
    CREATE TABLE IF NOT EXISTS workspace_customers (
      id INTEGER PRIMARY KEY, phone TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
      location TEXT NOT NULL, email TEXT NOT NULL, bargaining TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS workspace_sales (
      id INTEGER PRIMARY KEY, request_id TEXT UNIQUE NOT NULL, sold_on TEXT NOT NULL, posted_at INTEGER NOT NULL,
      location TEXT NOT NULL, seller_id INTEGER NOT NULL REFERENCES workspace_users(id),
      customer_id INTEGER NOT NULL REFERENCES workspace_customers(id),
      customer_snapshot TEXT NOT NULL CHECK(json_valid(customer_snapshot)),
      subtotal INTEGER NOT NULL, discount INTEGER NOT NULL, total INTEGER NOT NULL,
      received INTEGER NOT NULL, outstanding INTEGER NOT NULL, expected_on TEXT, outstanding_reason TEXT,
      card_swipe_charge INTEGER NOT NULL DEFAULT 0 CHECK(card_swipe_charge>=0),
      CHECK(total = subtotal - discount AND outstanding = total - received AND received >= 0 AND outstanding >= 0)
    );
    CREATE TABLE IF NOT EXISTS workspace_sale_lines (
      sale_id INTEGER NOT NULL REFERENCES workspace_sales(id), line INTEGER NOT NULL,
      kind TEXT NOT NULL CHECK(kind IN ('laptop','quantity')), stock_id TEXT NOT NULL, category TEXT NOT NULL,
      quantity INTEGER NOT NULL CHECK(quantity > 0), unit_price INTEGER NOT NULL CHECK(unit_price > 0),
      snapshot TEXT NOT NULL CHECK(json_valid(snapshot)), PRIMARY KEY(sale_id,line)
    );
    CREATE INDEX IF NOT EXISTS workspace_sale_stock ON workspace_sale_lines(kind,stock_id);
    CREATE TABLE IF NOT EXISTS workspace_sale_payments (
      sale_id INTEGER NOT NULL REFERENCES workspace_sales(id), line INTEGER NOT NULL,
      account_id INTEGER NOT NULL REFERENCES workspace_payment_accounts(id),
      method TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount > 0),
      received_on TEXT NOT NULL, reference TEXT NOT NULL, remarks TEXT NOT NULL,
      received_by INTEGER NOT NULL REFERENCES workspace_users(id), PRIMARY KEY(sale_id,line)
    );
    CREATE TABLE IF NOT EXISTS workspace_sale_payment_deletions (
      sale_id INTEGER NOT NULL, line INTEGER NOT NULL, reason TEXT NOT NULL,
      deleted_at INTEGER NOT NULL, deleted_by INTEGER NOT NULL REFERENCES workspace_users(id),
      PRIMARY KEY(sale_id,line), FOREIGN KEY(sale_id,line) REFERENCES workspace_sale_payments(sale_id,line)
    );
    CREATE TABLE IF NOT EXISTS workspace_sale_voids (
      sale_id INTEGER PRIMARY KEY REFERENCES workspace_sales(id), mode TEXT NOT NULL CHECK(mode IN ('deleted','draft')),
      reason TEXT NOT NULL, voided_at INTEGER NOT NULL, voided_by INTEGER NOT NULL REFERENCES workspace_users(id), draft_id TEXT
    );
    CREATE TABLE IF NOT EXISTS workspace_sale_payment_account_names (
      sale_id INTEGER NOT NULL, line INTEGER NOT NULL, name TEXT NOT NULL,
      PRIMARY KEY(sale_id,line),
      FOREIGN KEY(sale_id,line) REFERENCES workspace_sale_payments(sale_id,line)
    );
  `);
  if(!db.prepare("SELECT 1 FROM pragma_table_info('workspace_sales') WHERE name='card_swipe_charge'").get())
    db.exec("ALTER TABLE workspace_sales ADD COLUMN card_swipe_charge INTEGER NOT NULL DEFAULT 0 CHECK(card_swipe_charge>=0)");
  const insertCash = db.prepare(`
    INSERT OR IGNORE INTO workspace_payment_accounts (id,name,method,location)
    SELECT ?,?,?,? WHERE NOT EXISTS (
      SELECT 1 FROM workspace_payment_accounts WHERE method='Cash' AND location=? AND lower(trim(name)) NOT IN ('petty cash','shashank account')
    )
  `);
  for (const cash of fixedCashAccounts) insertCash.run(cash.id,cash.name,cash.method,cash.location,cash.location);
}

/** @param {string} method */
export function paymentMethodLabel(method) {
  return ["UPI", "Bank Transfer"].includes(method) ? "Bank Accounts" : method;
}

const requestedAccounts = [
  "Jithin Account","Pixel Current Account","iPro Current Account","Dhinesh Account","Imam Account",
  "Subhash Account","Vignesh Account","Sandeep Account","Vasanth Account","Lavanya Mom SBI Account",
  "Arjun Grandma KVB Account","Hassan For Carry Account","Hassan For DhIrams Account",
  "Mohammed For Carry Account","Mohammed For DhIrams Account","Arjun Dad Account","Arjun SBI Account","Other","Swipe",
];
const excludedAccount = (/** @type {string} */ name) => ["petty cash","shashank account"].includes(name.trim().toLowerCase());

export function provisionPaymentAccounts() {
  if(saleTableExists("workspace_payment_account_catalog")&&staffDb().prepare("SELECT count(*) AS n FROM workspace_payment_account_catalog").get()?.n===requestedAccounts.length)return;
  transact(()=>{
    initializeSales();
    const db=staffDb();
    db.exec(`CREATE TABLE IF NOT EXISTS workspace_payment_account_catalog (
      original_name TEXT PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES workspace_payment_accounts(id)
    )`);
    const registered=db.prepare("SELECT 1 FROM workspace_payment_account_catalog WHERE original_name=?");
    const existing=db.prepare("SELECT id FROM workspace_payment_accounts WHERE lower(trim(name))=lower(?) AND (?<>'Other' OR method='Other' AND location='') AND (?<>'Swipe' OR method='Card') ORDER BY id LIMIT 1");
    const create=db.prepare(`INSERT INTO workspace_payment_accounts (id,name,method,location)
      SELECT coalesce(max(id),0)+1,?,? ,'' FROM workspace_payment_accounts WHERE id>0 RETURNING id`);
    const register=db.prepare("INSERT INTO workspace_payment_account_catalog VALUES (?,?)");
    for(const name of requestedAccounts) {
      if(registered.get(name))continue;
      const account=existing.get(name,name,name)??create.get(name,name==="Swipe"?"Card":name==="Other"?"Other":name.includes("Current Account")?"Current Account":"Bank Accounts");
      register.run(name,account?.id);
    }
  });
}

/** @param {boolean} [includeInactive] */
export function salePaymentAccounts(includeInactive=false) {
  const saved = !saleTableExists("workspace_payment_accounts") ? [] : /** @type {{id: number,name: string,method: string,location: string}[]} */ (
    staffDb().prepare("SELECT id,name,method,location FROM workspace_payment_accounts ORDER BY id").all()
  );
  const inactive=new Set(saleTableExists("workspace_payment_account_inactive")?
    staffDb().prepare("SELECT account_id FROM workspace_payment_account_inactive").all().map((row)=>Number(row.account_id)):[]);
  const shared=new Set(saleTableExists("workspace_payment_account_catalog")?
    staffDb().prepare("SELECT account_id FROM workspace_payment_account_catalog").all().map((row)=>Number(row.account_id)):[]);
  const tills=fixedCashAccounts.map((cash)=>saved.find((account)=>account.method==="Cash"&&account.location===cash.location&&!excludedAccount(account.name))??cash);
  const accounts=[...tills,...saved.filter((account)=>!tills.some(({id})=>id===account.id))];
  return accounts.map((account)=>({
    ...account,
    location:account.location.trim(),
    method:paymentMethodLabel(account.method),
    requiresRemarks:account.method==="Other" && account.name.trim().toLowerCase()==="other",
    shared:shared.has(account.id)||!account.location.trim(),
    allowedLocations:paymentAccountScope(account.id).locations,
    active:!inactive.has(account.id)&&!excludedAccount(account.name),
  })).filter((account)=>includeInactive||account.active);
}

/** @param {{id:number;location:string;shared?:boolean}} account @param {string} location */
export function paymentAccountAt(account,location) {
  return accountAvailableTo(account,location);
}

/** @param {string} session @param {number} id @param {boolean} active */
export function setSalePaymentAccountActive(session,id,active) {
  return transact(()=>{
    if(workspaceSession(session)?.role!=="Owner / Super Admin")return false;
    initializeSales();
    const db=staffDb();
    const account=db.prepare("SELECT name,method FROM workspace_payment_accounts WHERE id=?").get(id);
    if(!account||account.method==="Cash"||(active&&excludedAccount(String(account.name))))return false;
    db.exec("CREATE TABLE IF NOT EXISTS workspace_payment_account_inactive (account_id INTEGER PRIMARY KEY REFERENCES workspace_payment_accounts(id))");
    if(active)db.prepare("DELETE FROM workspace_payment_account_inactive WHERE account_id=?").run(id);
    else db.prepare("INSERT OR IGNORE INTO workspace_payment_account_inactive VALUES (?)").run(id);
    return true;
  });
}

/** @param {string} session @param {FormData} form */
export function saveSalePaymentAccount(session, form) {
  const name = String(form.get("name") ?? "").trim();
  const method = String(form.get("method") ?? "");
  const location = String(form.get("location") ?? "");
  const id = Number(form.get("id") ?? 0);
  if (!name || excludedAccount(name) || name.length > 100 || !masterOptions("Payment Methods",paymentMethods).filter((value)=>value!=="Cash").includes(method) ||
    (location!==""&&!transactionLocationsFor("sales",saleLocations).includes(location)) || !Number.isSafeInteger(id) || id < 0) return false;
  return transact(() => {
    const user = workspaceSession(session);
    if (user?.role !== "Owner / Super Admin") return false;
    initializeSales();
    const db = staffDb();
    if (db.prepare("SELECT 1 FROM workspace_payment_accounts WHERE id<>? AND lower(trim(name))=lower(?)").get(id,name)) return false;
    if (!id) {
      const newId=Number(db.prepare("SELECT coalesce(max(id),0)+1 AS id FROM workspace_payment_accounts WHERE id>0").get()?.id);
      if(!savePaymentAccountScope(user.id,newId,form))return false;
      db.prepare("INSERT INTO workspace_payment_accounts (id,name,method,location) VALUES (?,?,?,?)").run(newId,name,method,location);
      administrativeAudit(user.id,"Payment Accounts","Add account",String(newId),null,{name,method,location});
      return true;
    }
    const previous = db.prepare("SELECT name,method,location FROM workspace_payment_accounts WHERE id=?").get(id);
    if (!previous || previous.method === "Cash") return false;
    if (db.prepare("SELECT 1 FROM workspace_payment_accounts WHERE id<>? AND name=? AND method=? AND location=?").get(id,name,method,location)) return false;
    if(!savePaymentAccountScope(user.id,id,form))return false;
    db.prepare(`
      INSERT OR IGNORE INTO workspace_sale_payment_account_names (sale_id,line,name)
      SELECT sale_id,line,? FROM workspace_sale_payments WHERE account_id=?
    `).run(previous.name,id);
    db.prepare("UPDATE workspace_payment_accounts SET name=?,method=?,location=? WHERE id=?").run(name,method,location,id);
    administrativeAudit(user.id,"Payment Accounts","Edit account",String(id),previous,{name,method,location});
    return true;
  });
}

/** @param {string} location */
export function saleLocationsFor(actor) {
  return transactionLocationsFor("sales",saleLocations).filter(site=>canUseLocation(actor,site));
}

export function saleAccountsFor(actor,locations=saleLocationsFor(actor)) {
  return salePaymentAccounts().filter(account=>locations.some(location=>accountAvailableTo(account,location,actor)));
}

/** @param {number} actorId @param {string} location */
export function recentSaleReceivingAccounts(actorId,location) {
  if(!saleTableExists("workspace_sale_payments"))return [];
  return staffDb().prepare(`
    SELECT p.account_id FROM workspace_sale_payments p
    JOIN workspace_sales s ON s.id=p.sale_id
    WHERE p.received_by=? AND s.location=?
    ${saleTableExists("workspace_sale_voids") ? "AND NOT EXISTS (SELECT 1 FROM workspace_sale_voids v WHERE v.sale_id=p.sale_id)" : ""}
    ${saleTableExists("workspace_sale_payment_deletions") ? "AND NOT EXISTS (SELECT 1 FROM workspace_sale_payment_deletions d WHERE d.sale_id=p.sale_id AND d.line=p.line)" : ""}
    GROUP BY p.account_id ORDER BY max(p.rowid) DESC
  `).all(actorId,location).map(row=>Number(row.account_id));
}

export function canViewSaleDocument(actor,sale) {
  return hasWorkspacePermission(actor,"Sales","View")&&canUseLocation(actor,sale.location)&&
    (actor.id===sale.seller_id||hasWorkspacePermission(actor,"Sensitive","Customer Information")&&
      hasWorkspacePermission(actor,"Sensitive","Finance & Account Balances"));
}

export function eligibleSaleLaptops(location,withModelPrices=true) {
  const aliases = locationAliases[/** @type {keyof typeof locationAliases} */ (location)]??(transactionLocationsFor("sales",saleLocations).includes(location)?[location]:undefined);
  if (!aliases) return [];
  const rows = /** @type {{token: string, serial: string, location: string, product_id: string|null, final_price:number|null, source_fields: string|null}[]} */ (
    staffDb().prepare(`
      SELECT token, serial, location, product_id,final_price, source_fields FROM inventory_units
      WHERE status='On hand' AND lower(location) IN (${aliases.map(() => "lower(?)").join(",")})
        AND json_extract(source_fields,'$.Condition') IN ('Excellent','Good','Fair')
      ORDER BY CAST(token AS INTEGER), token
    `).all(...aliases)
  );
  const pricing=withModelPrices?modelPrices():new Map();
  return rows.map(({source_fields,...row})=>{
    const fields=/** @type {Record<string,string|null>} */ (JSON.parse(source_fields ?? "{}"));
    if(!withModelPrices)return {...row,fields};
    const shared=pricing.get(laptopPriceKey(fields));
    return {...row,final_price:shared?.final!=null?(shared.final?Number(shared.final):null):row.final_price,
      fields:{...fields,"Offer Price":fields["Offer Price"] || fields["Offer price"] || "",
        "Final Price":row.final_price==null?fields["Final Price"]:String(row.final_price),...assignedPriceFields(shared)}};
  });
}

/** @param {unknown} input */
function money(input) {
  const value = String(input ?? "").trim();
  if (!/^\d{1,8}(?:\.\d{1,2})?$/.test(value)) return undefined;
  const [whole, decimal = ""] = value.split(".");
  return Number(whole) * 100 + Number(decimal.padEnd(2, "0"));
}

const saleDay = new Intl.DateTimeFormat("sv-SE", {timeZone:"Asia/Kolkata"});
export const saleToday = () => saleDay.format(new Date());

/** @param {unknown} value */
function validDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

/** @param {unknown} value @param {number} limit */
function text(value, limit) {
  return typeof value === "string" && value.trim().length <= limit ? value.trim() : "";
}

/** @param {unknown} value */
function customerPhone(value) {
  const phone = text(value, 30).replace(/[ ()-]/g, "");
  if (!/^\+?\d{10,15}$/.test(phone)) return "";
  return phone.startsWith("+91") && phone.length === 13 ? phone.slice(3) : phone.replace(/^\+/, "");
}

/** @typedef {{kind: string, id: string, quantity: number, price: string, installedOn?:string, compatibilityVerified?:boolean,componentChanges?:Partial<Record<string,import("./sale-component-changes.mjs").SaleComponentChange>>}} CartLine */
/** @typedef {{account: number, method: string, amount: string, date: string, remarks?: string}} Payment */
/** @typedef {{request: string,date: string,location: string,items: CartLine[],payments: Payment[], customer: {name: string, phone: string,category?:string,noContact?: boolean,location?: string,email?: string,reference: string,otherReference?: string,bargaining?: string,remarks?: string}, expectedDate?: string, outstandingReason?: string, warrantyTerms?:string,salesperson?:string}} SaleInput */

function ensureSaleCorrections() {
  const db=staffDb();
  db.exec(`CREATE TABLE IF NOT EXISTS workspace_sale_corrections (
      id INTEGER PRIMARY KEY, sale_id INTEGER NOT NULL REFERENCES workspace_sales(id),
      corrected_by INTEGER NOT NULL REFERENCES workspace_users(id), corrected_at INTEGER NOT NULL,
      reason TEXT NOT NULL, previous TEXT NOT NULL CHECK(json_valid(previous)),
      updated TEXT NOT NULL CHECK(json_valid(updated))
    );
    CREATE INDEX IF NOT EXISTS workspace_sale_correction_history ON workspace_sale_corrections(sale_id,id);
    `);
}

/** @param {NonNullable<ReturnType<typeof workspaceSession>>} actor @param {number} id */
export function fullSaleEdit(actor,id) {
  if(!hasWorkspacePermission(actor,"Sales","Edit")||!saleTableExists("workspace_sales"))return;
  const db=staffDb();
  const sale=db.prepare(`SELECT s.*,${saleSalespersonSql()} AS displayed_salesperson FROM workspace_sales s
    JOIN workspace_users u ON u.id=s.seller_id WHERE s.id=?`).get(id);
  if(!sale||!canViewSaleDocument(actor,sale)||!saleLocationsFor(actor).includes(sale.location)||saleVoid(id)||String(sale.request_id).startsWith("import-"))return;
  const lines=saleLines(id);
  const review=saleReversalReview(id);
  if(!review)return;
  const blockers=[...review.blockers];
  const availableAccounts=new Set(saleAccountsFor(actor,[sale.location]).map(account=>account.id));
  if(review.payments.some(payment=>!availableAccounts.has(payment.account_id)))
    blockers.push("Access to the existing receiving accounts is required to edit this sale.");
  if(["workspace_sale_balance_requests","workspace_sale_payment_corrections","workspace_sale_payment_deletions","workspace_b2b_sales"].some(table=>
    saleTableExists(table)&&db.prepare(`SELECT 1 FROM ${table} WHERE ${table==="workspace_b2b_sales"?"sale":"sale_id"}=? LIMIT 1`).get(id))){
    blockers.push("This sale has linked payment activity or B2B pricing. Use the individual correction options for that record.");
  }
  const customer=JSON.parse(String(sale.customer_snapshot));
  const reference=customerReferenceLabel(String(customer.reference ?? ""));
  const knownReference=masterOptions("Customer References",customerReferences).includes(reference);
  const initial={
    date:String(sale.sold_on),location:String(sale.location),salesperson:String(sale.displayed_salesperson),
    expectedDate:String(sale.expected_on ?? sale.sold_on),outstandingReason:String(sale.outstanding_reason ?? ""),
    customer:{...customer,phone:customer.phone || "__none__",reference:!reference?"__none__":knownReference?reference:"Other",
      otherReference:!knownReference?reference:""},
    items:lines.flatMap(line=>{
      const snapshot=JSON.parse(line.snapshot);
      if(snapshot.componentChange)return [];
      return [{kind:line.kind,id:line.stock_id,quantity:line.quantity,price:(line.unit_price/100).toFixed(2),
        installedOn:snapshot.installedOn,compatibilityVerified:Boolean(snapshot.installedOn),componentChanges:snapshot.componentChanges}];
    }),
    payments:review.payments.map(payment=>({key:payment.line,originalLine:payment.line,account:payment.account_id,method:payment.method,
      amount:(payment.amount/100).toFixed(2),date:payment.received_on,remarks:payment.remarks})),
  };
  const pricing=modelPrices();
  const laptops=review.units.flatMap(unit=>{
    const laptop=db.prepare("SELECT token,serial,source_fields,final_price FROM inventory_units WHERE token=?").get(unit.token);
    if(!laptop)return [];
    const fields={...JSON.parse(String(laptop.source_fields ?? "{}")),...unit.preInstall};
    const price=pricing.get(laptopPriceKey(fields));
    return [{...laptop,token:String(laptop.token),serial:String(laptop.serial ?? ""),
      final_price:price?.final!=null?(price.final?Number(price.final):null):laptop.final_price,
      fields:{...fields,"Final Price":laptop.final_price==null?fields["Final Price"]:String(laptop.final_price),...assignedPriceFields(price)}}];
  });
  return {id,version:review.version,blockers,initial,lines,sale,review,laptops};
}

/** @param {string} session @param {SaleInput} input @param {(id:number,replayed:boolean)=>void} [afterSale] @param {{id:number,version:string,reason:string}} [correction] */
export function postWorkspaceSale(session, input, afterSale, correction) {
  if (!input || !validDraftId(input.request ?? "") || !transactionLocationsFor("sales",saleLocations).includes(input.location) ||
      !validDate(input.date) || !Array.isArray(input.items) || input.items.length < 1 || input.items.length > 75 ||
      !Array.isArray(input.payments) || input.payments.length > 30 || !input.customer) return { error: "Check the sale date, location and items." };

  const none = "__none__";
  const noContact = input.customer.phone === none || (input.customer.noContact === true && !input.customer.phone);
  const missingName = input.customer.name === none;
  const name = missingName ? "Customer details unavailable" : text(input.customer.name, 150);
  const phone = !noContact && /^[0-9]{10}$/.test(text(input.customer.phone, 10)) ? input.customer.phone.trim() : "";
  const email = input.customer.email === none ? "" : text(input.customer.email, 254);
  const reference = input.customer.reference === none ? "" : input.customer.reference === "Other"
    ? (input.customer.otherReference === none ? "Other" : text(input.customer.otherReference, 100))
    : customerReferenceLabel(String(input.customer.reference??""));
  const bargaining = input.customer.bargaining === none ? "" : input.customer.bargaining ?? "";
  const validReference = input.customer.reference === none || (masterOptions("Customer References",customerReferences).includes(customerReferenceLabel(String(input.customer.reference??""))) && Boolean(reference));
  if (!name || (!noContact && !phone) ||
      (input.customer.email && input.customer.email !== none && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) ||
      !validReference || (bargaining && !masterOptions("Bargaining Categories",bargainingCategories).includes(bargaining))) {
    return { error: "Check the customer details. Select None for missing information or enter a 10-digit contact number." };
  }
  class SaleCorrectionError extends Error {}
  try {
    return transact(() => {
      const db=staffDb();
      const actor=workspaceSession(session);
      const edit=correction&&actor?fullSaleEdit(actor,correction.id):undefined;
      if(correction&&(!edit||edit.version!==correction.version||!text(correction.reason,500)||input.location!==edit.initial.location))
        return {error:"The sale changed or is unavailable for editing. Reload the sale before saving."};
      if(edit?.blockers.length)return {error:edit.blockers[0]};
      if(edit){
        initializeSales();
        db.prepare("DELETE FROM workspace_sale_payment_account_names WHERE sale_id=?").run(edit.id);
        db.prepare("DELETE FROM workspace_sale_payments WHERE sale_id=?").run(edit.id);
        db.prepare("DELETE FROM workspace_sale_lines WHERE sale_id=?").run(edit.id);
        restoreSaleLaptops(edit.review.units);
      }
      const replayed = afterSale && saleTableExists("workspace_sales") &&
        Boolean(db.prepare("SELECT 1 FROM workspace_sales WHERE request_id=?").get(input.request));
      const result = writeWorkspaceSale(session, input, {
        name, phone, email, category:["Retail","Company customer","B2B Dealer","B2B Company"].includes(input.customer.category)?input.customer.category:undefined, location: input.customer.location === none ? "" : text(input.customer.location, 150),
        reference: reference || "", bargaining, remarks: input.customer.remarks === none ? "" : text(input.customer.remarks, 2000),
      }, missingName, undefined, edit);
      if(edit&&correction){
        if(result.id!==edit.id)throw new SaleCorrectionError(result.error || "The sale correction could not be saved.");
        const after=db.prepare("SELECT * FROM workspace_sales WHERE id=?").get(result.id);
        ensureSaleCorrections();
        const before={date:edit.sale.sold_on,salesperson:edit.sale.displayed_salesperson,customer:JSON.parse(String(edit.sale.customer_snapshot)),
          expectedDate:edit.sale.expected_on,outstandingReason:edit.sale.outstanding_reason,items:edit.lines,payments:edit.review.payments};
        const updated={date:after.sold_on,salesperson:after.salesperson,customer:JSON.parse(String(after.customer_snapshot)),
          expectedDate:after.expected_on,outstandingReason:after.outstanding_reason,items:saleLines(result.id),payments:salePayments(result.id)};
        db.prepare("INSERT INTO workspace_sale_corrections (sale_id,corrected_by,corrected_at,reason,previous,updated) VALUES (?,?,unixepoch(),?,?,?)")
          .run(result.id,actor.id,correction.reason.trim(),JSON.stringify(before),JSON.stringify(updated));
        administrativeAudit(actor.id,"Sales","Edit sale",String(result.id),
          {sale:edit.sale,items:edit.lines,payments:edit.review.payments},
          {sale:after,items:saleLines(result.id),payments:salePayments(result.id)},correction.reason.trim());
      }
      if (result.id && afterSale) afterSale(result.id,Boolean(replayed));
      return result;
    });
  } catch(error) {
    if(error instanceof SaleCorrectionError)return {error:error.message};
    throw error;
  }
}

/**
 * @param {string} session @param {Pick<SaleInput,"request"|"date"|"location"|"items"|"payments"|"expectedDate"|"outstandingReason"|"warrantyTerms"|"salesperson">} input
 * @param {{name: string, phone: string, email: string, category?:string, location: string, reference: string, bargaining: string, remarks: string}} customer
 * @param {boolean} missingName
 * @param {{customerId: number, credit: number, account?: number, reference: string, upgrades: Record<string,string>}} [exchange]
 */
function writeWorkspaceSale(session, input, customer, missingName, exchange, edit) {
  const db = staffDb();
  const owner = workspaceSession(session);
  if (!owner||(!edit&&!canConfirmWorkspaceOperation(owner,"Sales"))||!saleLocationsFor(owner).includes(input.location))
    return {error:"Sale access is required at this selling location."};
  initializeSales();
  if(!edit){
    if (permanentDeletionScope("sale").hasRequest(input.request)) return {error:"This sale was permanently deleted."};
    const existing = db.prepare("SELECT id FROM workspace_sales WHERE request_id=? AND seller_id=?").get(input.request, owner.id);
    if (existing) return { id: Number(existing.id) };
    if (db.prepare("SELECT 1 FROM workspace_sales WHERE request_id=?").get(input.request)) return { error: "Start a new sale before confirming." };
  }

  const salesperson = text(input.salesperson,150);
  if(input.salesperson!==undefined&&!salesperson)return {error:"Enter a salesperson name of up to 150 characters."};
  ensureSaleSalesperson();
  const laptops = new Map(eligibleSaleLaptops(input.location,false).map((item) => [item.token.toLowerCase(), item]));
  const products = new Map(quantityProducts().map((item) => [item.id, item]));
  const tokens = new Set();
  const upgradedFields = new Map();
  const installing = [];
  const quantities = new Map();
  const originalQuantities = new Map();
  for(const line of edit?.lines??[]){
    if(line.kind==="quantity")originalQuantities.set(line.stock_id,(originalQuantities.get(line.stock_id)??0)+line.quantity);
  }
  const lines = [];
  const cart=saleItemsWithComponentCharges(input.items);
  if(cart.length>75)return {error:"A sale can contain up to 75 lines including installed parts."};
  for (const item of cart) {
    const generated=!input.items.includes(item);
    const componentChange=generated&&"componentChange" in item?item.componentChange:undefined;
    if (!item || !["laptop", "quantity"].includes(item.kind) || !text(item.id, 100) ||
        !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 10000) return { error: "Check the products and quantities." };
    const unitPrice = money(item.price);
    if (!unitPrice) return { error: "Enter a negotiated price for each item." };
    if (item.kind === "laptop") {
      const laptop = laptops.get(item.id.trim().toLowerCase());
      if (!laptop) return { error: `Token ${item.id} is no longer eligible at this location.` };
      if (item.quantity !== 1 || tokens.has(laptop.token)) return { error: "Each laptop token can only appear once." };
      tokens.add(laptop.token);
      const fields = {...laptop.fields,...exchange?.upgrades};
      if (exchange && Object.keys(exchange.upgrades).length) upgradedFields.set(laptop.token,JSON.stringify(fields));
      lines.push({ kind: "laptop", id: laptop.token, category: "Laptop", qty: 1, unitPrice, snapshot: {
        name: [laptop.fields.Brand, laptop.fields.Model].filter(Boolean).join(" "),
        brand: laptop.fields.Brand, model: laptop.fields.Model,
        processor: fields.Variant || fields.Processor, ram: fields.RAM, ssd: fields.SSD,
        touch:fields["Touch / NOn Touch"] ?? fields["Touch / Non Touch"] ?? fields.Touch,graphics:fields.Graphics,
        configuration: [fields.Variant || fields.Processor, fields.RAM, fields.SSD].filter(Boolean).join(" / "),
        condition: laptop.fields.Condition, serial: laptop.serial, listingId: laptop.product_id, stockLocation: laptop.location, preInstall: undefined,
        warranty: laptop.fields.Warranty || laptop.fields["Warranty Until"] || laptop.fields["Warranty Expiry"],
      } });
    } else {
      const product = products.get(item.id);
      const quantity = (quantities.get(item.id) ?? 0) + item.quantity;
      if(product?.serviceHold&&quantity>(originalQuantities.get(item.id)??0))
        return {error:`${product.name} is in Service and unavailable for sale.`};
      if (!product || quantity > (product.balances[input.location] ?? 0)) return { error: `Insufficient usable stock for ${item.id} at this location.` };
      quantities.set(item.id, quantity);
      const installedOn = text(item.installedOn,100);
      if (item.installedOn && (!installedOn || !["RAM","SSD"].includes(product.category) || item.compatibilityVerified !== true || exchange)) {
        return {error:"Verify compatibility and choose a laptop from this sale for each installed component."};
      }
      if(componentChange&&product.category!==componentChange)return {error:`Choose a ${componentChange} product for the installation.`};
      if (installedOn&&!componentChange) installing.push({item,product,token:installedOn});
      lines.push({ kind: "quantity", id: product.id, category: product.category, qty: item.quantity, unitPrice,
        snapshot: { name: product.name, brand: product.specifications.Brand, model: product.specifications.Model,
          fields:["CPU","Monitor"].includes(product.category)?product.specifications:undefined,
          configuration: product.category==="Toys"?product.specifications["Toy Category"]:Object.values(product.specifications).filter(Boolean).join(" / "), installedOn, componentChange, installedOnProduct:componentChange&&input.items.some(line=>line.kind==="quantity"&&line.id===installedOn) } });
    }
  }

  for(const item of input.items){
    if(item.componentChanges===undefined)continue;
    const changes=item.componentChanges;
    if(exchange||!changes||typeof changes!=="object"||Array.isArray(changes)||Object.keys(changes).some(key=>!saleComponentKinds.includes(key)))
      return {error:"Choose valid RAM or SSD changes for this sale."};
    const laptop=item.kind==="laptop"?laptops.get(item.id.trim().toLowerCase()):undefined;
    const cpu=item.kind==="quantity"?products.get(item.id):undefined;
    const line=lines.find(entry=>entry.kind===item.kind&&entry.id===(laptop?.token ?? item.id));
    if(!line||(!laptop&&cpu?.category!=="CPU"))return {error:"RAM and SSD changes require a laptop or CPU from this sale."};
    const subject=laptop?`token ${laptop.token}`:item.id;
    const fields={...(laptop?.fields ?? cpu?.specifications)};
    for(const part of saleComponentKinds){
      const change=changes[part];
      if(change===undefined)continue;
      if(!change||!["add","replace","remove"].includes(change.action)||change.verified!==true)
        return {error:`Verify the ${part} change and compatibility for ${subject}.`};
      if(laptop&&installing.some(entry=>entry.token.toLowerCase()===laptop.token.toLowerCase()&&entry.product.category===part))
        return {error:`Record ${part} changes for ${subject} in one place.`};
      const install=change.action!=="remove"?products.get(change.install):undefined;
      const replacing=change.action==="replace";
      const partCapacity=product=>{
        if(product?.category!==part)return 0;
        const specs=salePartSpecifications(product);
        return !laptop||laptopPartCompatible(part,specs)?componentCapacity(specs.Capacity):0;
      };
      if(change.action!=="remove"){
        if(!partCapacity(install))return {error:`Choose a compatible ${part} with a capacity recorded in stock.`};
        if(!Number.isInteger(change.installQty)||change.installQty<1||change.installQty>100)
          return {error:`Enter a whole-number ${part} installation quantity from 1 to 100.`};
      }
      const raw=fields[part] || "";
      const before=/^(?:no|removed|—)$/i.test(raw.trim())?"":raw;
      const capacity=componentCapacity(before);
      let removed=change.action!=="add"?products.get(change.removed):undefined;
      let removeQty=change.action==="remove"?change.removeQty:0;
      if(change.action!=="add"&&!["usable","faulty"].includes(change.destination))
        return {error:`Choose usable or faulty stock for the removed ${part}.`};
      if(replacing){
        const candidates=[...products.values()].filter(partCapacity).map(product=>({
          id:product.id,specifications:salePartSpecifications(product),
        }));
        const match=replacementReturnStock(part,before,candidates,change.removed);
        if(!match)return {error:`A unique stock item for the current ${part} on ${subject} is required to record the return.`};
        removed=products.get(match.product.id);
        removeQty=match.quantity;
      }
      const removedCapacity=partCapacity(removed);
      if(change.action!=="add"&&(!removedCapacity||!Number.isInteger(removeQty)||removeQty<1||removeQty>100))
        return {error:`Choose the installed ${part} stock item that matches the removal for ${subject}.`};
      const installCapacity=partCapacity(install);
      const remaining=capacity-removedCapacity*removeQty;
      const currentType=part==="RAM"?ramGeneration(before):"";
      const removedType=part==="RAM"?ramGeneration(removed?salePartSpecifications(removed)["RAM Type"]:""):"";
      const installType=part==="RAM"?ramGeneration(install?salePartSpecifications(install)["RAM Type"]:""):"";
      if(!knownComponentCapacity(before)||remaining<0||removed&&currentType&&removedType&&currentType!==removedType||
        remaining>0&&currentType&&installType&&currentType!==installType)
        return {error:`Check the installed ${part} capacity and compatibility for ${subject}.`};
      const after=installedCapacity(remaining+(install?installCapacity*change.installQty:0),remaining>0?currentType||installType:installType)||"None";
      line.snapshot.preInstall ??= {};
      line.snapshot.preInstall[part]=raw;
      line.snapshot.componentChanges ??= {};
      line.snapshot.componentChanges[part]={...change,install:install?.id??"",removed:removed?.id??"",removeQty,before:raw,after};
      fields[part]=after;
    }
    if(line.snapshot.componentChanges){
      line.snapshot.ram=fields.RAM;
      line.snapshot.ssd=fields.SSD;
      line.snapshot.configuration=[fields.Variant||fields.Processor,fields.RAM,fields.SSD].filter(Boolean).join(" / ");
      if(cpu)line.snapshot.fields=fields;
      if(laptop)upgradedFields.set(laptop.token,JSON.stringify(fields));
    }
  }

  for (const {item,product,token} of installing) {
    const laptop = laptops.get(token.toLowerCase());
    const line = lines.find((entry)=>entry.kind==="laptop" && entry.id===token);
    if (!laptop || !line) return {error:`Choose a laptop from this sale for ${product.id}.`};
    const field = product.category;
    const fields = upgradedFields.has(token) ? JSON.parse(upgradedFields.get(token)) : {...laptop.fields};
    const before = fields[field] || "";
    const capacity = componentCapacity(product.specifications.Capacity || "");
    const generation = field==="RAM" ? ramGeneration(product.specifications["RAM Type"] || "") : "";
    const currentGeneration = field==="RAM" ? ramGeneration(before) : "";
    if (!capacity || !laptopPartCompatible(field,product.specifications) || !knownComponentCapacity(before) || (generation && currentGeneration && generation!==currentGeneration)) {
      return {error:`Verify the installed capacity and component compatibility for token ${token}.`};
    }
    line.snapshot.preInstall ??= {};
    line.snapshot.preInstall[field] ??= before;
    fields[field] = installedCapacity(componentCapacity(before)+capacity*item.quantity,currentGeneration||generation);
    line.snapshot.ram = fields.RAM;
    line.snapshot.ssd = fields.SSD;
    line.snapshot.configuration = [fields.Variant||fields.Processor,fields.RAM,fields.SSD].filter(Boolean).join(" / ");
    upgradedFields.set(token,JSON.stringify(fields));
  }

  const itemsTotal = lines.reduce((sum, line) => sum + line.qty * line.unitPrice, 0);
  if (!Number.isSafeInteger(itemsTotal) || itemsTotal <= 0) return { error: "The sale total must be positive and within the supported range." };
  const accounts = new Map(salePaymentAccounts().map((account) => [account.id, account]));
  const payments = [];
  const previousPayments=new Map(edit?.review.payments.map(payment=>[payment.line,payment]) ?? []);
  let paymentLine=Math.max(0,...previousPayments.keys());
  for (const payment of input.payments) {
    if (!payment) return { error: "Check the payment entries." };
    const account = accounts.get(payment.account);
    const amount = money(payment.amount);
    if (!account || account.method !== paymentMethodLabel(payment.method) || !accountAvailableTo(account,input.location,owner) || !amount || !validDate(payment.date)) {
      return { error: "Each payment needs a matching receiving account, date and positive amount." };
    }
    const remarks=text(payment.remarks,500);
    if(account.requiresRemarks&&!remarks)return {error:"Enter the receiving account name in Remarks for Other."};
    if(edit && payment.date<input.date)return {error:"Payment dates must be on or after the sale date."};
    const previous=previousPayments.get(payment.originalLine);
    if(previous)previousPayments.delete(previous.line);
    const sameAccount=previous?.account_id===account.id;
    payments.push({ account:account.id,method:account.method,amount,date:payment.date,remarks,
      reference:sameAccount?previous.reference:"",
      line:previous?.line ?? ++paymentLine, savedName:sameAccount?previous.account:undefined,
      receivedBy:sameAccount&&previous.amount===amount&&previous.received_on===payment.date?previous.received_by:owner.id });
  }
  const credit = Math.min(itemsTotal, exchange?.credit ?? 0);
  if (exchange && itemsTotal > credit) {
    const account = accounts.get(exchange.account ?? 0);
    if (!account || !accountAvailableTo(account,input.location,owner)) return { error: "Choose an account for the amount due." };
    payments.push({ account: account.id, method: account.method, amount: itemsTotal - credit, date: input.date, remarks: "Replacement price difference", reference: exchange.reference });
  }
  const received = credit + payments.reduce((sum, payment) => sum + payment.amount, 0);
  const swipeReceived=payments.reduce((sum,payment)=>sum+(isSwipeReceivingAccount(accounts.get(payment.account))?payment.amount:0),0);
  const swipeCharge=exchange?0:cardSwipeCharge(itemsTotal,received,swipeReceived);
  const total=itemsTotal+swipeCharge;
  if (!Number.isSafeInteger(total) || received > total) return { error: "Payments exceed the sale total." };
  const outstanding = total - received;
  const delayed = input.expectedDate !== input.date;
  const reason = delayed ? text(input.outstandingReason,500) : "";
  if (outstanding && (!validDate(input.expectedDate) || input.expectedDate < input.date)) {
    return {error:"Enter a payment date on or after the sale date."};
  }
  if (outstanding && delayed && !reason) return {error:"Enter a delay reason when the payment date differs from the sale date."};

  const customerId = exchange?.customerId ?? Number(db.prepare(`
    INSERT INTO workspace_customers (phone,name,location,email,bargaining) VALUES (?,?,?,?,?)
    ON CONFLICT(phone) DO UPDATE SET name=CASE WHEN ? THEN workspace_customers.name ELSE excluded.name END,
      location=coalesce(nullif(excluded.location,''),workspace_customers.location),
      email=coalesce(nullif(excluded.email,''),workspace_customers.email),
      bargaining=coalesce(nullif(excluded.bargaining,''),workspace_customers.bargaining)
    RETURNING id
  `).get(customer.phone || `outside:${input.request}`, customer.name, customer.location, customer.email, customer.bargaining, Number(missingName))?.id);
  const totals=[total,0,total,received,outstanding,outstanding?input.expectedDate:null,outstanding?reason||null:null,salesperson||null,swipeCharge];
  const sale = edit ? db.prepare(`UPDATE workspace_sales SET sold_on=?,customer_id=?,customer_snapshot=?,
    subtotal=?,discount=?,total=?,received=?,outstanding=?,expected_on=?,outstanding_reason=?,salesperson=?,card_swipe_charge=? WHERE id=?`)
    .run(input.date,customerId,JSON.stringify(customer),...totals,edit.id) : db.prepare(`
    INSERT INTO workspace_sales (id,request_id,sold_on,posted_at,location,seller_id,customer_id,customer_snapshot,subtotal,discount,total,received,outstanding,expected_on,outstanding_reason,salesperson,card_swipe_charge)
    VALUES (?,?,?,unixepoch(),?,?,?,?,?,?,?,?,?,?,?,?,?)
  `).run(nextSaleId(),input.request, input.date, input.location, owner.id, customerId, JSON.stringify(customer),
    ...totals);
  const id = edit?.id ?? Number(sale.lastInsertRowid);
  if(!edit)snapshotBillSettings(id,owner.business,input.location,text(input.warrantyTerms,3000));
  assignDocumentReference("customer",customerId,"CUST",customerId);
  const insertLine = db.prepare("INSERT INTO workspace_sale_lines VALUES (?,?,?,?,?,?,?,?)");
  const sold = db.prepare("UPDATE inventory_units SET status='Sold', location=NULL, source_fields=coalesce(?,source_fields), updated_at=unixepoch() WHERE token=? AND status='On hand' RETURNING updated_at");
  for (const [index, line] of lines.entries()) {
    let snapshot=line.snapshot;
    if(line.kind==="laptop"){
      const updated=sold.get(upgradedFields.get(line.id) ?? null,line.id);
      if(!updated)throw new Error("The selected token changed during sale confirmation.");
      snapshot={...snapshot,inventoryUpdatedAt:Number(updated.updated_at)};
    }
    insertLine.run(id, index + 1, line.kind, line.id, line.category, line.qty, line.unitPrice, JSON.stringify(snapshot));
  }
  const insertPayment = db.prepare("INSERT INTO workspace_sale_payments VALUES (?,?,?,?,?,?,?,?,?)");
  for (const [index, payment] of payments.entries()) {
    const line=payment.line ?? index+1;
    insertPayment.run(id,line,payment.account,payment.method,payment.amount,payment.date,payment.reference,payment.remarks,payment.receivedBy ?? owner.id);
    if(payment.savedName)db.prepare("INSERT INTO workspace_sale_payment_account_names VALUES (?,?,?)").run(id,line,payment.savedName);
    assignDocumentReference("payment",id+":"+String(line),"PAY");
  }
  if (saleTableExists("workspace_sale_drafts")) {
    db.prepare("DELETE FROM workspace_sale_drafts WHERE id=? AND owner_id=?").run(input.request,owner.id);
  }
  return { id, total, credit };
}


/** @param {string} session @param {string} value */
export function findSalesCustomer(session, value) {
  const owner = workspaceSession(session);
  const phone = customerPhone(value);
  if (owner?.role !== "Owner / Super Admin" || !phone) return null;
  const db = staffDb();
  const customer = saleTableExists("workspace_customers") ? db.prepare(
    "SELECT id,name,location,email,bargaining FROM workspace_customers WHERE phone=?"
  ).get(phone) : undefined;
  const sales = customer ? db.prepare(`
    SELECT id,sold_on,total,outstanding,json_extract(customer_snapshot,'$.reference') AS reference FROM workspace_sales WHERE customer_id=?
    ${saleTableExists("workspace_sale_voids") ? "AND id NOT IN (SELECT sale_id FROM workspace_sale_voids)" : ""}
    ORDER BY sold_on DESC,id DESC LIMIT 10
  `).all(customer.id) : [];
  const historical = saleTableExists("workspace_import_rows") ? db.prepare(`
    SELECT r.source_row,r.sheet,r.batch_id,
      json_extract(r.normalized,'$.Reference') AS reference,
      json_extract(r.normalized,'$."Customer Name"') AS name,
      json_extract(r.normalized,'$.Date') AS date,
      json_extract(r.normalized,'$."Sold Amount"') AS amount
    FROM workspace_import_rows r JOIN workspace_import_batches b ON b.id=r.batch_id
    WHERE b.approved_at IS NOT NULL AND r.sheet IN ('INOUT','INOUT - Other')
      AND CAST(json_extract(r.normalized,'$."Phone Number"') AS TEXT) IN (?, ?, ?)
      AND json_extract(r.normalized,'$."Sold Amount"') IS NOT NULL
    ORDER BY r.source_row DESC LIMIT 10
  `).all(phone, `+91${phone}`, `91${phone}`) : [];
  if (!customer && !historical.length) return null;
  return {
    phone,
    reference: customerReferenceLabel(String(sales[0]?.reference ?? "")),
    name: String(customer?.name ?? historical.find((row) => row.name)?.name ?? ""),
    location: String(customer?.location ?? ""), email: String(customer?.email ?? ""),
    bargaining: String(customer?.bargaining ?? ""),
    sales: sales.map((row) => ({ id: Number(row.id), date: String(row.sold_on), total: Number(row.total), outstanding: Number(row.outstanding) })),
    historical: historical.map((row) => ({ row: Number(row.source_row), sheet: String(row.sheet), batch: String(row.batch_id),
      reference: String(row.reference||"Sale "+row.source_row),date: String(row.date ?? "").slice(0, 10), amount: Number(row.amount ?? 0) })),
  };
}

/** @param {string} session @param {string} value */
export function findSalesCustomersByName(session, value) {
  const owner = workspaceSession(session);
  const name = text(value, 150);
  if (!canStartWorkspaceOperation(owner,"Sales")||!hasWorkspacePermission(owner,"Sensitive","Customer Information")||!name) return [];
  const db = staffDb();
  if(owner.role!=="Owner / Super Admin"){
    const sites=saleLocationsFor(owner);
    if(!sites.length||!saleTableExists("workspace_sales"))return [];
    const rows=db.prepare(`SELECT id,sold_on,total,outstanding,customer_snapshot FROM workspace_sales
      WHERE location IN (${sites.map(()=>"?").join(",")})
      AND instr(lower(trim(json_extract(customer_snapshot,'$.name'))),lower(?))=1
      ${saleTableExists("workspace_sale_voids")?"AND id NOT IN (SELECT sale_id FROM workspace_sale_voids)":""}
      ORDER BY sold_on DESC,id DESC LIMIT 50`).all(...sites,name);
    const profiles=new Map();
    const showAmounts=hasWorkspacePermission(owner,"Sensitive","Finance & Account Balances");
    for(const row of rows){
      const snapshot=JSON.parse(String(row.customer_snapshot));
      const key=snapshot.phone || JSON.stringify([snapshot.name,snapshot.location]);
      const profile=profiles.get(key)??{
        name:String(snapshot.name??""),phone:String(snapshot.phone),reference:customerReferenceLabel(String(snapshot.reference??"")),location:String(snapshot.location??""),
        email:String(snapshot.email??""),bargaining:String(snapshot.bargaining??""),sales:[],historical:[],
      };
      if(showAmounts&&profile.sales.length<10)profile.sales.push({
        id:Number(row.id),date:String(row.sold_on),total:Number(row.total),outstanding:Number(row.outstanding),
      });
      profiles.set(key,profile);
    }
    return [...profiles.values()].slice(0,10);
  }
  const customers = saleTableExists("workspace_customers") ? db.prepare(
    "SELECT phone,name,location,email,bargaining FROM workspace_customers WHERE instr(lower(trim(name)),lower(?))=1 ORDER BY id DESC LIMIT 20"
  ).all(name) : [];
  const historical = saleTableExists("workspace_import_rows") ? db.prepare(`
    SELECT DISTINCT json_extract(r.normalized,'$."Phone Number"') AS phone
    FROM workspace_import_rows r JOIN workspace_import_batches b ON b.id=r.batch_id
    WHERE b.approved_at IS NOT NULL AND r.sheet IN ('INOUT','INOUT - Other')
      AND instr(lower(trim(json_extract(r.normalized,'$."Customer Name"'))),lower(?))=1
    LIMIT 20
  `).all(name) : [];
  const phones = [...new Set([...customers, ...historical]
    .map((row) => customerPhone(String(row.phone ?? ""))).filter((phone) => /^\d{10}$/.test(phone)))];
  const matches=phones.slice(0,10).flatMap((phone) => {
    const customer = findSalesCustomer(session, phone);
    return customer?.name.toLowerCase().startsWith(name.toLowerCase()) ? [customer] : [];
  });
  const seen=new Set();
  for(const row of customers){
    const noPhoneName=String(row.name ?? "").trim();
    const location=String(row.location ?? "").trim();
    const key=JSON.stringify([noPhoneName.toLowerCase(),location.toLowerCase()]);
    if(customerPhone(String(row.phone ?? ""))||seen.has(key))continue;
    seen.add(key);
    matches.push({phone:"",name:noPhoneName,location,email:String(row.email ?? ""),bargaining:String(row.bargaining ?? ""),reference:"",sales:[],historical:[]});
  }
  return matches.slice(0,10);
}

export function findSalesCustomerLocations(session,value) {
  const actor=workspaceSession(session);
  const search=text(value,150);
  if(!search||!canStartWorkspaceOperation(actor,"Sales")||!hasWorkspacePermission(actor,"Sensitive","Customer Information"))return [];
  const db=staffDb();
  const sites=saleLocationsFor(actor);
  const rows=[];
  if(actor.role==="Owner / Super Admin"&&saleTableExists("workspace_customers")){
    rows.push(...db.prepare(`SELECT DISTINCT trim(location) AS location FROM workspace_customers
      WHERE instr(lower(trim(location)),lower(?))=1 ORDER BY location COLLATE NOCASE LIMIT 20`).all(search));
  }
  if(sites.length&&saleTableExists("workspace_sales")){
    rows.push(...db.prepare(`SELECT DISTINCT trim(json_extract(customer_snapshot,'$.location')) AS location FROM workspace_sales
      WHERE location IN (${sites.map(()=>"?").join(",")}) AND instr(lower(trim(json_extract(customer_snapshot,'$.location'))),lower(?))=1
      ${saleTableExists("workspace_sale_voids")?"AND id NOT IN (SELECT sale_id FROM workspace_sale_voids)":""}
      ORDER BY location COLLATE NOCASE LIMIT 20`).all(...sites,search));
  }
  const distinct=new Map(rows.map(row=>[String(row.location).toLowerCase(),String(row.location)]));
  return [...distinct.values()].sort((a,b)=>a.localeCompare(b)).slice(0,10);
}

/** @param {number} ownerId */
export function saleDrafts(ownerId) {
  return !saleTableExists("workspace_sale_drafts") ? [] : /** @type {{id: string, payload: string, saved_at: number}[]} */ (
    staffDb().prepare("SELECT id,payload,saved_at FROM workspace_sale_drafts WHERE owner_id=? ORDER BY saved_at DESC").all(ownerId)
  );
}

/** @param {string} session @param {SaleInput} input */
export function saveSaleDraft(session, input) {
  if (!input || !validDraftId(input.request ?? "") || !Array.isArray(input.items) || !Array.isArray(input.payments) ||
      input.items.length > 75 || input.payments.length > 30 || !input.customer ||
      (input.salesperson!==undefined&&!text(input.salesperson,150))) return false;
  return transact(() => {
    const owner = workspaceSession(session);
    if (!canStartWorkspaceOperation(owner,"Sales")||input.location&&!saleLocationsFor(owner).includes(input.location)) return false;
    const db = staffDb();
    if (saleTableExists("workspace_sales") && db.prepare("SELECT 1 FROM workspace_sales WHERE request_id=?").get(input.request)) return false;
    db.exec(`CREATE TABLE IF NOT EXISTS workspace_sale_drafts (
      id TEXT PRIMARY KEY, owner_id INTEGER NOT NULL REFERENCES workspace_users(id),
      payload TEXT NOT NULL CHECK(json_valid(payload)), saved_at INTEGER NOT NULL
    )`);
    return Boolean(db.prepare(`
      INSERT INTO workspace_sale_drafts VALUES (?,?,?,unixepoch())
      ON CONFLICT(id) DO UPDATE SET payload=excluded.payload,saved_at=excluded.saved_at
      WHERE workspace_sale_drafts.owner_id=excluded.owner_id
    `).run(input.request, owner.id, JSON.stringify(input)).changes);
  });
}

/** @param {string} session @param {FormData} form */
export function postSaleBalancePayment(session, form) {
  const request = String(form.get("request") ?? "");
  const date = String(form.get("date") ?? "");
  const saleId = Number(form.get("sale"));
  const accountId = Number(form.get("account"));
  const amount = money(form.get("amount"));
  if (!validDraftId(request) || !Number.isSafeInteger(saleId) || saleId <= 0 || !validDate(date) || !amount) {
    return { error: "Enter a valid account, payment date and amount." };
  }
  return transact(() => {
    const owner = workspaceSession(session);
    if (owner?.role !== "Owner / Super Admin") return { error: "Owner access is required to record a payment." };
    const db = staffDb();
    if (!saleTableExists("workspace_sales")) return { error: "Sale not found." };
    initializeSales();
    const sale = db.prepare("SELECT location,outstanding,sold_on FROM workspace_sales WHERE id=?").get(saleId);
    if (!sale) return { error: "Sale not found." };
    if (saleVoid(saleId)) return { error: "This sale has been voided." };
    db.exec(`CREATE TABLE IF NOT EXISTS workspace_sale_balance_requests (
      request_id TEXT PRIMARY KEY, sale_id INTEGER NOT NULL, line INTEGER NOT NULL,
      FOREIGN KEY(sale_id,line) REFERENCES workspace_sale_payments(sale_id,line)
    )`);
    const prior = db.prepare("SELECT sale_id FROM workspace_sale_balance_requests WHERE request_id=?").get(request);
    if (prior) return Number(prior.sale_id) === saleId ? { id: saleId } : { error: "Start a new payment." };
    const account = salePaymentAccounts().find((item) => item.id === accountId);
    if (!account || !paymentAccountAt(account,String(sale.location)) || date < String(sale.sold_on) || (amount > Number(sale.outstanding) && !isSwipeReceivingAccount(account))) {
      return { error: "The account must match the sale location and the payment cannot exceed the outstanding balance." };
    }
    const remarks=text(form.get("remarks"),500);
    if(account.requiresRemarks&&!remarks)return {error:"Enter the receiving account name in Remarks for Other."};
    const deletions = permanentDeletionScope(`sale-payment:${saleId}`);
    if (deletions.hasRequest(request)) return {error:"That payment was permanently deleted. Start a new payment."};
    const highest = Number(db.prepare("SELECT coalesce(max(line),0) AS highest FROM workspace_sale_payments WHERE sale_id=?").get(saleId)?.highest);
    const next = Math.max(highest,deletions.highest())+1;
    db.prepare("INSERT INTO workspace_sale_payments VALUES (?,?,?,?,?,?,?,?,?)")
      .run(saleId,next,account.id,account.method,amount,date,text(form.get("reference"),150),remarks,owner.id);
    assignDocumentReference("payment",saleId+":"+String(next),"PAY");
    db.prepare("INSERT INTO workspace_sale_balance_requests VALUES (?,?,?)").run(request,saleId,next);
    const swipeCharge=isSwipeReceivingAccount(account)?cardSwipeCharge(Number(sale.outstanding),amount,amount):0;
    db.prepare(`UPDATE workspace_sales SET subtotal=subtotal+?,total=total+?,card_swipe_charge=card_swipe_charge+?,
      received=received+?,outstanding=outstanding-? WHERE id=?`).run(swipeCharge,swipeCharge,swipeCharge,amount,amount-swipeCharge,saleId);
    return { id: saleId };
  });
}

/** @param {number} id */
export function saleCorrections(id) {
  return !saleTableExists("workspace_sale_corrections") ? [] : /** @type {{
    id: number, corrected_at: number, author: string, reason: string, previous: string, updated: string
  }[]} */ (staffDb().prepare(`
    SELECT c.id,c.corrected_at,u.name AS author,c.reason,c.previous,c.updated
    FROM workspace_sale_corrections c JOIN workspace_users u ON u.id=c.corrected_by
    WHERE c.sale_id=? ORDER BY c.id DESC
  `).all(id));
}

/** @param {string} session @param {FormData} form */
export function correctWorkspaceSale(session, form) {
  const id = Number(form.get("sale"));
  const version = Number(form.get("version"));
  const date = String(form.get("date") ?? "");
  const reason = text(form.get("reason"),500);
  const enteredSalesperson = form.has("salesperson") ? text(form.get("salesperson"),150) : undefined;
  if(enteredSalesperson==="")return {error:"Enter a salesperson name of up to 150 characters."};
  const fields = [["name",150],["phone",30],["location",150],["email",254],["reference",100],["bargaining",10],["remarks",2000]];
  const customer = Object.fromEntries(fields.filter(([key])=>key!=="email"||form.has("email"))
    .map(([key, limit]) => [key,text(form.get(String(key)),Number(limit))]));
  if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(version) || version < 0 ||
    !validDate(date) || !reason || !customer.name ||
    (customer.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customer.email)) ||
    (customer.bargaining && !masterOptions("Bargaining Categories",bargainingCategories).includes(customer.bargaining)) ||
    fields.some(([key, limit]) => String(form.get(String(key)) ?? "").trim().length > Number(limit))) {
    return { error: "Check the sale date, customer details and correction reason." };
  }

  return transact(() => {
    const owner = workspaceSession(session);
    if (!hasWorkspacePermission(owner,"Sales","Edit")||!hasWorkspacePermission(owner,"Sensitive","Customer Information")) return {error:"Sale and customer edit access are required."};
    const db = staffDb();
    if (!saleTableExists("workspace_sales")) return { error: "Sale not found." };
    const sale = db.prepare(`SELECT s.*,${saleSalespersonSql()} AS displayed_salesperson FROM workspace_sales s JOIN workspace_users u ON u.id=s.seller_id WHERE s.id=?`).get(id);
    if (!sale) return { error: "Sale not found." };
    if (!canUseLocation(owner,sale.location)) return {error:"Selling location access is required."};
    if (saleVoid(id)) return { error: "This sale has been voided." };
    if (date !== sale.sold_on && saleReplacements(id).length) {
      return { error: "The date is locked for a sale linked to a replacement or refund." };
    }
    const original = JSON.parse(String(sale.customer_snapshot));
    if (customer.phone !== String(original.phone ?? "") && customer.phone && !/^\d{10}$/.test(customer.phone)) {
      return { error: "Enter a 10-digit contact number or leave it blank." };
    }
    const after = { ...original, ...customer };
    const salesperson = enteredSalesperson ?? String(sale.displayed_salesperson);
    const salespersonChanged = salesperson!==sale.displayed_salesperson;
    const editsFollowUp = form.has("expectedDate") || form.has("outstandingReason");
    const expectedDate = editsFollowUp ? String(form.get("expectedDate") ?? "") : sale.expected_on;
    const submittedReason = text(form.get("outstandingReason"),500);
    const outstandingReason = editsFollowUp ? (expectedDate !== date ? submittedReason || null : null) : sale.outstanding_reason;
    const followUpChanged = expectedDate !== sale.expected_on || outstandingReason !== sale.outstanding_reason;
    if (followUpChanged && Number(sale.outstanding) <= 0) return { error: "The balance is now paid. Reload the sale before saving." };
    if (editsFollowUp && (!validDate(expectedDate) || String(expectedDate) < date)) {
      return {error:"Enter a payment date on or after the sale date."};
    }
    if (Number(sale.outstanding)>0 && (followUpChanged||date!==sale.sold_on) && expectedDate && expectedDate !== date && !outstandingReason) {
      return {error:"Enter a delay reason when the payment date differs from the sale date."};
    }
    if (!salespersonChanged && !followUpChanged && sale.sold_on === date && Object.keys(customer).every((key) => customer[key] === String(original[key] ?? ""))) return { id };
    const latest = saleTableExists("workspace_sale_corrections")
      ? db.prepare("SELECT max(id) AS id FROM workspace_sale_corrections WHERE sale_id=?").get(id) : undefined;
    if (version !== Number(latest?.id ?? 0)) return { error: "The sale was edited since you opened it. Reload the sale before saving." };

    if (date !== sale.sold_on) {
      const earlyPayment = db.prepare(`
        SELECT 1 FROM workspace_sale_payments p WHERE p.sale_id=? AND p.received_on<?
        ${saleTableExists("workspace_sale_payment_deletions") ? "AND NOT EXISTS (SELECT 1 FROM workspace_sale_payment_deletions d WHERE d.sale_id=p.sale_id AND d.line=p.line)" : ""}
        LIMIT 1
      `).get(id,date);
      if (earlyPayment || (Number(sale.outstanding) > 0 && expectedDate && date > String(expectedDate))) {
        return { error: "The corrected date conflicts with posted payments or the outstanding payment due date." };
      }
    }

    ensureSaleCorrections();
    ensureSaleSalesperson();
    db.prepare("UPDATE workspace_sales SET sold_on=?,customer_snapshot=?,expected_on=?,outstanding_reason=?,salesperson=? WHERE id=?")
      .run(date,JSON.stringify(after),expectedDate,outstandingReason,salespersonChanged ? salesperson : sale.salesperson ?? null,id);
    db.prepare("INSERT INTO workspace_sale_corrections (sale_id,corrected_by,corrected_at,reason,previous,updated) VALUES (?,?,unixepoch(),?,?,?)")
      .run(id,owner.id,reason,JSON.stringify({date:sale.sold_on,salesperson:sale.displayed_salesperson,customer:original,expectedDate:sale.expected_on,outstandingReason:sale.outstanding_reason}),
        JSON.stringify({date,salesperson,customer:after,expectedDate,outstandingReason}));
    return { id };
  });
}


/** @param {number} id */
export function saleVoid(id) {
  return saleTableExists("workspace_sale_voids")
    ? staffDb().prepare("SELECT v.mode,v.reason,v.voided_at,v.draft_id,u.name AS author FROM workspace_sale_voids v JOIN workspace_users u ON u.id=v.voided_by WHERE sale_id=?").get(id)
    : undefined;
}

/** @typedef {{line:number,account_id:number,remarks:string,method:string,amount:number,received_on:string,reference:string,account:string,author:string,received_by:number}} SalePayment */
/** @param {number} id */
export function salePayments(id) {
  if (!saleTableExists("workspace_sale_payments")) return [];
  const savedNames = saleTableExists("workspace_sale_payment_account_names");
  const deletions = saleTableExists("workspace_sale_payment_deletions");
  return /** @type {SalePayment[]} */ (staffDb().prepare(`
    SELECT p.line,p.account_id,p.remarks,p.method,p.amount,p.received_on,p.reference,p.received_by,u.name AS author,
      ${savedNames ? "coalesce(saved.name,a.name)" : "a.name"} AS account
    FROM workspace_sale_payments p JOIN workspace_payment_accounts a ON a.id=p.account_id
    JOIN workspace_users u ON u.id=p.received_by
    ${savedNames ? "LEFT JOIN workspace_sale_payment_account_names saved ON saved.sale_id=p.sale_id AND saved.line=p.line" : ""}
    WHERE p.sale_id=? ${deletions ? "AND NOT EXISTS (SELECT 1 FROM workspace_sale_payment_deletions d WHERE d.sale_id=p.sale_id AND d.line=p.line)" : ""}
    ORDER BY p.line
  `).all(id)).map((payment) => ({...payment}));
}

/** @typedef {{line:number,kind:string,stock_id:string,category:string,quantity:number,unit_price:number,snapshot:string}} SaleLine */
/** @param {number} id */
export function saleLines(id) {
  return saleTableExists("workspace_sale_lines") ? /** @type {SaleLine[]} */ (
    staffDb().prepare("SELECT * FROM workspace_sale_lines WHERE sale_id=? ORDER BY line").all(id)
  ) : [];
}

/** @param {number} id */
export function saleReversalRefunds(id) {
  return saleTableExists("workspace_sale_reversal_refunds") ? /** @type {{line:number,occurred_on:string,account_name:string,method:string,amount:number,reference:string,author:string}[]} */ (
    staffDb().prepare(`
      SELECT r.*,u.name AS author FROM workspace_sale_reversal_refunds r JOIN workspace_users u ON u.id=r.actor WHERE r.sale_id=? ORDER BY r.line
    `).all(id)
  ) : [];
}

/** @param {number} id */
export function saleReversalReview(id) {
  if (!saleTableExists("workspace_sales")) return;
  const db = staffDb();
  const sale = db.prepare("SELECT * FROM workspace_sales WHERE id=?").get(id);
  if (!sale) return;
  const imported = String(sale.request_id).startsWith("import-");
  const lines = saleLines(id);
  const payments = salePayments(id);
  const settlements = saleReplacements(id);
  const blockers = [];
  if (settlements.length) blockers.push("A return, refund or exchange is linked to this sale. Resolve the linked transaction before reversing the sale.");
  const knownReturns = saleTableExists("workspace_inventory_returns") &&
    db.prepare("SELECT 1 FROM pragma_table_info('workspace_inventory_returns') WHERE name='sale_id'").get();
  if (!settlements.length && knownReturns && db.prepare("SELECT 1 FROM workspace_inventory_returns WHERE sale_id=?").get(id)) {
    blockers.push("A stock return is linked to this sale.");
  }
  const paymentTotal = payments.reduce((sum,payment) => sum + payment.amount,0);
  if (!imported && paymentTotal !== Number(sale.received) && !settlements.length) blockers.push("The payment entries do not match the sale balance.");
  if (imported && Number(sale.received) > paymentTotal && !settlements.length) {
    blockers.push("The imported amount received has no linked receiving account. Verify the original payment before reversing this sale.");
  }
  if (!lines.length) blockers.push("No sale items are available to validate.");
  const laptopLines = imported ? [] : lines.filter((line) => line.kind === "laptop");
  const units = laptopLines.map((line) => {
    const item = JSON.parse(line.snapshot);
    const current = db.prepare("SELECT status,location,updated_at FROM inventory_units WHERE token=?").get(line.stock_id);
    const activeService = saleTableExists("workspace_service_jobs") && db.prepare(`
      SELECT 1 FROM workspace_service_jobs WHERE device_id=? AND status NOT IN ('Delivered','Returned Without Repair','Service Done','Deleted')
    `).get(`token:${line.stock_id.toLowerCase()}`);
    const newerSale = db.prepare(`
      SELECT 1 FROM workspace_sale_lines l JOIN workspace_sales s ON s.id=l.sale_id
      WHERE l.kind='laptop' AND l.stock_id=? COLLATE NOCASE AND s.id>?
        AND NOT EXISTS (SELECT 1 FROM workspace_sale_voids v WHERE v.sale_id=s.id)
      LIMIT 1
    `).get(line.stock_id,id);
    if (newerSale) blockers.push(`Token ${line.stock_id} is linked to a later sale.`);
    else if (activeService) blockers.push(`Token ${line.stock_id} has an open service job.`);
    else if (current?.status !== "Sold" || current.location != null || (item.inventoryUpdatedAt == null
      ? Number(current.updated_at) < Number(sale.posted_at) || Number(current.updated_at) > Number(sale.posted_at) + 1
      : Number(current.updated_at) !== item.inventoryUpdatedAt)) blockers.push(`Token ${line.stock_id} changed after this sale.`);
    return {token:line.stock_id,location:String(item.stockLocation || sale.location),current,preInstall: /** @type {Record<string,string>|undefined} */ (item.preInstall)};
  });
  const stock = lines.filter((line) => line.kind === "quantity").map((line) => ({
    id:line.stock_id,category:line.category,quantity:line.quantity,name:String(JSON.parse(line.snapshot).name || line.stock_id),
  }));
  const returned=new Map();
  for(const line of lines)for(const change of Object.values(JSON.parse(line.snapshot).componentChanges ?? {})){
    if(!change.removed||!["usable","faulty"].includes(change.destination))continue;
    const key=JSON.stringify([change.removed,change.destination]);
    returned.set(key,(returned.get(key) ?? 0)+change.removeQty*line.quantity);
  }
  if(returned.size){
    const products=new Map(quantityProducts().map(product=>[product.id,product]));
    for(const [key,quantity] of returned){
      const [id,bucket]=JSON.parse(key);
      const product=products.get(id);
      const balance=(bucket==="faulty"?product?.faulty:product?.balances)?.[String(sale.location)] ?? 0;
      if(balance<quantity)blockers.push(`Insufficient ${bucket} stock of ${id} to restore the laptop’s original parts.`);
    }
  }
  const version = createHash("sha256").update(JSON.stringify([sale,lines,payments,settlements,units,blockers])).digest("hex");
  return {imported, units, stock, payments, paymentTotal, settlements, blockers, version, hasPartChanges:lines.some(line=>JSON.parse(line.snapshot).preInstall)};
}

/** @param {NonNullable<ReturnType<typeof saleReversalReview>>["units"]} units */
function restoreSaleLaptops(units) {
  const db=staffDb();
  const restore = db.prepare("UPDATE inventory_units SET status='On hand',location=?,updated_at=unixepoch() WHERE token=?");
  const restoreCapacity = db.prepare("UPDATE inventory_units SET source_fields=json_set(coalesce(source_fields,'{}'),?,?) WHERE token=?");
  for (const unit of units) {
    restore.run(unit.location,unit.token);
    for (const [field,value] of Object.entries(unit.preInstall ?? {})) restoreCapacity.run(`$.${field}`,value,unit.token);
  }
}

/** @param {string} session @param {FormData} form */
export function voidWorkspaceSale(session, form) {
  const id = Number(form.get("sale"));
  const mode = form.get("mode");
  const reason = text(form.get("reason"),500);
  if (!Number.isSafeInteger(id) || id <= 0 || !["deleted","draft"].includes(String(mode)) || !reason) {
    return { error: "Select an action and a reason." };
  }
  return transact(() => {
    const owner = workspaceSession(session);
    if (owner?.role !== "Owner / Super Admin") return { error: "Owner access is required to reverse a sale." };
    const db = staffDb();
    if (!saleTableExists("workspace_sales")) return { error: "Sale not found." };
    const deletions = permanentDeletionScope("sale");
    if (mode === "deleted" && deletions.has(id)) return {id};
    const sale = db.prepare("SELECT * FROM workspace_sales WHERE id=?").get(id);
    if (!sale) return { error: "Sale not found." };
    initializeSales();
    const prior = saleVoid(id);
    if (prior) return prior.mode === mode ? { id, draft: prior.draft_id ? String(prior.draft_id) : undefined } : { error: "This sale was already voided." };
    const review = saleReversalReview(id);
    if (!review) return {error:"Sale not found."};
    if (review.blockers.length) return {error:review.blockers[0]};
    if (review.imported && mode === "draft") return {error:"The original imported sale cannot be returned to draft."};
    const version = form.get("version");
    if (version && version !== review.version) return {error:"This sale changed after the preview. Reload and review the current transactions."};
    if (review.paymentTotal === 0 && form.get("refundsPaid") === "yes") {
      return {error:"There are no active payments to refund. Reload the reversal preview."};
    }
    if (review.paymentTotal > 0 && (form.get("refundsPaid") !== "yes" || version !== review.version)) {
      return {error:"Review the Payments impact and confirm the refunds have been paid before reversing this sale."};
    }
    if (review.hasPartChanges && form.get("partsRemoved") !== "yes") {
      return {error:"Confirm the devices have been physically restored to their original RAM and SSD configurations before reversing."};
    }
    const lines = saleLines(id);
    let draft;
    if (mode === "draft") {
      draft = randomUUID();
      const previous = JSON.parse(String(sale.customer_snapshot));
      const reference = customerReferenceLabel(String(previous.reference ?? ""));
      const knownReference = masterOptions("Customer References",customerReferences).includes(reference);
      const payload = {
        request: draft, date: String(sale.sold_on), location: String(sale.location),
        salesperson:sale.salesperson ? String(sale.salesperson) : undefined,
        items: lines.filter(line=>!JSON.parse(line.snapshot).componentChange).map((line) => {
          const {installedOn,componentChanges} = JSON.parse(line.snapshot);
          const cleanChanges=componentChanges?Object.fromEntries(Object.entries(componentChanges).map(([part,change])=>[part,{...change,before:undefined,after:undefined}])):undefined;
          return {kind:line.kind,id:line.stock_id,quantity:line.quantity,price:(line.unit_price/100).toFixed(2),installedOn,compatibilityVerified:Boolean(installedOn),componentChanges:cleanChanges};
        }),
        payments: [], customer: { ...previous, phone: previous.phone || "__none__",
          reference: !reference ? "__none__" : knownReference ? reference : "Other",
          otherReference: !knownReference && reference ? reference : "",
        },
        expectedDate: String(sale.expected_on ?? ""), outstandingReason: String(sale.outstanding_reason ?? ""),
      };
      db.exec(`CREATE TABLE IF NOT EXISTS workspace_sale_drafts (
        id TEXT PRIMARY KEY, owner_id INTEGER NOT NULL REFERENCES workspace_users(id),
        payload TEXT NOT NULL CHECK(json_valid(payload)), saved_at INTEGER NOT NULL
      )`);
      db.prepare("INSERT INTO workspace_sale_drafts VALUES (?,?,?,unixepoch())").run(draft,owner.id,JSON.stringify(payload));
    }
    if (mode === "draft" || review.paymentTotal > 0) {
      db.prepare("INSERT INTO workspace_sale_voids VALUES (?,?,?,unixepoch(),?,?)").run(id,mode,reason,owner.id,draft ?? null);
    } else {
      for (const table of ["workspace_sale_payment_corrections","workspace_sale_balance_requests","workspace_sale_payment_account_names",
        "workspace_sale_payment_deletions","workspace_sale_payments","workspace_sale_lines","workspace_sale_corrections","workspace_sale_bill_settings",
        "workspace_refund_deletions"]) {
        if (saleTableExists(table)) db.prepare(`DELETE FROM ${table} WHERE sale_id=?`).run(id);
      }
      deletions.save(id,String(sale.request_id));
      db.prepare("DELETE FROM workspace_sales WHERE id=?").run(id);
    }
    if (review.paymentTotal > 0) {
      db.exec(`CREATE TABLE IF NOT EXISTS workspace_sale_reversal_refunds (
        sale_id INTEGER NOT NULL, line INTEGER NOT NULL, account_id INTEGER NOT NULL REFERENCES workspace_payment_accounts(id),
        account_name TEXT NOT NULL, method TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount>0),
        occurred_on TEXT NOT NULL, actor INTEGER NOT NULL REFERENCES workspace_users(id), reference TEXT NOT NULL,
        PRIMARY KEY(sale_id,line), FOREIGN KEY(sale_id,line) REFERENCES workspace_sale_payments(sale_id,line)
      )`);
      const refund = db.prepare("INSERT INTO workspace_sale_reversal_refunds VALUES (?,?,?,?,?,?,?,?,?)");
      const refundDate = saleToday();
      const reference = text(form.get("refundReference"),150);
      for (const payment of review.payments) refund.run(id,payment.line,payment.account_id,payment.account,payment.method,payment.amount,refundDate,owner.id,reference);
    }
    restoreSaleLaptops(review.units);
    return { id,draft };
  });
}

/** @param {number} id */
export function salePaymentCorrections(id) {
  return !saleTableExists("workspace_sale_payment_corrections") ? [] : /** @type {{
    id:number,line:number,reason:string,author:string,corrected_at:number,previous:string,updated:string
  }[]} */ (staffDb().prepare(`
    SELECT c.id,c.line,c.reason,u.name AS author,c.corrected_at,c.previous,c.updated FROM workspace_sale_payment_corrections c
    JOIN workspace_users u ON u.id=c.corrected_by WHERE c.sale_id=? ORDER BY c.id DESC
  `).all(id));
}

/** @param {string} session @param {FormData} form */
export function correctSalePayment(session, form) {
  const id = Number(form.get("sale"));
  const line = Number(form.get("line"));
  const version = Number(form.get("version"));
  const accountId = Number(form.get("account"));
  const amount = money(form.get("amount"));
  const date = String(form.get("date") ?? "");
  const reason = text(form.get("reason"),500);
  const remarks = text(form.get("remarks"),500);
  if (![id,line,version,accountId].every(Number.isSafeInteger) || id<=0 || line<=0 || version<0 || !reason || !amount || !validDate(date)) {
    return { error: "Enter a valid payment amount, date, account and reason." };
  }
  return transact(() => {
    const owner = workspaceSession(session);
    if (owner?.role !== "Owner / Super Admin") return { error: "Owner access is required to edit a payment." };
    const db = staffDb();
    if (!saleTableExists("workspace_sales") || saleVoid(id)) return { error: "This sale cannot be edited." };
    initializeSales();
    if (saleReplacements(id).length) return { error: "Payments and voids are locked for sales linked to a replacement or refund." };
    const sale = db.prepare("SELECT total,received,outstanding,sold_on,location,expected_on,outstanding_reason FROM workspace_sales WHERE id=?").get(id);
    const payment = db.prepare(`
      SELECT p.*,coalesce(saved.name,a.name) AS account FROM workspace_sale_payments p
      JOIN workspace_payment_accounts a ON a.id=p.account_id
      LEFT JOIN workspace_sale_payment_account_names saved ON saved.sale_id=p.sale_id AND saved.line=p.line
      WHERE p.sale_id=? AND p.line=?
        AND NOT EXISTS (SELECT 1 FROM workspace_sale_payment_deletions d WHERE d.sale_id=p.sale_id AND d.line=p.line)
    `).get(id,line);
    if (!sale || !payment) return { error: "Payment not found." };
    const account = salePaymentAccounts().find((item) => item.id === accountId && paymentAccountAt(item,String(sale.location)));
    if (!account && accountId !== Number(payment.account_id)) return { error: "The receiving account must belong to the sale location." };
    if((account?.requiresRemarks||!account&&payment.method==="Other"&&String(payment.account).trim().toLowerCase()==="other")&&!remarks) {
      return {error:"Enter the receiving account name in Remarks for Other."};
    }
    if (date < String(sale.sold_on) && date !== payment.received_on) return { error: "The payment date cannot be before the sale date." };
    const received = Number(sale.received) - Number(payment.amount) + amount;
    const balance = Number(sale.total) - received;
    if (balance < 0) return { error: "Payments exceed the sale total." };
    const expected = text(form.get("expectedDate"),10) || sale.expected_on;
    const followUp = expected === sale.sold_on ? null : text(form.get("outstandingReason"),500) || sale.outstanding_reason;
    if (balance > 0 && (!validDate(expected) || String(expected) < String(sale.sold_on))) {
      return {error:"Enter a payment date on or after the sale date."};
    }
    if (balance > 0 && expected !== sale.sold_on && !followUp &&
        (expected !== sale.expected_on || Number(sale.outstanding) === 0)) {
      return {error:"Enter a delay reason when the payment date differs from the sale date."};
    }
    const before = { account: String(payment.account), method: String(payment.method), amount: Number(payment.amount), date: String(payment.received_on), remarks: String(payment.remarks), balance: Number(sale.outstanding), expected: sale.expected_on, followUp: sale.outstanding_reason };
    const accountChanged = accountId !== Number(payment.account_id);
    const after = { account: accountChanged ? account?.name : before.account, method: accountChanged ? account?.method : before.method,
      amount,date,remarks,balance,expected,followUp };
    if (!accountChanged && JSON.stringify(before) === JSON.stringify(after)) return { id };
    const previousEdit = salePaymentCorrections(id).find((item) => item.line === line);
    if (version !== (previousEdit?.id ?? 0)) return { error: "This payment was edited. Reload the sale before saving." };
    db.exec(`CREATE TABLE IF NOT EXISTS workspace_sale_payment_corrections (
      id INTEGER PRIMARY KEY, sale_id INTEGER NOT NULL, line INTEGER NOT NULL, corrected_by INTEGER NOT NULL REFERENCES workspace_users(id),
      corrected_at INTEGER NOT NULL, reason TEXT NOT NULL, previous TEXT NOT NULL CHECK(json_valid(previous)),
      updated TEXT NOT NULL CHECK(json_valid(updated)), FOREIGN KEY(sale_id,line) REFERENCES workspace_sale_payments(sale_id,line)
    )`);
    db.prepare("UPDATE workspace_sale_payments SET account_id=?,method=?,amount=?,received_on=?,remarks=? WHERE sale_id=? AND line=?")
      .run(accountId,after.method,amount,date,remarks,id,line);
    if (accountChanged && account) db.prepare(`INSERT INTO workspace_sale_payment_account_names VALUES (?,?,?)
      ON CONFLICT(sale_id,line) DO UPDATE SET name=excluded.name`).run(id,line,account.name);
    db.prepare("UPDATE workspace_sales SET received=?,outstanding=?,expected_on=?,outstanding_reason=? WHERE id=?").run(received,balance,expected,followUp,id);
    db.prepare("INSERT INTO workspace_sale_payment_corrections (sale_id,line,corrected_by,corrected_at,reason,previous,updated) VALUES (?,?,?,unixepoch(),?,?,?)")
      .run(id,line,owner.id,reason,JSON.stringify(before),JSON.stringify(after));
    return { id };
  });
}


/** @param {string} session @param {FormData} form */
export function deleteSalePayment(session, form) {
  const id = Number(form.get("sale"));
  const line = Number(form.get("line"));
  const version = Number(form.get("version"));
  const reason = text(form.get("reason"),500);
  if (![id,line,version].every(Number.isSafeInteger) || id<=0 || line<=0 || version<0 || !reason) {
    return { error: "Select a reason for deleting the payment." };
  }
  return transact(() => {
    const owner = workspaceSession(session);
    if (owner?.role !== "Owner / Super Admin") return { error: "Owner access is required to delete a payment." };
    const db = staffDb();
    if (!saleTableExists("workspace_sales") || saleVoid(id)) return { error: "This sale cannot be edited." };
    initializeSales();
    if (saleReplacements(id).length) return { error: "Payments and voids are locked for sales linked to a replacement or refund." };
    if (db.prepare("SELECT 1 FROM workspace_sale_payment_deletions WHERE sale_id=? AND line=?").get(id,line)) return { id };
    const deletions = permanentDeletionScope(`sale-payment:${id}`);
    if (deletions.has(line)) return {id};
    const payment = db.prepare("SELECT amount FROM workspace_sale_payments WHERE sale_id=? AND line=?").get(id,line);
    if (!payment) return { error: "Payment not found." };
    const previousEdit = salePaymentCorrections(id).find((item) => item.line === line);
    if (version !== (previousEdit?.id ?? 0)) return { error: "This payment was edited. Reload the sale before deleting it." };
    const update = db.prepare(`
      UPDATE workspace_sales SET received=received-?,outstanding=outstanding+?
      WHERE id=? AND received>=?
    `).run(payment.amount,payment.amount,id,payment.amount);
    if (!update.changes) return { error: "The recorded payments do not match the sale total." };
    const request = saleTableExists("workspace_sale_balance_requests")
      ? db.prepare("SELECT request_id FROM workspace_sale_balance_requests WHERE sale_id=? AND line=?").get(id,line)?.request_id : null;
    for (const table of ["workspace_sale_payment_corrections","workspace_sale_balance_requests","workspace_sale_payment_account_names"]) {
      if (saleTableExists(table)) db.prepare(`DELETE FROM ${table} WHERE sale_id=? AND line=?`).run(id,line);
    }
    deletions.save(line,request ? String(request) : null);
    db.prepare("DELETE FROM workspace_sale_payments WHERE sale_id=? AND line=?").run(id,line);
    return { id };
  });
}

function initializeReplacements() {
  staffDb().exec(`
    CREATE TABLE IF NOT EXISTS workspace_replacements (
      id INTEGER PRIMARY KEY, request_id TEXT NOT NULL UNIQUE,
      original_sale_id INTEGER NOT NULL REFERENCES workspace_sales(id),
      replacement_sale_id INTEGER UNIQUE REFERENCES workspace_sales(id),
      token TEXT NOT NULL REFERENCES inventory_units(token),
      replacement_token TEXT REFERENCES inventory_units(token),
      occurred_on TEXT NOT NULL, location TEXT NOT NULL, reason TEXT NOT NULL,
      actor INTEGER NOT NULL REFERENCES workspace_users(id),
      credit INTEGER NOT NULL, applied INTEGER NOT NULL, canceled_balance INTEGER NOT NULL,
      refund_account_id INTEGER REFERENCES workspace_payment_accounts(id),
      refund_account_name TEXT, refund_method TEXT, reference TEXT NOT NULL,
      UNIQUE(original_sale_id, token)
    );
    CREATE TABLE IF NOT EXISTS workspace_refund_deletions (
      request_id TEXT PRIMARY KEY, sale_id INTEGER NOT NULL REFERENCES workspace_sales(id),
      reason TEXT NOT NULL, deleted_at INTEGER NOT NULL, deleted_by INTEGER NOT NULL REFERENCES workspace_users(id),
      refund_snapshot TEXT NOT NULL CHECK(json_valid(refund_snapshot)),
      stock_snapshot TEXT NOT NULL CHECK(json_valid(stock_snapshot))
    );
  `);
}

/** @typedef {{id:number,request_id:string,original_sale_id:number,replacement_sale_id:number|null,token:string,replacement_token:string|null,occurred_on:string,location:string,reason:string,credit:number,applied:number,canceled_balance:number,refund_account_id:number|null,refund_account_name:string|null,refund_method:string|null,reference:string}} Replacement */

/** @param {number} id */
export function saleReplacements(id) {
  return saleTableExists("workspace_replacements") ? /** @type {Replacement[]} */ (staffDb().prepare(`
    SELECT * FROM workspace_replacements WHERE original_sale_id=? OR replacement_sale_id=? ORDER BY id
  `).all(id,id)) : [];
}

/** @param {number} limit @param {number} offset */
export function replacementHistory(limit, offset) {
  const db = staffDb();
  const sources = [];
  const hasSales = saleTableExists("workspace_sales");
  const hasSettlements = saleTableExists("workspace_replacements");
  if (hasSettlements) sources.push(`
    SELECT r.id,r.request_id AS request,'settlement' AS source,r.occurred_on,r.token,r.replacement_token,r.original_sale_id,r.replacement_sale_id,
      json_extract(s.customer_snapshot,'$.name') AS customer,
      CASE WHEN r.refund_account_id IS NOT NULL THEN r.credit-r.applied ELSE 0 END AS refund,
      r.refund_account_name AS refund_account
    FROM workspace_replacements r JOIN workspace_sales s ON s.id=r.original_sale_id
  `);
  if (saleTableExists("workspace_inventory_returns")) {
    const linked = db.prepare("SELECT 1 FROM pragma_table_info('workspace_inventory_returns') WHERE name='sale_id'").get();
    sources.push(`
      SELECT r.id,NULL AS request,'stock' AS source,r.occurred_on,r.token,r.replacement_token,
        ${linked && hasSales ? "s.id" : "NULL"} AS original_sale_id,NULL AS replacement_sale_id,
        ${linked && hasSales ? "json_extract(s.customer_snapshot,'$.name')" : "NULL"} AS customer,
        0 AS refund,NULL AS refund_account
      FROM workspace_inventory_returns r
      ${linked && hasSales ? "LEFT JOIN workspace_sales s ON s.id=r.sale_id" : ""}
      ${hasSettlements && linked ? "WHERE NOT EXISTS (SELECT 1 FROM workspace_replacements x WHERE x.original_sale_id=r.sale_id AND x.token=r.token)" : ""}
    `);
  }
  if (!sources.length) return [];
  return /** @type {{id:number;request:string|null;source:string;occurred_on:string;token:string;replacement_token:string|null;original_sale_id:number|null;replacement_sale_id:number|null;customer:string|null;refund:number;refund_account:string|null}[]} */ (
    db.prepare(`
      SELECT * FROM (${sources.join(" UNION ALL ")}) AS history
      ORDER BY occurred_on DESC,id DESC,source
      LIMIT ? OFFSET ?
    `).all(limit,offset)
  );
}

/**
 * @param {string} customer @param {string} model @param {number} [id]
 * @param {{query:string,limit:number,offset:number}} [history]
 */
export function replacementCandidates(customer, model, id, history) {
  if (!saleTableExists("workspace_sale_lines")) return [];
  const returns = saleTableExists("workspace_inventory_returns");
  const linkedReturns = returns && staffDb().prepare("SELECT 1 FROM pragma_table_info('workspace_inventory_returns') WHERE name='sale_id'").get();
  const settlements = saleTableExists("workspace_replacements");
  const previous = settlements ? `AND NOT EXISTS (SELECT 1 FROM workspace_replacements r WHERE r.original_sale_id=s.id AND r.token=l.stock_id)` : "";
  const canceled = settlements ? `(SELECT coalesce(sum(canceled_balance),0) FROM workspace_replacements WHERE original_sale_id=s.id)` : "0";
  const credited = settlements ? `(SELECT coalesce(sum(credit),0) FROM workspace_replacements WHERE original_sale_id=s.id)` : "0";
  const legacyReplacement = settlements ? `OR EXISTS (SELECT 1 FROM workspace_replacements WHERE replacement_sale_id=s.id)` : "";
  const installedUpgradeValue = `coalesce((SELECT sum(unit_price * quantity) FROM workspace_sale_lines
    WHERE sale_id=s.id AND kind='quantity' AND category IN ('RAM','SSD')
      AND (json_extract(snapshot,'$.installedOn')=l.stock_id ${legacyReplacement})),0)`;
  const returned = settlements ? "EXISTS (SELECT 1 FROM workspace_replacements r WHERE r.original_sale_id=s.id AND r.token=l.stock_id)" : "0";
  const db = staffDb();
  return /** @type {{id:number,token:string,model:string,configuration:string,serial:string,condition:string,customer:string,phone:string,email:string,customerLocation:string,reference:string,date:string,location:string,total:number,received:number,outstanding:number,credit:number,canceled:number,eligible:number,returned:number}[]} */ (db.prepare(`
    WITH candidates AS (
      SELECT s.id,l.stock_id AS token,
        coalesce(nullif(json_extract(l.snapshot,'$.name'),''),json_extract(i.source_fields,'$.Model'),'') AS model,
        coalesce(json_extract(l.snapshot,'$.configuration'),'') AS configuration,
        coalesce(json_extract(l.snapshot,'$.serial'),i.serial,'') AS serial,
        coalesce(json_extract(l.snapshot,'$.condition'),'') AS condition,
        coalesce(json_extract(s.customer_snapshot,'$.email'),'') AS email,
        coalesce(json_extract(s.customer_snapshot,'$.location'),'') AS customerLocation,
        coalesce(json_extract(s.customer_snapshot,'$.reference'),'') AS reference,
        json_extract(s.customer_snapshot,'$.name') AS customer,
        json_extract(s.customer_snapshot,'$.phone') AS phone,
        s.sold_on AS date,s.location,s.total,s.received,s.outstanding,
        ${returned} AS returned,
        CASE WHEN i.status='Sold' ${previous}
          ${returns ? `AND NOT EXISTS (SELECT 1 FROM workspace_inventory_returns r WHERE r.token=i.token
            AND (r.recorded_at>s.posted_at ${linkedReturns ? "OR r.sale_id=s.id" : ""}))` : ""}
          AND NOT EXISTS (
            SELECT 1 FROM workspace_sale_lines later JOIN workspace_sales newer ON newer.id=later.sale_id
            WHERE later.kind='laptop' AND later.stock_id=l.stock_id AND newer.id>s.id
              AND NOT EXISTS(SELECT 1 FROM workspace_sale_voids v WHERE v.sale_id=newer.id)
          )
        THEN 1 ELSE 0 END AS eligible,
        max(0,s.received-${credited}) AS available,
        l.unit_price + (${installedUpgradeValue}) - coalesce(CAST(round((s.discount-${canceled}) * 1.0 * l.unit_price / nullif(s.subtotal,0)) AS INTEGER),0) AS value
      FROM workspace_sale_lines l JOIN workspace_sales s ON s.id=l.sale_id
      LEFT JOIN inventory_units i ON i.token=l.stock_id
      WHERE l.kind='laptop' AND NOT EXISTS(SELECT 1 FROM workspace_sale_voids v WHERE v.sale_id=s.id)
        ${id ? "AND s.id=?" : ""}
    )
    SELECT id,token,model,configuration,serial,condition,customer,phone,email,customerLocation,reference,date,location,
      total,received,outstanding,eligible,returned,
      min(available,max(0,value-outstanding)) AS credit,
      min(value,outstanding) AS canceled
    FROM candidates WHERE ${history
      ? "(instr(lower(customer),lower(?))>0 OR instr(lower(model),lower(?))>0)"
      : "eligible=1 AND instr(lower(customer),lower(?))>0 AND instr(lower(model),lower(?))>0"}
    ORDER BY id DESC,token LIMIT ? OFFSET ?
  `).all(...(id ? [id] : []),...(history ? [history.query,history.query] : [customer,model]),history?.limit ?? 100,history?.offset ?? 0));
}

/** @typedef {{key:string,token:string,date:string,location:string,total:number|null,customer:string,phone:string,model:string,brand:string,configuration:string,condition:string,serial:string}} ImportedReplacement */

/** @param {ImportedReplacement} source */
export function importedReplacementAvailable(source) {
  if (!saleLocations.includes(source.location)) return false;
  const db = staffDb();
  if (!db.prepare("SELECT 1 FROM inventory_units WHERE token=? AND status='Sold'").get(source.token)) return false;
  if (saleTableExists("workspace_sale_lines") && db.prepare(`
    SELECT 1 FROM workspace_sale_lines l JOIN workspace_sales s ON s.id=l.sale_id
    WHERE l.kind='laptop' AND l.stock_id=? COLLATE NOCASE AND s.sold_on>=?
      AND NOT EXISTS (SELECT 1 FROM workspace_sale_voids v WHERE v.sale_id=s.id)
  `).get(source.token,source.date)) return false;
  if (saleTableExists("workspace_inventory_returns") && db.prepare(`
    SELECT 1 FROM workspace_inventory_returns WHERE token=? COLLATE NOCASE AND occurred_on>=?
  `).get(source.token,source.date)) return false;
  return true;
}

/** @param {ImportedReplacement} source @param {{id:number}} owner @param {string} token @param {number} total @param {number} received */
function recordImportedOriginal(source, owner, token, total, received) {
  const db = staffDb();
  const customer = {name:source.customer || "Customer details unavailable",phone:source.phone,email:"",location:"",
    reference:"",bargaining:"",remarks:""};
  const customerId = Number(db.prepare(`
    INSERT INTO workspace_customers (phone,name,location,email,bargaining) VALUES (?,?,'','','')
    ON CONFLICT(phone) DO UPDATE SET name=workspace_customers.name RETURNING id
  `).get(source.phone || `outside:${source.key}`,customer.name)?.id);
  const id = Number(db.prepare(`
    INSERT INTO workspace_sales (id,request_id,sold_on,posted_at,location,seller_id,customer_id,customer_snapshot,subtotal,discount,total,received,outstanding)
    VALUES (?,?,?,unixepoch(),?,?,?,?,?,0,?,?,?)
  `).run(nextSaleId(),source.key,source.date,source.location,owner.id,customerId,JSON.stringify(customer),total,total,received,total-received).lastInsertRowid);
  const {brand,model,configuration,condition,serial} = source;
  db.prepare("INSERT INTO workspace_sale_lines VALUES (?,1,'laptop',?,'Laptop',1,?,?)")
    .run(id,token,total,JSON.stringify({name:[brand,model].filter(Boolean).join(" "),brand,model,configuration,condition,serial,stockLocation:source.location}));
  return id;
}

/**
 * @param {string} session @param {FormData} form
 * @param {(owner: {id:number;role:string}, form: FormData, settlement: {originalSaleId:number;replacementSaleId?:number}) => string} returnStock
 * @param {ImportedReplacement} [imported]
 */
export function postWorkspaceReplacement(session, form, returnStock, imported) {
  let id = Number(form.get("sale"));
  const request = String(form.get("request") ?? "");
  const token = text(form.get("token"),100);
  const date = String(form.get("date") ?? "");
  const reason = text(form.get("reason"),500);
  const reference = text(form.get("reference"),150);
  const mode = form.get("mode");
  const replacement = mode === "exchange" ? text(form.get("replacement"),100) : "";
  if ((!imported && (!Number.isSafeInteger(id) || id <= 0)) || !validDraftId(request) || !token || !validDate(date) || !reason ||
      !["exchange","refund"].includes(String(mode)) || (mode === "exchange" && !replacement)) {
    return { error: "Choose a sold laptop, transaction date, reason and replacement or refund." };
  }
  const db = staffDb();
  class SettlementError extends Error {}
  try {
    return transact(() => {
      const owner = workspaceSession(session);
      if (owner?.role !== "Owner / Super Admin") return { error: "Owner access is required." };
      initializeSales();
      initializeReplacements();
      if (permanentDeletionScope("refund").has(request) || db.prepare("SELECT 1 FROM workspace_refund_deletions WHERE request_id=?").get(request)) {
        return { error: "That refund was deleted. Start a new return to record a correction." };
      }
      const existing = db.prepare("SELECT original_sale_id,replacement_sale_id,token,actor FROM workspace_replacements WHERE request_id=?").get(request);
      if (existing) {
        const originalId = imported ? db.prepare("SELECT id FROM workspace_sales WHERE request_id=?").get(imported.key)?.id : id;
        if (existing.actor !== owner.id || existing.original_sale_id !== originalId || existing.token !== token) return { error: "Start a new replacement request." };
        return { id: Number(existing.replacement_sale_id || originalId), exchange: Boolean(existing.replacement_sale_id) };
      }
      if (imported && (imported.token.toLowerCase() !== token.toLowerCase() || !importedReplacementAvailable(imported))) {
        return { error: "This imported laptop is no longer eligible for return." };
      }
      const importedTotal = imported ? imported.total ?? money(form.get("originalTotal")) : undefined;
      const importedPaid = imported ? money(form.get("originalPaid")) : undefined;
      if (imported && (!importedTotal || importedPaid === undefined || importedPaid > importedTotal)) {
        return { error: "Confirm the original sale price and the amount the customer actually paid." };
      }
      const original = imported && importedTotal && importedPaid !== undefined
        ? {date:imported.date,location:imported.location,credit:importedPaid,canceled:importedTotal-importedPaid}
        : replacementCandidates("", "", id).find((item) => item.token === token);
      if (!original || date < original.date) return { error: "The laptop is no longer eligible or the date precedes the original sale." };
      if (form.get("credit") !== String(original.credit) || form.get("canceled") !== String(original.canceled)) {
        return { error: "The original sale balance changed. Reload and review the return credit." };
      }
      const location = original.location;
      const accounts = salePaymentAccounts().filter((account) => paymentAccountAt(account,location));
      const items = [];
      const upgrades = {};
      if (replacement) {
        if (!eligibleSaleLaptops(location).some((item) => item.token === replacement)) return { error: "Choose an available replacement token at the original sale location." };
        items.push({ kind: "laptop", id: replacement, quantity: 1, price: String(form.get("price") ?? "") });
        const products = quantityProducts();
        for (const category of ["RAM","SSD"]) {
          const stockId = text(form.get(category),100);
          if (!stockId) continue;
          const product = products.find((item) => item.id === stockId && item.category === category);
          if (!product) {
            return { error: `Select an available ${category} upgrade.` };
          }
          if (product.specifications.Capacity) upgrades[category] = product.specifications.Capacity;
          items.push({ kind: "quantity", id: stockId, quantity: 1, price: String(form.get(category+"Price") ?? "") });
        }
      }
      const total = items.reduce((sum,item) => sum + (money(item.price) ?? 0),0);
      if (items.some((item) => !money(item.price))) return { error: "Enter a positive price for the replacement and every selected upgrade." };
      if (form.get("total") !== String(total)) return { error: "Review the replacement amount and submit again." };
      const applied = Math.min(original.credit,total);
      const refund = original.credit-applied;
      const payout = accounts.find((account) => account.id === Number(form.get("refundAccount")));
      if (refund && !payout) return { error: "Choose the account that will pay the refund." };
      if (imported && importedTotal && importedPaid !== undefined) id = recordImportedOriginal(imported,owner,token,importedTotal,importedPaid);
      const sale = db.prepare("SELECT customer_id,customer_snapshot FROM workspace_sales WHERE id=?").get(id);
      if (!sale) throw new SettlementError("The original sale is unavailable.");
      let replacementSaleId;
      if (replacement) {
        const result = writeWorkspaceSale(session, { request,date,location,items,payments:[] }, JSON.parse(String(sale.customer_snapshot)), false, {
          customerId:Number(sale.customer_id),credit:original.credit,account:Number(form.get("paymentAccount")),reference,upgrades,
        });
        if (!result.id) throw new SettlementError(result.error || "The replacement sale could not be posted.");
        if (result.total !== total) throw new SettlementError("Start a new replacement request.");
        replacementSaleId = result.id;
      }
      form.set("location",location);
      form.set("reference",`SALE-${id}${replacementSaleId ? ` → SALE-${replacementSaleId}` : ""}`);
      form.set("replacement",replacement);
      const stockError = returnStock(owner,form,{originalSaleId:id,replacementSaleId});
      if (stockError) throw new SettlementError(stockError);
      if (original.canceled) db.prepare(`
        UPDATE workspace_sales SET discount=discount+?,total=total-?,outstanding=outstanding-? WHERE id=?
      `).run(original.canceled,original.canceled,original.canceled,id);
      db.prepare(`
        INSERT INTO workspace_replacements (request_id,original_sale_id,replacement_sale_id,token,replacement_token,occurred_on,
          location,reason,actor,credit,applied,canceled_balance,refund_account_id,refund_account_name,refund_method,reference)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      `).run(request,id,replacementSaleId??null,token,replacement||null,date,location,reason,owner.id,
        original.credit,applied,original.canceled,refund?payout?.id??null:null,refund?payout?.name??null:null,refund?payout?.method??null:null,reference);
      assignDocumentReference(refund?"refund":"replacement",request,refund?"REF":"RET");
      return { id: replacementSaleId ?? id, exchange: Boolean(replacementSaleId) };
    });
  } catch (error) {
    if (error instanceof SettlementError) return { error: error.message };
    throw error;
  }
}

/** @param {string} session @param {FormData} form */
export function deleteWorkspaceRefund(session, form) {
  const id = Number(form.get("sale"));
  const request = String(form.get("request") ?? "");
  const reason = text(form.get("reason"),500);
  if (!Number.isSafeInteger(id) || id <= 0 || !validDraftId(request) || !reason) return {error:"Enter a reason for deleting this refund."};

  return transact(() => {
    const owner = workspaceSession(session);
    if (owner?.role !== "Owner / Super Admin") return {error:"Owner access is required to delete a refund."};
    if (!saleTableExists("workspace_replacements") || saleVoid(id)) return {error:"This refund is unavailable."};
    initializeReplacements();
    const db = staffDb();
    const deletions = permanentDeletionScope("refund");
    if (deletions.has(request) || db.prepare("SELECT 1 FROM workspace_refund_deletions WHERE sale_id=? AND request_id=?").get(id,request)) return {id};
    const refund = db.prepare(`
      SELECT * FROM workspace_replacements WHERE (original_sale_id=? OR replacement_sale_id=?) AND request_id=? AND credit>applied
    `).get(id,id,request);
    if (!refund) return {error:"Choose a refund entry on this sale."};
    if (!refund.refund_account_id) return {id};
    if (refund.replacement_sale_id) {
      db.prepare(`
        UPDATE workspace_replacements SET refund_account_id=NULL,refund_account_name=NULL,refund_method=NULL,reference=''
        WHERE request_id=?
      `).run(request);
      return {id};
    }
    const token = String(refund.token);
    const stock = db.prepare(`
      SELECT * FROM workspace_inventory_returns WHERE token=? COLLATE NOCASE
      ORDER BY recorded_at DESC,id DESC LIMIT 1
    `).get(token);
    const unit = db.prepare("SELECT status,location,updated_at,source_fields FROM inventory_units WHERE token=?").get(token);
    if (!stock || stock.sale_id !== id || stock.replacement_token || stock.occurred_on !== refund.occurred_on ||
        !unit || unit.status !== "Inspection Pending" || unit.location !== stock.location || unit.updated_at !== stock.recorded_at) {
      return {error:"The returned laptop has changed since the refund. This entry cannot be safely deleted."};
    }
    if (saleTableExists("workspace_service_jobs") && db.prepare(`
      SELECT 1 FROM workspace_service_jobs WHERE device_id=?
      AND status NOT IN ('Delivered','Returned Without Repair','Deleted','Service Done')
    `).get(`token:${token.toLowerCase()}`)) return {error:"Close the laptop's open service job before deleting the refund."};

    const {before} = JSON.parse(String(stock.returned));
    if (before?.Status !== "Sold") return {error:"The original stock status could not be verified."};
    const fields = JSON.parse(String(unit.source_fields ?? "{}"));
    if (fields.Condition !== "Service") return {error:"The returned laptop condition changed after the refund."};
    if (before.Condition) fields.Condition = before.Condition;
    else delete fields.Condition;

    deletions.save(request);
    const canceled = Number(refund.canceled_balance);
    if (canceled) db.prepare(`
      UPDATE workspace_sales SET discount=discount-?,total=total+?,outstanding=outstanding+? WHERE id=?
    `).run(canceled,canceled,canceled,id);
    const original = db.prepare("SELECT posted_at FROM workspace_sales WHERE id=?").get(id);
    const updatedAt = Number(before.UpdatedAt ?? original?.posted_at);
    db.prepare("UPDATE inventory_units SET status='Sold',location=?,source_fields=?,updated_at=? WHERE token=?")
      .run(before.Location || null,JSON.stringify(fields),updatedAt,token);
    db.prepare("DELETE FROM workspace_inventory_returns WHERE id=?").run(Number(stock.id));
    db.prepare("DELETE FROM workspace_replacements WHERE request_id=?").run(request);
    return {id};
  });
}

/** @param {number} id */
export function saleRefundDeletions(id) {
  return saleTableExists("workspace_refund_deletions") ? /** @type {{request_id:string,reason:string,deleted_at:number,author:string,amount:number}[]} */ (
    staffDb().prepare(`
      SELECT d.request_id,d.reason,d.deleted_at,u.name AS author,json_extract(d.refund_snapshot,'$.credit') AS amount
      FROM workspace_refund_deletions d JOIN workspace_users u ON u.id=d.deleted_by
      WHERE d.sale_id=? ORDER BY d.deleted_at DESC
    `).all(id)
  ) : [];
}

/** @param {string} location @param {string} from @param {string} to */
export function saleAccountActivity(location, from, to) {
  if (!saleTableExists("workspace_sale_payments")) return [];
  const refunds = saleTableExists("workspace_replacements") ? `
    UNION ALL
    SELECT r.refund_account_id,r.location,r.occurred_on,0,r.credit-r.applied
    FROM workspace_replacements r WHERE r.refund_account_id IS NOT NULL
  ` : "";
  const reversals = saleTableExists("workspace_sale_reversal_refunds");
  const reversalRefunds = reversals ? `
    UNION ALL
    SELECT r.account_id,s.location,r.occurred_on,0,r.amount
    FROM workspace_sale_reversal_refunds r JOIN workspace_sales s ON s.id=r.sale_id
  ` : "";
  return /** @type {{id:number,name:string,method:string,location:string,received:number,refunded:number}[]} */ (staffDb().prepare(`
    WITH movements(account_id,location,occurred_on,received,refunded) AS (
      SELECT p.account_id,s.location,p.received_on,p.amount,0 FROM workspace_sale_payments p
      JOIN workspace_sales s ON s.id=p.sale_id
      WHERE NOT EXISTS (SELECT 1 FROM workspace_sale_payment_deletions d WHERE d.sale_id=p.sale_id AND d.line=p.line)
        AND (NOT EXISTS (SELECT 1 FROM workspace_sale_voids v WHERE v.sale_id=p.sale_id)
          ${reversals ? "OR EXISTS (SELECT 1 FROM workspace_sale_reversal_refunds r WHERE r.sale_id=p.sale_id AND r.line=p.line)" : ""})
      ${refunds}
      ${reversalRefunds}
    )
    SELECT a.id,a.name,a.method,m.location,sum(m.received) AS received,sum(m.refunded) AS refunded
    FROM movements m JOIN workspace_payment_accounts a ON a.id=m.account_id
    WHERE (?='' OR m.location=?) AND (?='' OR m.occurred_on>=?) AND (?='' OR m.occurred_on<=?)
    GROUP BY a.id,m.location ORDER BY m.location,a.name,a.id
  `).all(location,location,from,from,to,to));
}
