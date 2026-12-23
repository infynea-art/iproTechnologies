import { administrativeAudit,hasWorkspacePermission,canUseLocation } from "./workspace-policy.mjs";
import { stockPurchasePayment } from "./stock-purchase-payments.mjs";
import { workspaceSession } from "./admin-workspace.mjs";
import { permanentDeletionScope, staffDb, transact } from "./staff-db.mjs";
import { quantityProducts } from "./quantity-receipts.mjs";
import { validDraftId } from "./stock-drafts.mjs";
import { stockReceiptVoided } from "./stock-receipt-references.mjs";

/** @param {string} token @param {FormData} form */
export function deleteStockReceipt(token, form) {
  const id = String(form.get("receipt") ?? "");
  const reason = String(form.get("reason") ?? "").trim();
  if (!validDraftId(id) || !reason || reason.length > 500) return { error: "Select a reason for deleting the receipt." };
  return transact(() => {
    const owner = workspaceSession(token);
    if (!hasWorkspacePermission(owner,"Stock Operations","Reverse")) return { error: "Stock IN reversal access is required." };
    const db = staffDb();
    const deletions = permanentDeletionScope("stock-receipt");
    if (deletions.has(id) || stockReceiptVoided(id)) return { deleted: true };
    const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?");
    const laptop = exists.get("workspace_laptop_receipts")
      ? db.prepare("SELECT quantity,location,received_at,received_on FROM workspace_laptop_receipts WHERE id=?").get(id) : undefined;
    const quantity = !laptop && exists.get("workspace_quantity_receipts")
      ? db.prepare("SELECT product_id,quantity,location,faulty,received_at,received_on FROM workspace_quantity_receipts WHERE id=?").get(id) : undefined;
    if (!laptop && !quantity) return { error: "Receipt not found." };
    if(!canUseLocation(owner,(laptop??quantity).location))return {error:"Receiving location access is required."};
    const payment=stockPurchasePayment(id);
    if(payment&&!payment.reversed_on)return {error:"Resolve the linked supplier payment on the receipt before deleting it."};

    let receiptTokens=[];
    if (laptop) {
      const units = db.prepare(`
        SELECT u.token,u.status,u.location,u.updated_at
        FROM workspace_laptop_receipt_units item JOIN inventory_units u ON u.token=item.token WHERE item.receipt_id=?
      `).all(id);
      receiptTokens=units.map(unit=>String(unit.token)).sort((a,b)=>a.localeCompare(b,"en",{numeric:true}));
      const changed = units.find((unit) => !["On hand","Service","Inspection Pending","Pending QC"].includes(String(unit.status)) ||
        unit.location !== laptop.location || unit.updated_at !== laptop.received_at);
      if (changed || units.length !== Number(laptop.quantity)) {
        return { error: changed ? `Token ${changed.token} changed after receiving. Resolve its later activity before deleting this receipt.` : "The receipt token count no longer matches." };
      }
      const serviceJobs = exists.get("workspace_service_jobs") ? db.prepare(`
        SELECT j.id, j.kind, j.status, j.version, json_extract(j.intake,'$.stockReceipt') AS receipt
        FROM workspace_service_jobs j JOIN workspace_laptop_receipt_units item ON j.device_id='token:' || lower(item.token)
        WHERE item.receipt_id=?
      `).all(id) : [];
      for (const job of serviceJobs) {
        if (job.receipt !== id || job.kind !== "Internal Service" || job.status !== "QC Pending" || job.version !== 1 ||
            db.prepare("SELECT 1 FROM workspace_service_photos WHERE job_id=?").get(job.id) ||
            db.prepare(`SELECT 1 FROM workspace_service_stock s JOIN workspace_service_events e ON e.id=s.event_id WHERE e.job_id=?`).get(job.id) ||
            (exists.get("workspace_component_moves") && db.prepare(
              "SELECT 1 FROM workspace_component_moves WHERE json_extract(input,'$.job')=?"
            ).get(job.id))) return { error: "This receipt has linked service activity and cannot be deleted." };
      }
      if (exists.get("workspace_sale_lines") && db.prepare(`
        SELECT 1 FROM workspace_sale_lines line JOIN workspace_laptop_receipt_units item ON item.token=line.stock_id
        WHERE item.receipt_id=? AND line.kind='laptop' LIMIT 1
      `).get(id)) return { error: "This receipt has linked sales activity and cannot be deleted." };
      for (const [table,condition] of [
        ["workspace_inventory_audit","record.token=item.token"],
        ["workspace_inventory_returns","record.token=item.token OR record.replacement_token=item.token"],
        ["workspace_transfer_service","record.token=item.token"],
        ["workspace_transfer_items","record.kind='laptop' AND record.stock_id=item.token"],
      ]) {
        if (exists.get(table) && db.prepare(`
          SELECT 1 FROM ${table} record JOIN workspace_laptop_receipt_units item ON (${condition}) WHERE item.receipt_id=?
        `).get(id)) return {error:"This receipt has linked stock activity and cannot be deleted."};
      }
      if (exists.get("workspace_inspection_tasks")) {
        const inspection = db.prepare(`
          SELECT 1 FROM workspace_inspection_tasks t JOIN workspace_laptop_receipt_units r ON r.token=t.token
          WHERE r.receipt_id=? AND t.status<>'Pending' LIMIT 1
        `).get(id);
        if (inspection) return { error: "This receipt has completed inspections and cannot be deleted." };
        db.prepare("DELETE FROM workspace_inspection_tasks WHERE status='Pending' AND token IN (SELECT token FROM workspace_laptop_receipt_units WHERE receipt_id=?)").run(id);
      }
      if (serviceJobs.length) {
        const removeEvents = db.prepare("DELETE FROM workspace_service_events WHERE job_id=?");
        const removeJob = db.prepare("DELETE FROM workspace_service_jobs WHERE id=?");
        for (const job of serviceJobs) {
          removeEvents.run(job.id);
          removeJob.run(job.id);
        }
      }
      db.prepare("DELETE FROM workspace_laptop_receipt_units WHERE receipt_id=?").run(id);
      const removeUnit = db.prepare("DELETE FROM inventory_units WHERE token=?");
      for (const unit of units) removeUnit.run(unit.token);
      db.prepare("DELETE FROM workspace_laptop_receipts WHERE id=?").run(id);
    }
    if (quantity) {
      const product = quantityProducts().find(({ id }) => id === quantity.product_id);
      const available = (quantity.faulty ? product?.faulty : product?.balances)?.[String(quantity.location)] ?? 0;
      if (available < Number(quantity.quantity)) return { error: "There is insufficient stock at the receiving location to reverse this receipt." };
    }

    if (quantity) {
      if(exists.get("workspace_quantity_receipt_fields"))db.prepare("DELETE FROM workspace_quantity_receipt_fields WHERE receipt_id=?").run(id);
      db.prepare("DELETE FROM workspace_quantity_receipts WHERE id=?").run(id);
    }
    if (exists.get("workspace_receipt_corrections")) db.prepare("DELETE FROM workspace_receipt_corrections WHERE receipt_id=?").run(id);
    administrativeAudit(owner.id,"Stock IN","Delete receipt",id,null,{
      date:(laptop??quantity).received_on,location:(laptop??quantity).location,reason,
      token:laptop?receiptTokens.join(", "):String(quantity.product_id),
    });
    deletions.save(id);
    return { deleted: true };
  });
}
