import { toyCatalog,toyOpeningLocation } from "./toy-catalog.mjs";
import { editableQuantityCategories } from "./transfer-eligibility.mjs";
import { monitorColumns,monitorSpecifications } from "./monitor-specifications.mjs";
import { assignedPriceFields,modelPrices,productPriceKey } from "./model-prices.mjs";
import { cpuSpecifications } from "./cpu-specifications.mjs";
import { canUseLocation,canConfirmWorkspaceOperation,administrativeAudit,configuredQC,adminSettings,masterOptions,transactionLocationsFor } from "./workspace-policy.mjs";
import { registerStockReceipt, stockReceiptVoided } from "./stock-receipt-references.mjs";
import { workspaceSession } from "./admin-workspace.mjs";
import { receiptLocations,stockReceiptPrices } from "./laptop-receipts.mjs";
import { customStockCategories, readStockFields, stockFieldLayouts } from "./stock-categories.mjs";
import { permanentDeletionScope, staffDb, transact } from "./staff-db.mjs";

export const quantityFields = {
  Toys: ["Model","Toy Category","MRP","Circle Listing Price","Wholesale Price"],
  Monitor: ["Brand","Model",...monitorColumns],
  CPU: ["Brand", "Series", "Model", "Processor Brand", "Processor", "RAM", "RAM Upgrade Option", "SSD", "Graphics", "Wi-Fi", "Ports"],
  RAM: ["Capacity", "RAM Type", "Frequency", "Form Factor"],
  SSD: ["Capacity", "SSD Type", "Interface", "Form Factor", "Health Percentage"],
  Keyboard: ["Brand", "Model"],
  Mouse: ["Brand", "Model"],
  Accessories: ["Brand", "Model"],
  "Spare Parts": ["Brand","Model","Type","Capacity","Form Factor"],
};

const prefixes = { Toys: "TOY", Monitor: "MON", CPU: "CPU", RAM: "RAM", SSD: "SSD", Keyboard: "ACC", Mouse: "ACC", Accessories: "ACC", "Spare Parts": "SPARE" };
const locationColumns = { Warehouse: "Warehouse", "Bangalore store": "BLR Store", "Chennai store": "Chennai Store" };

