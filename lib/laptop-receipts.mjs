import { laptopTokenError,planLaptopTokens } from "./laptop-token-plan.mjs";
import { processorBrand,processorGeneration } from "./processor-generation.mjs";
import { canUseLocation,canConfirmWorkspaceOperation,administrativeAudit,configuredQC,masterOptions,masterOriginal,transactionLocationsFor } from "./workspace-policy.mjs";
import { registerStockReceiptBatch,registerStockReceipt, stockReceiptVoided } from "./stock-receipt-references.mjs";
import { workspaceSession } from "./admin-workspace.mjs";
import { readStockFields, stockFieldLayouts } from "./stock-categories.mjs";
import { permanentDeletionScope, staffDb, transact } from "./staff-db.mjs";

export const receiptLocations = ["Warehouse", "Bangalore store", "Chennai store"];
export const receiptConditions = ["Service", "Excellent", "Good", "Fair"];

export const receiptSpecificationFields = {
  brand: "Brand", series: "Series", model: "Model",
  variant: "Variant", processor: "Processor", processorBrand: "Processor Brand", ram: "RAM",
  ramUpgrade: "RAM Upgrade Option", ssd: "SSD", screen: "Screen Size", resolution: "Resolution",
  touch: "Touch / NOn Touch", backlight: "Keyboard BL", graphics: "Graphics",
};

/** @param {FormData} form */
export function stockReceiptPrices(form) {
  const prices=Object.fromEntries(["Offer Price","Final Price"].flatMap(key=>{
    const value=String(form.get(key)??"").trim();
    return !value||/^none$/i.test(value)?[]:[[key,value]];
  }));
  return Object.values(prices).every(value=>/^\d{1,8}(?:\.\d{1,2})?$/.test(value))?prices:null;
}

