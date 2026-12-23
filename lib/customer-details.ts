import { recordHref } from "./record-display";
import { createHash } from "node:crypto";
import { displayDate, parseDisplayDate } from "./date-format";
import { staffDb } from "./staff-db.mjs";
import { effectiveEvents, serviceTotals } from "./workspace-service";
import type { Device, ServiceEvent } from "./service-workflow";
import { quantityProducts } from "./quantity-receipts.mjs";
import { transferLocation } from "./stock-transfers.mjs";
import { componentMovements } from "./workspace-components";
import { saleSalespersonSql, saleTableExists } from "./workspace-sales.mjs";

type Values = Record<string, string>;
type SaleRow = {
  id: number; customer_id: number; sold_on: string; location: string; seller: string | null;
  customer_snapshot: string; total: number; received: number; outstanding: number; discount: number;
  expected_on: string | null; outstanding_reason: string | null; items: string;
};
type CustomerRow = { id: number; name: string; phone: string; email: string; location: string; bargaining: string };
type ImportRow = { batch_id: string; sheet: string; source_row: number; normalized: string };
type PurchasedItem = { model: string; brand: string; category: string };
type Purchase = {
  key: string; kind: "sale" | "historical"; reference: string; href: string; date: string; total: number | null;
  search: string; sale?: SaleRow; fields: Values; store: string; products: PurchasedItem[];
};
export type CustomerProfile = {
  key: string; name: string; phone: string; email: string; location: string; bargaining: string;
  purchases: Purchase[];
};

export function customerLocation(customer: CustomerProfile) {
  return customer.location || customer.purchases.find(({ fields }) => fields.location)?.fields.location || "";
}

function values(json: string): Values {
  const data: Record<string, unknown> = JSON.parse(json);
  return Object.fromEntries(Object.entries(data).flatMap(([key, value]) =>
    typeof value === "string" || typeof value === "number" ? [[key, String(value).trim()]] : []));
}

function phoneNumber(value: string | undefined) {
  if (!value || !/^[+\d() .-]+$/.test(value)) return "";
  const digits = value.replace(/\.0+$/, "").replace(/\D/g, "");
  return /^(?:91)?\d{10}$/.test(digits) ? digits.slice(-10) : "";
}

function importedAmount(value: string | undefined) {
  const amount = value?.replace(/[₹,\s]/g, "");
  return amount && /^\d+(?:\.\d{1,2})?$/.test(amount) ? Math.round(Number(amount) * 100) : null;
}

function importedPurchases() {
  if (!saleTableExists("workspace_import_rows") || !saleTableExists("workspace_import_batches")) return [];
  const imported = staffDb().prepare(`
    SELECT r.batch_id,r.sheet,r.source_row,r.normalized
    FROM workspace_import_rows r JOIN workspace_import_batches b ON b.id=r.batch_id
    WHERE b.approved_at IS NOT NULL AND r.sheet IN ('INOUT','INOUT - Other')
  `).all() as ImportRow[];
  return imported.flatMap((row): {name:string;phone:string;purchase:Purchase}[] => {
    const fields = values(row.normalized);
    const name = fields["Customer Name"] || "";
    const phone = phoneNumber(fields["Phone Number"]);
    const activity = [fields["IN / OUT"], fields.Action, fields.Status, fields["To Location"]].join(" ");
    if (!/\b(?:out|sale|sold)\b/i.test(activity) || /void|revers|cancel|return/i.test(activity)) return [];
    const reference = "Sale";
    const key = `import-${row.batch_id}-${row.sheet}-${row.source_row}`;
    return [{ name, phone,
      purchase: {
        key, kind: "historical", reference, date: parseDisplayDate(displayDate(fields.Date)),
        href: recordHref(row.batch_id,row.sheet,row.source_row),
        total: importedAmount(fields["Sold Amount"]), search: Object.values(fields).join(" "), fields,
        store:transferLocation(fields["From Location"]),
        products:[{brand:fields.Brand || "",model:fields.Model || fields["Model / Product"] || "",
          category:row.sheet === "INOUT" ? "Laptop" : fields.Category || ""}],
      },
    }];
  });
}

export function searchImportedLaptopSales(query: string) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return importedPurchases().filter(({name,purchase}) => {
    const [product] = purchase.products;
    if (product.category !== "Laptop") return false;
    return [name,[product.brand,product.model].join(" ")].some((value) =>
      words.every((word) => value.toLowerCase().includes(word)));
  });
}