function hasQuantityReceipts() {
  return Boolean(staffDb().prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='workspace_quantity_receipts'").get());
}

export function quantitySalesByLocation() {
  const db = staffDb();
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='workspace_sale_lines'").get()) return [];
  return /** @type {{ stock_id: string, location: string, quantity: number }[]} */ (db.prepare(`
    SELECT line.stock_id, sale.location, sum(line.quantity) AS quantity FROM workspace_sale_lines line
    JOIN workspace_sales sale ON sale.id=line.sale_id WHERE line.kind='quantity'
    ${db.prepare("SELECT 1 FROM sqlite_master WHERE name='workspace_sale_voids'").get() ? "AND sale.id NOT IN (SELECT sale_id FROM workspace_sale_voids)" : ""}
    GROUP BY line.stock_id, sale.location
  `).all());
}

/** @returns {{ id: string, category: string, name: string, specifications: Record<string, string>, balances: Record<string, number>, faulty: Record<string, number>, reserved: Record<string, number>, repair: Record<string, number>, issues?: string[], serviceHold?: boolean }[]} */
export function quantityProducts() {
  const db = staffDb();
  const migrated = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='workspace_import_batches'").get();
  const original = migrated ? db.prepare(`
    SELECT r.source_key AS id, r.normalized FROM workspace_import_rows r
    JOIN workspace_import_batches b ON b.id = r.batch_id
    WHERE b.approved_at IS NOT NULL AND r.kind = 'product'
  `).all() : [];
  const products = original.map((/** @type {{id: string, normalized: string}} */ row) => {
    const data = JSON.parse(row.normalized);
    const category = String(data.Category);
    const specifications = Object.fromEntries((quantityFields[/** @type {keyof typeof quantityFields} */ (category)] ?? []).map((label) => [
      label, String(data[label === "Model" ? "Model / Product" : label === "RAM Upgrade Option" ? "RAM Upgrade" : label] ?? ""),
    ]));
    return {
      id: row.id, category, name: String(data["Model / Product"] ?? row.id), specifications:{
        ...(category==="CPU"?cpuSpecifications(specifications):specifications),
        ...Object.fromEntries(["Offer Price","Final Price"].flatMap(label=>data[label]==null?[]:[[label,String(data[label])]])),
      },
      balances: Object.fromEntries(Object.entries(locationColumns).map(([location, column]) => [location, Number(data[column] ?? 0)])),
      faulty: { "Location unverified": Number(data["Faulty Qty"] ?? 0) }, reserved: {}, repair: {},
    };
  });
  for(const toy of toyCatalog){
    products.push({id:toy.id,category:"Toys",name:toy.name,
      specifications:{Model:toy.name,"Toy Category":toy.category,MRP:String(toy.mrp),"Offer Price":String(toy.retail),
        "Circle Listing Price":String(toy.circle),"Final Price":String(toy.final),"Wholesale Price":String(toy.wholesale)},
      balances:{[toyOpeningLocation]:toy.available},faulty:{},reserved:{},repair:{}});
  }
  const hasReceipts = hasQuantityReceipts();
  for (const row of /** @type {{id: string, category: string, name: string, specifications: string}[]} */ (hasReceipts ? db.prepare("SELECT * FROM workspace_quantity_products").all() : [])) {
    products.push({ ...row, specifications: JSON.parse(row.specifications), balances: {}, faulty: {}, reserved: {}, repair: {} });
  }
  const byId = new Map(products.map((product) => [product.id, product]));
  for (const row of /** @type {{product_id: string, location: string, faulty: number, quantity: number}[]} */ (hasReceipts ? db.prepare(`
    SELECT product_id, location, faulty, sum(quantity) AS quantity
    FROM workspace_quantity_receipts
    ${db.prepare("SELECT 1 FROM sqlite_master WHERE name='workspace_stock_receipt_voids'").get() ? "WHERE id NOT IN (SELECT receipt_id FROM workspace_stock_receipt_voids)" : ""}
    GROUP BY product_id, location, faulty
  `).all() : [])) {
    const product = byId.get(row.product_id);
    if (!product) continue;
    const balances = row.faulty ? product.faulty : product.balances;
    balances[row.location] = (balances[row.location] ?? 0) + row.quantity;
  }
  for (const { stock_id, location, quantity } of quantitySalesByLocation()) {
    const product = byId.get(stock_id);
    if (product) product.balances[location] = (product.balances[location] ?? 0) - quantity;
  }
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE name='workspace_sale_lines'").get()) {
    const returned=db.prepare(`
      SELECT json_extract(part.value,'$.removed') AS product_id,
        json_extract(part.value,'$.destination') AS bucket,s.location,
        sum(json_extract(part.value,'$.removeQty') * l.quantity) AS quantity
      FROM workspace_sale_lines l JOIN workspace_sales s ON s.id=l.sale_id,
        json_each(l.snapshot,'$.componentChanges') part
      WHERE json_extract(part.value,'$.destination') IN ('usable','faulty')
        AND json_extract(part.value,'$.action') IN ('replace','remove')
        ${db.prepare("SELECT 1 FROM sqlite_master WHERE name='workspace_sale_voids'").get() ? "AND NOT EXISTS (SELECT 1 FROM workspace_sale_voids v WHERE v.sale_id=s.id)" : ""}
      GROUP BY product_id,bucket,s.location
    `).all();
    for(const entry of returned){
      const product=byId.get(String(entry.product_id));
      if(!product)continue;
      const balances=entry.bucket==="faulty"?product.faulty:product.balances;
      const location=String(entry.location);
      balances[location]=(balances[location] ?? 0)+Number(entry.quantity);
    }
  }
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='workspace_transfer_items'").get()) {
    const moved = /** @type {{id:string,source:string,destination:string,sent:number,received:number,faulty:number}[]} */ (db.prepare(`
      SELECT i.stock_id AS id,t.source,t.destination,i.sent,i.received,i.faulty
      FROM workspace_transfer_items i JOIN workspace_transfers t ON t.id=i.transfer_id
      WHERE i.kind='quantity' AND t.status<>'Cancelled'
    `).all());
    for (const item of moved) {
      const product = byId.get(item.id);
      if (!product) continue;
      const balances = item.faulty ? product.faulty : product.balances;
      balances[item.source] = (balances[item.source] ?? 0) - item.sent;
      balances[item.destination] = (balances[item.destination] ?? 0) + item.received;
      balances["In Transit"] = (balances["In Transit"] ?? 0) + item.sent - item.received;
    }
  }
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='workspace_service_stock'").get()) {
    const movements = /** @type {{product_id:string,location:string,bucket:string,delta:number}[]} */ (db.prepare(`
      SELECT product_id,location,bucket,sum(delta) AS delta FROM workspace_service_stock GROUP BY product_id,location,bucket
    `).all());
    for (const movement of movements) {
      const product = byId.get(movement.product_id);
      if (!product) continue;
      const balances = movement.bucket === "faulty" ? product.faulty : product.balances;
      balances[movement.location] = (balances[movement.location] ?? 0) + movement.delta;
    }
  }
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='workspace_component_moves'").get()) {
    for (const move of /** @type {{product:string,location:string,bucket:"usable"|"faulty"|"reserved"|"repair",delta:number}[]} */ (db.prepare(`
      SELECT json_extract(e.value,'$.product') AS product,m.location,json_extract(e.value,'$.bucket') AS bucket,
        sum(json_extract(e.value,'$.delta')) AS delta
      FROM workspace_component_moves m,json_each(m.entries) e WHERE m.state='posted'
      GROUP BY product,m.location,bucket
    `).all())) {
      const product = byId.get(move.product);
      if (!product) continue;
      const bucket = move.bucket === "usable" ? product.balances : move.bucket === "faulty" ? product.faulty : move.bucket === "repair" ? product.repair : product.reserved;
      bucket[move.location] = (bucket[move.location] ?? 0) + move.delta;
    }
  }
  if(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='workspace_quantity_count_adjustments'").get()){
    const adjustments=db.prepare(`SELECT product_id,location,sum(counted-previous) AS delta
      FROM workspace_quantity_count_adjustments GROUP BY product_id,location`).all();
    for(const {product_id,location,delta} of adjustments){
      const product=byId.get(String(product_id));
      const site=String(location);
      if(product)product.balances[site]=(product.balances[site]??0)+Number(delta);
    }
  }
  const pricing=modelPrices();
  const edits=new Map(db.prepare("SELECT 1 FROM sqlite_master WHERE name='workspace_quantity_product_details'").get()
    ? db.prepare("SELECT id, fields FROM workspace_quantity_product_details").all().map(row=>[row.id,JSON.parse(String(row.fields))])
    : []);
  return products.map(product=>{
    const {serviceIssues,...details}=edits.get(product.id)??{};
    const issues=typeof serviceIssues==="string"?serviceIssues.split("\n").filter(Boolean):[];
    const specs={...product.specifications,...details,...assignedPriceFields(pricing.get(productPriceKey(product.id)))};
    const serviceHold=product.category==="CPU"&&issues.length>0;
    if(product.category!=="Monitor")return {...product,issues,serviceHold,name:details.Model||product.name,
      specifications:serviceHold?{...specs,Condition:"Service"}:specs};
    const specifications=monitorSpecifications(specs,product.name,product.id);
    return {...product,issues,name:[specifications.Brand,specifications.Model].filter(Boolean).join(" "),specifications};
  });
}