/** @param {FormData} form */
export function parseLaptopReceipt(form) {
  const get = (/** @type {string} */ key) => String(form.get(key) ?? "").trim();
  const request = get("request");
  const quantity = Number(get("quantity"));
  const location = get("location");
  const label=get("condition");
  const condition=masterOriginal("Product Conditions",label);
  const date = get("date");
  const rawSerials = get("serials");
  const perUnit = form.getAll("unitSerial").map((serial) => String(serial).trim());
  const serials = perUnit.length ? perUnit : (rawSerials ? rawSerials.split(/[,\n]/).map((serial) => serial.trim()).filter(Boolean) : []);
  const providedSerials = serials.filter(Boolean);
  const unitTokens = form.getAll("unitToken").map((token) => String(token).trim());
  const unitRemarks = form.getAll("unitRemarks").map((remark) => String(remark).trim());
  const specifications = Object.fromEntries(Object.entries(receiptSpecificationFields).map(([key, label]) => [label, get(key)]));
  if(!specifications.Processor)specifications.Processor=processorGeneration(specifications.Variant);
  if(!specifications["Processor Brand"])specifications["Processor Brand"]=processorBrand(specifications.Processor)||processorBrand(specifications.Variant);
  const prices=stockReceiptPrices(form);
  if(!prices)return {error:"Enter a valid offer and final price, or choose NONE."};
  const supplier = get("supplier");
  const reference = get("reference");
  const remarks = get("remarks");
  const purchaseCost = get("purchaseCost");
  const qc = get("qc") === "on";
  if (!/^[\da-f-]{36}$/i.test(request)) return { error: "Reload the receipt form before posting." };
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100) return { error: "Enter a quantity from 1 to 100." };
  const tokenError = laptopTokenError(unitTokens);
  if (unitTokens.length > quantity || tokenError) return {error:tokenError || "Enter one token number per laptop."};
  if (!transactionLocationsFor("receiving",receiptLocations).includes(location) || !masterOptions("Product Conditions",receiptConditions).includes(label)) return { error: "Select a valid condition and receiving location." };
  const parsedDate = new Date(`${date}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(parsedDate.valueOf()) || parsedDate.toISOString().slice(0, 10) !== date) {
    return { error: "Enter a valid receipt date." };
  }
  if (!specifications.Brand || !specifications.Model || !specifications.Variant || Object.values(specifications).some((value) => value.length > 150)) {
    return { error: "Enter brand, model and exact processor. Specification fields are limited to 150 characters." };
  }
  if (condition !== "Service" && (!qc || providedSerials.length !== quantity)) return { error: "Verified stock needs completed QC and one serial number per laptop." };
  if (serials.length > quantity || serials.some((serial) => serial.length > 80 || serial === "-") ||
      new Set(providedSerials.map((serial) => serial.toLowerCase())).size !== providedSerials.length || unitRemarks.length > quantity || unitRemarks.some((remark) => remark.length > 2000)) return { error: "Check the serial count and remove invalid or repeated serials." };
  if (supplier.length > 150 || reference.length > 150 || remarks.length > 2000 ||
      (purchaseCost && !/^\d{1,8}(?:\.\d{1,2})?$/.test(purchaseCost))) return { error: "Check the supplier, reference, remarks and purchase cost." };
  const status = condition === "Service" ? "Pending QC" : "On hand";
  return {
    receipt: { request, quantity, location, condition, date, serials, unitTokens, unitRemarks, specifications, prices, supplier, reference, remarks, status,
      costPaise: purchaseCost ? Math.round(Number(purchaseCost) * 100) : null },
  };
}

/**
 * @param {string} session
 * @param {FormData} form
 * @param {(actor:NonNullable<ReturnType<typeof workspaceSession>>, intake:{token:string;receipt:string;date:string;location:string;remarks:string})=>void} queueService
 * @param {(receipt:string,owner:number)=>void} [payment]
 */
export function postLaptopReceipt(session, form, queueService, payment) {
  return transact(()=>writeLaptopReceipt(session,form,queueService,payment));
}

/**
 * @param {string} session
 * @param {FormData[]} forms
 * @param {Parameters<typeof postLaptopReceipt>[2]} queueService
 * @param {Parameters<typeof postLaptopReceipt>[3]} [payment]
 */
export function postLaptopReceiptBatch(session,forms,queueService,payment) {
  const reservedTokens=forms.flatMap(form=>form.getAll("unitToken").map(value=>String(value).trim())).filter(Boolean);
  const error=laptopTokenError(reservedTokens);
  if(error)return {error};
  class InvalidReceipt extends Error {}
  try {
    return transact(()=>{
      const db=staffDb();
      if(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='workspace_laptop_receipts'").get()){
        const exists=db.prepare("SELECT 1 FROM workspace_laptop_receipts WHERE id=?");
        const posted=forms.filter(form=>exists.get(String(form.get("request")))).length;
        if(posted&&posted!==forms.length)throw new InvalidReceipt("Some models from this submission have already been posted. Start a new Stock IN entry.");
      }
      const receipts=forms.map((form,index)=>{
          const result=writeLaptopReceipt(session,form,queueService,index===0?payment:undefined,reservedTokens);
          if(result.error)throw new InvalidReceipt(`Model ${index+1}: ${result.error}`);
          return result;
        });
      if(forms.length>1)registerStockReceiptBatch(forms.map(form=>String(form.get("request"))));
      return {receipts};
    });
  }catch(error){
    if(error instanceof InvalidReceipt)return {error:error.message};
    throw error;
  }
}

/** @param {string} session @param {FormData} form
 * @param {Parameters<typeof postLaptopReceipt>[2]} queueService
 * @param {Parameters<typeof postLaptopReceipt>[3]} payment
 * @param {string[]} [reservedTokens]
 */
function writeLaptopReceipt(session,form,queueService,payment,reservedTokens=[]) {
  const parsed = parseLaptopReceipt(form);
  if (!parsed.receipt) return { error: parsed.error };
  const receipt = parsed.receipt;
  const db = staffDb();
  const owner = workspaceSession(session);
  if (!canConfirmWorkspaceOperation(owner,"Stock Operations")||
      !canUseLocation(owner,receipt.location)) return { error: "Stock IN confirmation access is required for this location." };

  db.exec(`
    CREATE TABLE IF NOT EXISTS workspace_token_sequence (
      id INTEGER PRIMARY KEY CHECK(id = 1), highest_issued INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS workspace_laptop_receipts (
      id TEXT PRIMARY KEY, received_on TEXT NOT NULL, received_at INTEGER NOT NULL,
      owner_id INTEGER NOT NULL REFERENCES workspace_users(id),
      quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND 100),
      first_token INTEGER NOT NULL, last_token INTEGER NOT NULL,
      location TEXT NOT NULL, supplier TEXT NOT NULL, purchase_reference TEXT NOT NULL,
      cost_paise INTEGER, remarks TEXT NOT NULL, specifications TEXT NOT NULL CHECK(json_valid(specifications))
    );
    CREATE TABLE IF NOT EXISTS workspace_laptop_receipt_units (
      token TEXT PRIMARY KEY REFERENCES inventory_units(token),
      receipt_id TEXT NOT NULL REFERENCES workspace_laptop_receipts(id)
    );
    CREATE TABLE IF NOT EXISTS workspace_inspection_tasks (
      token TEXT PRIMARY KEY REFERENCES workspace_laptop_receipt_units(token),
      created_at INTEGER NOT NULL, status TEXT NOT NULL CHECK(status IN ('Pending', 'Completed'))
    );
  `);
  if (permanentDeletionScope("stock-receipt").has(receipt.request)) return {error:"This receipt was permanently deleted."};
  const existing = db.prepare("SELECT first_token, last_token FROM workspace_laptop_receipts WHERE id = ? AND owner_id = ?").get(receipt.request, owner.id);
  if (existing && stockReceiptVoided(receipt.request)) return { error: "This receipt has been deleted. Start a new receipt." };
  if (existing) return {
    first: Number(existing.first_token), last: Number(existing.last_token),
    tokens: db.prepare("SELECT token FROM workspace_laptop_receipt_units WHERE receipt_id=? ORDER BY rowid")
      .all(receipt.request).map(row=>String(row.token)),
  };
  const layout = stockFieldLayouts().Laptop;
  const extra = readStockFields(form, layout?.fields ?? []);
  if (!extra.values) return { error: extra.error };
  for (const label of layout?.hidden ?? []) delete receipt.specifications[label];
  Object.assign(receipt.specifications, extra.values,receipt.prices);


  const findSerial = db.prepare(`
    SELECT token FROM inventory_units WHERE (status IS NULL OR status NOT IN ('Sold','Receipt voided')) AND lower(trim(serial)) = lower(?) LIMIT 1
  `);
  for (const serial of receipt.serials.filter(Boolean)) {
    const match = findSerial.get(serial);
    if (match) return { error: `A serial number is already assigned to token ${match.token}.` };
  }

  const checklist=receipt.status==="On hand"?configuredQC("Laptop"):[];
  const missing=checklist.find((item)=>item.required&&form.get("check:"+item.id)!=="yes");
  if(missing)return {error:`Complete the required QC check: ${missing.label}.`};
  const findToken = db.prepare("SELECT 1 FROM inventory_units WHERE token=? OR ltrim(token,'0')=? LIMIT 1");
  for (const token of receipt.unitTokens.filter(Boolean)) {
    if (findToken.get(token,token)) return {error:`Token ${token} already exists.`};
  }
  const tokens = planLaptopTokens(receipt.unitTokens,receipt.quantity,nextLaptopToken(),reservedTokens);
  const first = Math.min(...tokens.map(Number));
  const last = Math.max(...tokens.map(Number));
  const now = Math.floor(Date.now() / 1000);
  registerStockReceipt(receipt.request);
  db.prepare("INSERT INTO workspace_laptop_receipts VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .run(receipt.request, receipt.date, now, owner.id, receipt.quantity, first, last, receipt.location,
      receipt.supplier, receipt.reference, receipt.costPaise, receipt.remarks, JSON.stringify(receipt.specifications));
  payment?.(receipt.request,owner.id);
  if(checklist.length)administrativeAudit(owner.id,"Service & QC","Verify receiving checklist",receipt.request,null,
    checklist.map((item)=>({label:item.label,passed:form.get("check:"+item.id)==="yes"})));

  const insert = db.prepare(`
    INSERT INTO inventory_units (token, serial, location, status, remarks, updated_at, source_fields,final_price)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const link = db.prepare("INSERT INTO workspace_laptop_receipt_units VALUES (?, ?)");
  const inspection = db.prepare("INSERT INTO workspace_inspection_tasks VALUES (?, ?, 'Pending')");
  for (let index = 0; index < receipt.quantity; index++) {
    const token = tokens[index];
    const serial = receipt.serials[index] ?? "";
    const remarks = receipt.unitRemarks[index] || receipt.remarks;
    const fields = {
      ...receipt.specifications, "Token NO.": token, "Serial Number": serial,
      Location: receipt.location, Condition: receipt.condition, Remarks: remarks,
    };
    insert.run(token, serial, receipt.location, receipt.status, remarks, now, JSON.stringify(fields),receipt.prices["Final Price"]?Number(receipt.prices["Final Price"]):null);
    link.run(token, receipt.request);
    if (receipt.status === "Pending QC") {
      inspection.run(token, now);
      queueService(owner,{token,receipt:receipt.request,date:receipt.date,location:receipt.location,remarks});
    }
  }
  db.prepare(`
    INSERT INTO workspace_token_sequence VALUES (1, ?)
    ON CONFLICT(id) DO UPDATE SET highest_issued = max(highest_issued,excluded.highest_issued)
  `).run(last);
  return { first, last, tokens };
}


export function nextLaptopToken() {
  const db = staffDb();
  const hasSequence = db.prepare("SELECT 1 FROM sqlite_master WHERE name='workspace_token_sequence' AND type='table'").get();
  const sequence = hasSequence ? db.prepare("SELECT highest_issued FROM workspace_token_sequence WHERE id = 1").get() : undefined;
  const highest = db.prepare("SELECT max(CAST(token AS integer)) AS token FROM inventory_units WHERE token != '' AND token NOT GLOB '*[^0-9]*'").get();
  return Math.max(Number(sequence?.highest_issued ?? 0), Number(highest?.token ?? 0)) + 1;
}