export function customerDirectory() {
  const db = staffDb();
  const profiles = new Map<string, CustomerProfile>();
  const byCustomer = new Map<number, CustomerProfile>();
  const byPhone = new Map<string, CustomerProfile>();
  if (saleTableExists("workspace_customers")) {
    for (const customer of db.prepare("SELECT id,name,phone,email,location,bargaining FROM workspace_customers").all() as CustomerRow[]) {
      const profile = { ...customer, key: `customer-${customer.id}`, phone: phoneNumber(customer.phone), purchases: [] };
      profiles.set(profile.key, profile);
      byCustomer.set(customer.id, profile);
      if (profile.phone) byPhone.set(profile.phone, profile);
    }
  }

  if (saleTableExists("workspace_sales")) {
    const sales = db.prepare(`
      SELECT s.*,${saleSalespersonSql()} AS seller,(
        SELECT json_group_array(json_object('id',l.stock_id,'kind',l.kind,'category',l.category,'snapshot',json(l.snapshot)))
        FROM workspace_sale_lines l WHERE l.sale_id=s.id
      ) AS items
      FROM workspace_sales s LEFT JOIN workspace_users u ON u.id=s.seller_id
      ${saleTableExists("workspace_sale_voids") ? "WHERE NOT EXISTS (SELECT 1 FROM workspace_sale_voids v WHERE v.sale_id=s.id)" : ""}
      ORDER BY s.sold_on DESC,s.id DESC
    `).all() as SaleRow[];
    const stock = new Map((sales.length ? db.prepare(`
      SELECT token,json_extract(source_fields,'$.Brand') AS brand,json_extract(source_fields,'$.Model') AS model
      FROM inventory_units WHERE json_valid(source_fields)
    `).all() as {token:string;brand:string;model:string}[] : []).map(({token,brand,model}) => [token.toLowerCase(),{brand,model}]));
    const catalog = new Map((sales.length ? quantityProducts() : []).map((product) => [product.id, product.specifications]));
    for (const sale of sales) {
      const profile = byCustomer.get(sale.customer_id);
      if (!profile) continue;
      const fields = values(sale.customer_snapshot);
      const items = JSON.parse(sale.items) as {id:string;kind:string;category:string;snapshot:{name?:string;brand?:string;model?:string}}[];
      const products = items.map(({id,kind,category,snapshot}) => {
        const laptop = kind === "laptop" ? stock.get(id.toLowerCase()) : undefined;
        const specs = kind === "quantity" ? catalog.get(id) : undefined;
        const brand = snapshot.brand || laptop?.brand || specs?.Brand || "";
        const name = snapshot.name || "";
        const recordedModel = brand && name.toLowerCase().startsWith(brand.toLowerCase()+" ") ? name.slice(brand.length + 1) : name;
        return {brand, model:snapshot.model || recordedModel || laptop?.model || specs?.Model || "", category};
      });
      profile.purchases.push({
        key: `sale-${sale.id}`, kind: "sale", reference: `SALE-${sale.id}`, href: `/admin/sales/${sale.id}`,
        date: sale.sold_on, total: sale.total,
        search: items.map(({id,snapshot}) => [id,snapshot.name].filter(Boolean).join(" ")).join(" "),
        fields, sale, store:transferLocation(sale.location), products,
      });
    }
  }

  for (const { name, phone, purchase } of importedPurchases()) {
    if (!name && !phone) continue;
    const profileKey = phone ? `history-${createHash("sha256").update(phone).digest("base64url").slice(0, 22)}` : purchase.key;
    let profile = (phone && byPhone.get(phone)) || profiles.get(profileKey);
    if (!profile) {
      profile = { key: profileKey, name: name || "", phone, email: "", location: "", bargaining: "", purchases: [] };
      profiles.set(profileKey, profile);
    }
    profile.purchases.push(purchase);
  }

  return [...profiles.values()].map((profile) => ({
    ...profile,
    purchases: profile.purchases.sort((a,b) => b.date.localeCompare(a.date)),
  })).sort((a,b) => a.name.localeCompare(b.name, "en-IN", { sensitivity: "base" }) || a.phone.localeCompare(b.phone));
}

export type CustomerLine = {
  sale_id: number; kind: string; stock_id: string; category: string; quantity: number; unit_price: number; snapshot: string;
};
export type CustomerPayment = {
  sale_id: number; method: string; account: string; amount: number; received_on: string;
  reference: string; remarks: string; employee: string | null;
};