/**
 * Record physical counts against usable balances without posting receipts.
 * @param {string} location
 * @param {Record<string,number>} counts
 * @param {string} reason
 */
export function reconcileQuantityCounts(location,counts,reason) {
  const targets=Object.entries(counts);
  const note=reason.trim();
  if(!Object.hasOwn(locationColumns,location)||!targets.length||!note||note.length>500||
    targets.some(([,count])=>!Number.isSafeInteger(count)||count<0)){
    throw new Error("Enter a stock location, valid physical counts and a reason.");
  }
  return transact(()=>{
    const products=new Map(quantityProducts().map(product=>[product.id,product]));
    const results=targets.map(([id,counted])=>{
      const product=products.get(id);
      if(!product)throw new Error(`Inventory product not found: ${id}.`);
      return {id,name:product.name,previous:product.balances[location]??0,counted};
    });
    const db=staffDb();
    db.exec(`CREATE TABLE IF NOT EXISTS workspace_quantity_count_adjustments (
      id INTEGER PRIMARY KEY, product_id TEXT NOT NULL, location TEXT NOT NULL,
      previous INTEGER NOT NULL, counted INTEGER NOT NULL CHECK(counted>=0),
      reason TEXT NOT NULL, recorded_at INTEGER NOT NULL DEFAULT (unixepoch())
    )`);
    const insert=db.prepare(`INSERT INTO workspace_quantity_count_adjustments
      (product_id,location,previous,counted,reason) VALUES (?,?,?,?,?)`);
    for(const {id,previous,counted} of results){
      if(previous!==counted)insert.run(id,location,previous,counted,note);
    }
    return results;
  });
}

