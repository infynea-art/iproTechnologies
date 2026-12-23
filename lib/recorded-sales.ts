import { monitorSpecifications } from "./monitor-specifications.mjs";
import { operationDate } from "./date-format";
import { displayDate, parseDisplayDate } from "./date-format";
import { activityLocation, recordRemarks } from "./record-display";
import { staffDb } from "./staff-db.mjs";
import { saleReplacements, saleTableExists } from "./workspace-sales.mjs";

type Fields = Record<string, string>;
type SourceRow = {batch_id:string; sheet:string; source_row:number; normalized:string};

export function recordedSalePath(batch:string, sheet:string, row:number) {
  return "/admin/sales/record-" + encodeURIComponent([batch,sheet,row].join(":"));
}

export function recordedAmount(value: string | undefined) {
  const clean = (value ?? "").replace(/[₹,\s]/g,"");
  return /^\d+(\.\d{1,2})?$/.test(clean) ? Math.round(Number(clean)*100) : null;
}

const dateValue = (value:string) => parseDisplayDate(displayDate(value)) || value;
const fields = (value:string): Fields => Object.fromEntries(Object.entries(JSON.parse(value)).flatMap(([key,entry]) =>
  (typeof entry === "string" || typeof entry === "number") && !/^(?:-|—|n\/a|not recorded|unverified)$/i.test(String(entry).trim())
    ? [[key,String(entry).trim()]] : []));