export function customerPurchaseDetails(customer: CustomerProfile) {
  const ids = customer.purchases.flatMap(({ sale }) => sale ? [sale.id] : []);
  if (!ids.length) return { lines: [] as CustomerLine[], payments: [] as CustomerPayment[] };
  const db = staffDb();
  const scope = "IN (SELECT value FROM json_each(?))";
  const selected = JSON.stringify(ids);
  const lines = db.prepare(`SELECT * FROM workspace_sale_lines WHERE sale_id ${scope} ORDER BY sale_id,line`).all(selected) as CustomerLine[];
  const payments = saleTableExists("workspace_sale_payments") ? db.prepare(`
    SELECT p.*,coalesce(${saleTableExists("workspace_sale_payment_account_names") ? "saved.name," : ""}a.name,p.method) AS account,
      u.name AS employee FROM workspace_sale_payments p
    LEFT JOIN workspace_payment_accounts a ON a.id=p.account_id
    LEFT JOIN workspace_users u ON u.id=p.received_by
    ${saleTableExists("workspace_sale_payment_account_names") ? "LEFT JOIN workspace_sale_payment_account_names saved ON saved.sale_id=p.sale_id AND saved.line=p.line" : ""}
    WHERE p.sale_id ${scope}
    ${saleTableExists("workspace_sale_payment_deletions") ? "AND NOT EXISTS (SELECT 1 FROM workspace_sale_payment_deletions d WHERE d.sale_id=p.sale_id AND d.line=p.line)" : ""}
    ORDER BY p.received_on DESC,p.line DESC
  `).all(selected) as CustomerPayment[] : [];
  return { lines, payments };
}

export function customerServiceHistory(customer: CustomerProfile) {
  const db = staffDb();
  if (!saleTableExists("workspace_service_jobs") || !saleTableExists("workspace_service_events")) {
    return { events: [], components: [], charges: 0, outstanding: 0 };
  }
  const saleIds = new Set(customer.purchases.flatMap(({ sale }) => sale ? [sale.id] : []));
  const jobs = (db.prepare(`
    SELECT id,device,intake FROM workspace_service_jobs WHERE kind<>'Internal Service' AND status<>'Deleted'
  `).all() as {id:string;device:string;intake:string}[]).flatMap((job) => {
    const device = JSON.parse(job.device) as Device;
    const reference = /^SALE-(\d+)\b/.exec(device.purchase ?? "")?.[1];
    const linked = Boolean(reference && saleIds.has(Number(reference)));
    return linked || customer.phone && phoneNumber(device.phone) === customer.phone
      ? [{ id: job.id, device, intake: values(job.intake) }] : [];
  });
  if (!jobs.length) return { events: [], components: [], charges: 0, outstanding: 0 };

  const rows = db.prepare(`
    SELECT job_id,payload FROM workspace_service_events
    WHERE job_id IN (SELECT value FROM json_each(?)) ORDER BY rowid
  `).all(JSON.stringify(jobs.map(({ id }) => id))) as {job_id:string;payload:string}[];
  const eventsByJob = new Map<string, ServiceEvent[]>();
  for (const {job_id,payload} of rows) {
    const events = eventsByJob.get(job_id) ?? [];
    events.push(JSON.parse(payload) as ServiceEvent);
    eventsByJob.set(job_id,events);
  }
  let charges = 0;
  let outstanding = 0;
  const events = jobs.flatMap(({id,device,intake}) => {
    const history = eventsByJob.get(id) ?? [];
    const totals = serviceTotals(history);
    charges += totals.total;
    outstanding += totals.balance;
    return effectiveEvents(history).map((event) => ({jobId:id,device,intake,event}));
  });
  const jobIds = new Set(jobs.map(({id})=>id));
  const components = componentMovements().filter((entry)=>entry.state==="posted"&&jobIds.has(entry.input.job));
  return { events, components, charges, outstanding };
}

export function importedReplacementSources() {
  const sources = new Map<string, {
    key:string; token:string; date:string; location:string; total:number|null;
    customer:string; phone:string; model:string; brand:string; configuration:string; condition:string; serial:string;
  }>();
  for (const {name,phone,purchase} of importedPurchases()) {
    const [product] = purchase.products;
    if (product.category !== "Laptop" || !purchase.date) continue;
    const fields = purchase.fields;
    const tokens = (fields["Token NO."] || fields["Token No."] || "").split(/[,;\n]/)
      .map((token) => token.trim().replace(/^(\d+)\.0+$/,"$1")).filter(Boolean);
    if (tokens.length !== 1) continue;
    const token = tokens[0];
    const old = sources.get(token.toLowerCase());
    if (old && old.date >= purchase.date && (old.date > purchase.date || old.key.localeCompare(purchase.key,undefined,{numeric:true}) >= 0)) continue;
    sources.set(token.toLowerCase(),{
      key:purchase.key,token,date:purchase.date,location:purchase.store,total:purchase.total,
      customer:name,phone,model:product.model,brand:product.brand,
      configuration:[fields.Processor,fields.RAM,fields.SSD].filter(Boolean).join(" / "),
      condition:fields.Condition || "",serial:fields["Serial Number(s)"] || "",
    });
  }
  return new Map([...sources.values()].map((source) => [source.key,source]));
}