/** @param {string} session @param {FormData} form @param {(receipt:string,owner:number)=>void} [payment] */
export function postQuantityReceipt(session, form, payment) {
  const get = (/** @type {string} */ key) => String(form.get(key) ?? "").trim();
  const category = /** @type {keyof typeof quantityFields} */ (get("category"));
  const definition = customStockCategories().find((item) => item.name === category);
  if (!definition && !Object.hasOwn(quantityFields, category)) return { error: "Select a valid category." };
  const quantity = Number(get("quantity"));
  const location = get("location");
  const date = get("date");
  const request = get("request").toLowerCase();
  const condition = get("condition");
  const memoryPart = category === "RAM" || category === "SSD";
  const component = memoryPart || category === "Spare Parts";
  const parsedDate = new Date(`${date}T00:00:00Z`);
  if (!/^[a-f0-9-]{36}$/.test(request) || !transactionLocationsFor("receiving",receiptLocations).includes(location) ||
    !Number.isInteger(quantity) || quantity < 1 || quantity > 10000 ||
    !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(parsedDate.valueOf()) || parsedDate.toISOString().slice(0, 10) !== date) {
    return { error: "Check the date, quantity and receiving location." };
  }
  if (!(definition?.conditions ?? (component ? ["Usable", "Faulty", ...(category === "SSD" ? ["Low Health"] : [])] : masterOptions("Product Conditions",["Excellent", "Good", "Fair", "Service"]))).includes(condition)) {
    return { error: "Select a valid stock condition." };
  }
  const fields = definition?.fields.map(({ label }) => label) ?? quantityFields[category];
  const specifications = Object.fromEntries(fields.filter((field) => field !== "Health Percentage").map((field) => [field, definition?.fields.find(({ label }) => label === field)?.type === "multiple" ? form.getAll(field).map(String).sort().join(", ") : get(field)]));
  const prices=stockReceiptPrices(form);
  if(!prices)return {error:"Enter a valid offer and final price, or choose NONE."};
  const health = fields.includes("Health Percentage") ? get("Health Percentage") : "";
  const remarks = get("remarks");
  if (Object.values(specifications).some((value) => value.length > 150) || remarks.length > 2000 ||
    (health && (!/^\d{1,3}$/.test(health) || Number(health) > 100))) return { error: "Check specification lengths and SSD health." };

  return transact(() => {
    const owner = workspaceSession(session);
    if (!canConfirmWorkspaceOperation(owner,"Stock Operations")||
        !canUseLocation(owner,location)) return { error: "Stock IN confirmation access is required for this location." };
    const db = staffDb();
    db.exec(`
      CREATE TABLE IF NOT EXISTS workspace_quantity_products (
        id TEXT PRIMARY KEY, category TEXT NOT NULL, name TEXT NOT NULL, specifications TEXT NOT NULL CHECK(json_valid(specifications))
      );
      CREATE TABLE IF NOT EXISTS workspace_quantity_receipts (
        id TEXT PRIMARY KEY, product_id TEXT NOT NULL, received_on TEXT NOT NULL, received_at INTEGER NOT NULL,
        owner_id INTEGER NOT NULL REFERENCES workspace_users(id), quantity INTEGER NOT NULL CHECK(quantity > 0),
        location TEXT NOT NULL, condition TEXT NOT NULL, faulty INTEGER NOT NULL CHECK(faulty IN (0, 1)),
        health INTEGER, remarks TEXT NOT NULL
      );
    `);
    if (permanentDeletionScope("stock-receipt").has(request)) return {error:"This receipt was permanently deleted."};
    const prior = db.prepare("SELECT product_id, quantity, location, received_on FROM workspace_quantity_receipts WHERE id = ? AND owner_id = ?").get(request, owner.id);
    if (prior && stockReceiptVoided(request)) return { error: "This receipt has been deleted. Start a new receipt." };
    if (prior) return { productId: String(prior.product_id), quantity: Number(prior.quantity), location: String(prior.location), date: String(prior.received_on) };
    const checklist=["Monitor","CPU"].includes(category)&&["Excellent","Good","Fair"].includes(condition)?configuredQC(category):[];
    const missing=checklist.find((item)=>item.required&&form.get("check:"+item.id)!=="yes");
    if(missing)return {error:`Complete the required QC check: ${missing.label}.`};
    const layout = stockFieldLayouts()[category];
    const extra = readStockFields(form, layout?.fields ?? []);
    if (!extra.values) return { error: extra.error };
    for (const label of layout?.hidden ?? []) if (label in specifications) specifications[label] = "";
    Object.assign(specifications, extra.values);
    const products = quantityProducts();
    const selectedId = get("product");
    const selected = products.find((product) => product.id === selectedId && product.category === category);
    if (selectedId && !selected) return { error: "That product is no longer available in this category." };
    if (definition && !selected) {
      for (const field of definition.fields) {
        const value = specifications[field.label];
        const valid = value ? (
          field.type === "number" ? Number.isFinite(Number(value))
          : field.type === "select" ? field.options.includes(value)
          : field.type === "boolean" ? ["Yes", "No"].includes(value)
          : field.type === "multiple" ? value.split(", ").every((item) => field.options.includes(item))
          : true
        ) : !field.required;
        if (!valid) return { error: `Check the ${field.label} specification.` };
      }
    }
    if (!definition && !selected && !(category==="Toys" ? specifications.Model && specifications["Toy Category"] : memoryPart ? specifications.Capacity && specifications["Form Factor"] && (category === "RAM" ? specifications["RAM Type"] : specifications["SSD Type"]) : specifications.Brand && specifications.Model)) {
      return { error: "Select an existing product or complete the required configuration fields." };
    }
    const matching = products.find((product) => product.category === category && (!definition || product.name.toLowerCase() === get("productName").toLowerCase()) && Object.entries(specifications).every(([key, value]) =>
      (product.specifications[key] ?? "").trim().toLowerCase() === value.toLowerCase()));
    let productId = selected?.id ?? matching?.id;
    if (!productId) {
      const prefix = adminSettings("numbering",{}).product || (definition ? "PRD" : prefixes[category]);
      const next = products.reduce((max, product) => {
        const match = product.id.match(new RegExp(`^${prefix}-(\\d+)$`));
        return match ? Math.max(max, Number(match[1])) : max;
      }, 0) + 1;
      productId = `${prefix}-${String(next).padStart(3, "0")}`;
      const name = definition ? get("productName") : category==="Toys" ? specifications.Model : memoryPart ? Object.values(specifications).filter(Boolean).join(" ") : `${specifications.Brand} ${specifications.Model}`;
      if (!name || name.length > 150) return { error: "Enter a product name of up to 150 characters." };
      db.prepare("INSERT INTO workspace_quantity_products VALUES (?, ?, ?, ?)").run(productId, category, name,
        JSON.stringify({...Object.fromEntries(Object.entries(specifications).filter(([label]) => !layout?.hidden.includes(label))),...prices}));
    }
    registerStockReceipt(request);
    db.prepare("INSERT INTO workspace_quantity_receipts VALUES (?, ?, ?, unixepoch(), ?, ?, ?, ?, ?, ?, ?)")
      .run(request, productId, date, owner.id, quantity, location, condition, Number(component && condition !== "Usable" || editableQuantityCategories.includes(category) && condition==="Service"), health ? Number(health) : null, remarks);
    payment?.(request,owner.id);
    if(checklist.length)administrativeAudit(owner.id,"Service & QC","Verify receiving checklist",request,null,
      checklist.map((item)=>({label:item.label,passed:form.get("check:"+item.id)==="yes"})));
    if (layout?.fields.length||Object.keys(prices).length) {
      db.exec(`CREATE TABLE IF NOT EXISTS workspace_quantity_receipt_fields (
        receipt_id TEXT PRIMARY KEY REFERENCES workspace_quantity_receipts(id),
        specifications TEXT NOT NULL CHECK(json_valid(specifications))
      )`);
      db.prepare("INSERT INTO workspace_quantity_receipt_fields VALUES (?, ?)").run(request, JSON.stringify({...extra.values,...prices}));
    }
    return { productId, quantity, location, date };
  });
}