export function recordedSales() {
  const db = staffDb();
  const hasWorkbook = saleTableExists("workspace_import_rows") && saleTableExists("workspace_import_batches");
  const source = (hasWorkbook ? db.prepare(`
    SELECT r.batch_id,r.sheet,r.source_row,r.normalized FROM workspace_import_rows r
    JOIN workspace_import_batches b ON b.id=r.batch_id
    WHERE b.approved_at IS NOT NULL AND r.sheet IN ('INOUT','INOUT - Other','New Sale','Sale Items','Sale Payments','Returns & Links')
    ORDER BY r.batch_id,r.sheet,r.source_row
  `).all() as SourceRow[] : []).map(row => ({...row,data:fields(row.normalized)}));
  const linked = new Map<string,Fields[]>();
  for (const row of source) {
    const reference = row.data["Sale Ref"] || row.data.Reference;
    if (!reference) continue;
    const key = [row.batch_id,row.sheet,reference].join(":");
    const entries = linked.get(key) ?? [];
    entries.push(row.data);
    linked.set(key,entries);
  }

  const legacy = db.prepare(`
    SELECT m.id,m.quantity,m.source,m.destination,m.notes,d.occurred_on,d.sale_amount,d.customer,d.phone,
      r.token,r.movement_type,r.payment_details,r.product_snapshot,m.product_id
    FROM movements m JOIN movement_records r ON r.movement_id=m.id
    LEFT JOIN movement_details d ON d.movement_id=m.id
    ORDER BY m.id
  `).all();
  for (const row of legacy) {
    const snapshot = JSON.parse(String(row.product_snapshot || "{}")) as {details?:{label:string;value:string}[]};
    const specs = Object.fromEntries((Array.isArray(snapshot.details) ? snapshot.details : []).map(({label,value}) => [label,value]));
    const data = fields(JSON.stringify({...specs,Action:row.movement_type,Date:row.occurred_on,
      "Token NO.":row.token,"Product ID":row.token ? "" : row.product_id,Quantity:Math.abs(Number(row.quantity)),
      "From Location":row.source,"To Location":row.destination,"Customer Name":row.customer,"Phone Number":row.phone,
      "Sold Amount":row.sale_amount,"Payment Details":row.payment_details,Remarks:row.notes}));
    source.push({batch_id:"movement",sheet:row.token ? "INOUT" : "INOUT - Other",source_row:Number(row.id),normalized:"",data});
  }

  const materialized = saleTableExists("workspace_sales") ? new Map<string,number>((db.prepare(
    "SELECT id,request_id FROM workspace_sales WHERE request_id LIKE 'import-%'"
  ).all() as { id:number;request_id:string }[]).map(row => [row.request_id,row.id])) : new Map<string,number>();
  const sales = source.flatMap(({batch_id:batch,sheet,source_row:row,data}) => {
    if (sheet !== "INOUT" && sheet !== "INOUT - Other") return [];
    const action = [data["IN / OUT"],data.Action,data.Status,data["To Location"]].join(" ");
    if (!/\b(sale|sold|out)\b/i.test(action) || /return|replac|revers|void|cancel/i.test(action)) return [];
    const reference = data.Reference || data["Transaction Reference"];
    const details = (name:string) => reference ? linked.get([batch,name,reference].join(":")) ?? [] : [];
    const header = details("New Sale")[0] ?? {};
    const date = operationDate(data.Date || header["Sale Date"] || "");
    const total = recordedAmount(data["Sold Amount"]) ?? recordedAmount(header["Confirmed Total (INR)"]);
    const location = activityLocation("Sale",data["From Location"] || header["Selling Location"],data["To Location"]);
    const stockIds = (data["Token NO."] || data["Token No."] || data["Product ID"] || "").split(/[,;\n]/)
      .map(value => value.trim().replace(/^(\d+)\.0+$/,"$1")).filter(Boolean);
    const itemRows = details("Sale Items");
    const lines = (itemRows.length ? itemRows : stockIds.length ? stockIds.map(id => ({"Token / Product ID":id})) : [data])
      .map((item:Fields,index) => {
        const stockId = item["Token / Product ID"] || "";
        const quantityText = item.Quantity || (itemRows.length <= 1 && stockIds.length <= 1 ? data.Quantity : "");
        const laptop = (item.Category || data.Category || (data["Product ID"] ? "" : sheet === "INOUT" ? "Laptop" : "")) === "Laptop";
        const quantity = quantityText && Number.isFinite(Number(quantityText)) ? Number(quantityText) : laptop && stockId ? 1 : null;
        const amount = recordedAmount(item["Negotiated Unit Price (INR)"]);
        const rate = amount ?? (total !== null && quantity && (itemRows.length || stockIds.length) <= 1 ? total/quantity : null);
        let model = data.Model || item["Model / Product"] || data["Model / Product"] || "";
        const category=item.Category||data.Category||"";
        const monitor=category==="Monitor"?monitorSpecifications({...data,...item,Model:model},model,stockId):undefined;
        if(monitor)model=monitor.Model;
        const brand=monitor?.Brand??data.Brand??"";
        const description = [
          ["Model",model],["Processor",item.Processor || data.Processor],["RAM",item.RAM || data.RAM],
          ["SSD",item.SSD || data.SSD],["Token",laptop ? stockId : ""],["Serial number",data["Serial Number"] || data["Serial number"]],
        ].filter(([,value]) => value).map(([label,value]) => `${label} ${value}`);
        return {line:index+1, stockId, laptop, brand, model,
          category,
          fields:monitor??{...data,...item,Processor:item.Processor||data.Processor,RAM:item.RAM||data.RAM,SSD:item.SSD||data.SSD},
          name:[brand,model].filter(Boolean).join(" ") || data["Product Name"] || item.Category || data.Category || stockId,
          quantity, rate, amount:amount !== null && quantity !== null ? amount*quantity : (itemRows.length || stockIds.length) <= 1 ? total : null,
          description};
      }).filter(line => line.name || line.description.length);
    const paymentRows = details("Sale Payments");
    const [account,amount] = (data["Payment Details"] || "").split("·").map(value => value.trim());
    const payments = paymentRows.length ? paymentRows.map(payment => ({
      account:payment["Receiving Account"], amount:recordedAmount(payment["Actual Amount (INR)"]),
      date:payment["Payment Date"], method:payment["Payment Method"], reference:payment["Payment Ref"], remarks:recordRemarks(payment.Remarks),
    })) : (account && !/unknown|unavailable|not recorded/i.test(account) && recordedAmount(amount) !== null)
      ? [{account,amount:recordedAmount(amount),date:"",method:"",reference:"",remarks:""}] : [];
    const received = recordedAmount(data["Recorded Received"]) ?? recordedAmount(header["Amount Received (INR)"]) ??
      (payments.length && payments.every(payment => payment.amount !== null) ? payments.reduce((sum,payment) => sum+(payment.amount ?? 0),0) : null);
    const outstanding = recordedAmount(data["Outstanding Reference"]) ?? recordedAmount(header["Outstanding (INR)"]) ??
      (received !== null && total !== null ? Math.max(0,total-received) : null);
    const href = recordedSalePath(batch,sheet,row);
    const postedId = materialized.get(`import-${batch}-${sheet}-${row}`);
    const settlements = postedId ? saleReplacements(postedId).filter(entry => entry.original_sale_id === postedId) : [];
    return [{batch,sheet,row,href,date,total,location,lines,payments,received,outstanding,
      status:outstanding === null ? "" : outstanding === 0 ? "Paid" : received === null ? "Outstanding" : received > 0 ? "Partially paid" : "Unpaid",
      customer:data["Customer Name"] || header["Customer Name"] || "", phone:data["Phone Number"] || header["Contact Number"] || "",
      email:data["Customer Email"] || header["Customer Email"], customerLocation:header["Customer Location"],
      employee:header.Salesperson || data["Updated By"] || data["Done By"] || "", customerReference:header["Customer Reference"],
      bargaining:header["Bargaining Category"], expectedDate:displayDate(header["Agreed Payment Date"]), delayReason:header["Delay Reason"],
      remarks:recordRemarks(data.Remarks || header["Overall Remarks"]), invoice:header["Original Invoice / Bill Ref"],
      warranty:recordRemarks(header["Warranty Terms"]), returns:details("Returns & Links"),settlements,
      nativeId:Number(header["Workspace Sale ID (after posting)"]) || null}];
  });
  for (const row of source.filter(row => row.sheet === "Returns & Links")) {
    const entry = row.data;
    const token = entry["Original Token"];
    const date = dateValue(entry.Date || "");
    if (!token || !date || sales.some(sale => sale.returns.includes(entry))) continue;
    const matches = sales.filter(sale => sale.batch === row.batch_id && sale.date && sale.date <= date &&
      sale.lines.some(line => line.laptop && line.stockId.toLowerCase() === token.toLowerCase()));
    if (matches.length === 1) matches[0].returns = [...matches[0].returns,entry];
  }
  return sales.sort((a,b) => a.date.localeCompare(b.date) || a.href.localeCompare(b.href,"en",{numeric:true}));
}

export type RecordedSale = ReturnType<typeof recordedSales>[number];

export function findRecordedSale(sales:RecordedSale[], reference:string) {
  return sales.findIndex(sale => decodeURIComponent(sale.href.slice("/admin/sales/".length)) === reference || sale.href === "/admin/sales/"+reference);
}
