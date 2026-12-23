import { hasWorkspacePermission,canUseLocation,administrativeAudit,transactionLocationsFor } from "./workspace-policy.mjs";
import { receiptLocations } from "./laptop-receipts.mjs";
import { quantityProducts } from "./quantity-receipts.mjs";

import { stockReceiptVoided } from "./stock-receipt-references.mjs";
import { workspaceSession } from "./admin-workspace.mjs";
import { staffDb, transact } from "./staff-db.mjs";
import { validDraftId } from "./stock-drafts.mjs";

/** @param {string} session @param {FormData} form */
export function correctReceiptDetails(session, form) {
  const value = (/** @type {string} */ key) => String(form.get(key) ?? "");
  const receiptId = value("receipt");
  const date = value("date");
  const remarks = value("remarks").trim();
  const reason = value("reason").trim();
  const parsed = new Date(`${date}T00:00:00Z`);
  if (!validDraftId(receiptId) || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(parsed.valueOf()) ||
      parsed.toISOString().slice(0, 10) !== date || remarks.length > 2000 || !reason || reason.length > 500) {
    return { error: "Check the date and provide a reason for the correction." };
  }
  return transact(() => {
    const owner = workspaceSession(session);
    if (!hasWorkspacePermission(owner,"Stock Operations","Edit")||!hasWorkspacePermission(owner,"Sensitive","Finance & Account Balances")) return { error: "Stock IN edit and financial details access are required." };
    if (stockReceiptVoided(receiptId)) return { error: "This receipt has been deleted." };
    const db = staffDb();
    const lookup = db.prepare("SELECT 1 FROM sqlite_master WHERE name = ? AND type = 'table'");
    for (const table of ["workspace_laptop_receipts", "workspace_quantity_receipts"]) {
      if (!lookup.get(table)) continue;
      const previous = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(receiptId);
      if (!previous) continue;
      if (previous.received_on !== value("previousDate") || previous.remarks !== value("previousRemarks")) {
        return { error: "This receipt changed. Reopen it before submitting another correction." };
      }
      if(form.has("version")){
        const latest=lookup.get("workspace_receipt_corrections")?db.prepare("SELECT max(id) AS id FROM workspace_receipt_corrections WHERE receipt_id=?").get(receiptId)?.id:undefined;
        if(value("version")!==String(latest??"original"))return {error:"This receipt changed. Reopen it before submitting another correction."};
      }
      const laptop=table==="workspace_laptop_receipts";
      const location=form.has("location")?value("location"):String(previous.location);
      if(!canUseLocation(owner,previous.location)||!canUseLocation(owner,location))return {error:"Receiving location access is required."};
      if(location!==previous.location&&!transactionLocationsFor("receiving",receiptLocations).includes(location))return {error:"Select a valid receiving location."};
      const oldFields=JSON.parse(String(laptop?previous.specifications:
        (lookup.get("workspace_quantity_receipt_fields")?db.prepare("SELECT specifications FROM workspace_quantity_receipt_fields WHERE receipt_id=?").get(receiptId)?.specifications:undefined)??"{}"));
      const fields={...oldFields};
      const changes=Object.fromEntries([...form].filter(([key])=>key.startsWith("spec:")).map(([key,val])=>[key.slice(5),String(val).trim()]));
      if(Object.entries(changes).some(([key,val])=>!key||key.length>120||val.length>180||["__proto__","constructor","prototype","Token NO.","Location","Serial Number"].includes(key)))
        return {error:"Check the specification values."};
      for(const [key,val] of Object.entries(changes))if(Object.hasOwn(fields,key)||val)fields[key]=val;
      const linkedPayment=lookup.get("workspace_purchase_payments")&&db.prepare("SELECT 1 FROM workspace_purchase_payments WHERE receipt_id=? AND reversed_on IS NULL").get(receiptId);
      const supplier=form.has("supplier")?value("supplier").trim():String(previous.supplier??"");
      const purchaseRef=form.has("purchaseReference")?value("purchaseReference").trim():String(previous.purchase_reference??"");
      const cost=form.has("cost")?(value("cost")===""?null:Math.round(Number(value("cost"))*100)):previous.cost_paise??null;
      if(supplier.length>160||purchaseRef.length>160||cost!==null&&(!Number.isSafeInteger(cost)||cost<0||cost>99999999999))
        return {error:"Check the supplier, purchase reference and unit cost."};
      if(linkedPayment&&(location!==previous.location||laptop&&(supplier!==previous.supplier||cost!==previous.cost_paise)))
        return {error:"Reverse the linked supplier payment before changing its location, supplier or cost."};
      const units=laptop?db.prepare(`SELECT u.* FROM inventory_units u JOIN workspace_laptop_receipt_units r ON r.token=u.token
        WHERE r.receipt_id=?`).all(receiptId):[];
      const nextUnits=units.map(unit=>({
        unit,next:form.has("token:"+unit.token)?value("token:"+unit.token).trim():String(unit.token),
        serial:form.has("serial:"+unit.token)?value("serial:"+unit.token).trim():String(unit.serial),
      }));
      const seen=new Set();
      for(const {unit,next,serial} of nextUnits){
        if(next!==unit.token&&!/^[1-9]\d{0,8}$/.test(next))return {error:"Enter a positive whole token number."};
        if(seen.has(next)||next!==unit.token&&db.prepare("SELECT 1 FROM inventory_units WHERE token=?").get(next))
          return {error:`Token ${next} already exists.`};
        seen.add(next);
        if(serial.length>120)return {error:"Serial numbers must be 120 characters or fewer."};
        if(next!==unit.token||location!==previous.location){
          const checks=[
            ["workspace_sale_lines","stock_id=? AND kind='laptop'"],
            ["workspace_transfer_items","stock_id=? AND kind='laptop'"],
            ["workspace_physical_audit_checks","token=?"],
            ["workspace_inventory_returns","token=? OR replacement_token=?"],
            ["workspace_service_jobs","device_id='token:'||? AND (coalesce(json_extract(intake,'$.stockReceipt'),'')<>? OR status<>'QC Pending')"],
            ["movement_records","token=?"],
            ["movement_components","laptop_token=?"],
          ];
          if(unit.location!==previous.location||["Sold","In Transit","Receipt voided"].includes(String(unit.status))||checks.some(([name,where])=>
            lookup.get(name)&&db.prepare(`SELECT 1 FROM ${name} WHERE ${where} LIMIT 1`).get(
              ...[unit.token,...(name==="workspace_inventory_returns"?[unit.token]:name==="workspace_service_jobs"?[receiptId]:[])])))
            return {error:`Token ${unit.token} already has later stock activity. Its token or receiving location cannot be changed here.`};
        }
      }
      const condition=form.has("condition")?value("condition").trim():String(previous.condition??"");
      const health=form.has("health")?(value("health")===""?null:Number(value("health"))):previous.health??null;
      if(condition.length>160||health!==null&&(!Number.isInteger(health)||health<0||health>100))
        return {error:"Enter a health percentage from 0 to 100."};
      if(!laptop&&location!==previous.location){
        const product=quantityProducts().find(row=>row.id===previous.product_id);
        const balance=product?.[previous.faulty?"faulty":"balances"]?.[String(previous.location)]??0;
        if(balance<Number(previous.quantity))return {error:"There is insufficient remaining stock at the original location to move this receipt."};
      }
      const fieldChanges=Object.fromEntries(Object.entries(fields).filter(([key,value])=>value!==oldFields[key]));
      if(laptop){
        db.exec("PRAGMA defer_foreign_keys=ON");
        for(const {unit,next,serial} of nextUnits){
          if(next===unit.token&&serial===unit.serial&&location===previous.location&&!Object.keys(fieldChanges).length)continue;
          const source={...JSON.parse(String(unit.source_fields??"{}")),...fieldChanges,"Token NO.":next,"Serial Number":serial};
          if(!canUseLocation(owner,previous.location)||!canUseLocation(owner,location))return {error:"Receiving location access is required."};
      if(location!==previous.location)source.Location=location;
          db.prepare("UPDATE inventory_units SET token=?,serial=?,location=?,source_fields=?,updated_at=unixepoch() WHERE token=?")
            .run(next,serial,location===previous.location?unit.location:location,JSON.stringify(source),unit.token);
          if(next!==unit.token){
            db.prepare("UPDATE workspace_laptop_receipt_units SET token=? WHERE token=?").run(next,unit.token);
            if(lookup.get("workspace_inspection_tasks"))db.prepare("UPDATE workspace_inspection_tasks SET token=? WHERE token=?").run(next,unit.token);
          }
          if(lookup.get("workspace_service_jobs")&&(next!==unit.token||location!==previous.location)){
            db.prepare(`UPDATE workspace_service_jobs SET device_id='token:'||?,device=json_set(device,'$.token',?,'$.key',?,'$.location',?),intake=json_set(intake,'$.location',?),version=version+1
              WHERE device_id='token:'||? AND json_extract(intake,'$.stockReceipt')=?`)
              .run(next,next,next,location,location,unit.token,receiptId);
          }
        }
        const tokens=nextUnits.map(row=>Number(row.next)).filter(Number.isSafeInteger);
        const first=tokens.length?Math.min(...tokens):previous.first_token,last=tokens.length?Math.max(...tokens):previous.last_token;
        db.prepare(`UPDATE ${table} SET location=?,supplier=?,purchase_reference=?,cost_paise=?,specifications=?,first_token=?,last_token=? WHERE id=?`)
          .run(location,supplier,purchaseRef,cost,JSON.stringify(fields),first,last,receiptId);
        if(lookup.get("workspace_token_sequence"))db.prepare("INSERT INTO workspace_token_sequence VALUES(1,?) ON CONFLICT(id) DO UPDATE SET highest_issued=max(highest_issued,excluded.highest_issued)").run(last);
      }else{
        db.prepare(`UPDATE ${table} SET location=?,condition=?,health=? WHERE id=?`).run(location,condition,health,receiptId);
        if(Object.keys(fieldChanges).length){
          db.exec(`CREATE TABLE IF NOT EXISTS workspace_quantity_receipt_fields(receipt_id TEXT PRIMARY KEY REFERENCES workspace_quantity_receipts(id),specifications TEXT NOT NULL CHECK(json_valid(specifications)))`);
          db.prepare("INSERT INTO workspace_quantity_receipt_fields VALUES (?,?) ON CONFLICT(receipt_id) DO UPDATE SET specifications=excluded.specifications").run(receiptId,JSON.stringify(fields));
        }
      }
      administrativeAudit(owner.id,"Stock IN","Correct receipt",receiptId,
        {location:previous.location,supplier:previous.supplier,purchaseRef:previous.purchase_reference,cost:previous.cost_paise,condition:previous.condition,health:previous.health,specifications:oldFields,tokens:nextUnits.map(row=>[row.unit.token,row.unit.serial])},
        {location,supplier,purchaseRef,cost,condition,health,specifications:fields,tokens:nextUnits.map(row=>[row.next,row.serial])},reason);
      db.exec(`
        CREATE TABLE IF NOT EXISTS workspace_receipt_corrections (
          id INTEGER PRIMARY KEY, receipt_id TEXT NOT NULL, owner_id INTEGER NOT NULL REFERENCES workspace_users(id),
          corrected_at INTEGER NOT NULL, reason TEXT NOT NULL,
          previous_date TEXT NOT NULL, next_date TEXT NOT NULL, previous_remarks TEXT NOT NULL, next_remarks TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS workspace_receipt_correction_history ON workspace_receipt_corrections(receipt_id, id);
      `);
      db.prepare(`UPDATE ${table} SET received_on = ?, remarks = ? WHERE id = ?`).run(date, remarks, receiptId);
      db.prepare(`
        INSERT INTO workspace_receipt_corrections
        (receipt_id, owner_id, corrected_at, reason, previous_date, next_date, previous_remarks, next_remarks)
        VALUES (?, ?, unixepoch(), ?, ?, ?, ?, ?)
      `).run(receiptId, owner.id, reason, previous.received_on, date, previous.remarks, remarks);
      return { saved: true };
    }
    return { error: "The receipt could not be found." };
  });
}