/** @param {number} [limit] */
export function stockReceiptHistory(limit=100) {
  const db = staffDb();
  const active = db.prepare("SELECT 1 FROM sqlite_master WHERE name='workspace_stock_receipt_voids'").get()
    ? "WHERE r.id NOT IN (SELECT receipt_id FROM workspace_stock_receipt_voids)" : "";
  const laptop = db.prepare("SELECT 1 FROM sqlite_master WHERE name='workspace_laptop_receipts'  AND type='table'").get();
  const laptops = laptop ? db.prepare(`
    SELECT r.id, r.received_on AS date, r.received_at AS posted, 'Laptop' AS category,
      json_extract(r.specifications, '$.Brand') AS brand,
      json_extract(r.specifications, '$.Model') AS model, r.specifications, r.quantity, r.location, u.name AS author, r.supplier, r.remarks,
      r.first_token AS first, r.last_token AS last, NULL AS product
    FROM workspace_laptop_receipts r JOIN workspace_users u ON u.id=r.owner_id
    ${active} ORDER BY r.received_at DESC LIMIT ?
  `).all(limit) : [];
  const names = new Map(quantityProducts().map(({ id, name, category, specifications }) => [id, { name, category, specifications }]));
  const other = hasQuantityReceipts() ? db.prepare(`
    SELECT r.id, r.received_on AS date, r.received_at AS posted, r.product_id AS product,
      r.quantity, r.location, u.name AS author, r.remarks, NULL AS first, NULL AS last
    FROM workspace_quantity_receipts r JOIN workspace_users u ON u.id=r.owner_id
    ${active} ORDER BY r.received_at DESC LIMIT ?
  `).all(limit).map((/** @type {{product: string}} */ row) => ({
    ...row, category: names.get(row.product)?.category, model: names.get(row.product)?.name,
    specifications:JSON.stringify(names.get(row.product)?.specifications??{}),
  })) : [];
  return [...laptops, ...other].map((row) => ({ ...row })).sort((a, b) => Number(b.posted) - Number(a.posted)).slice(0, limit < 0 ? undefined : limit);
}
