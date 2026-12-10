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
    if (!owner || owner.role !== "Owner / Super Admin") return { error: "Owner access is required to correct a receipt." };
    if (stockReceiptVoided(receiptId)) return { error: "This receipt has been deleted." };
    const db = staffDb();
    const lookup = db.prepare("SELECT 1 FROM sqlite_master WHERE name = ? AND type = 'table'");
    for (const table of ["workspace_laptop_receipts", "workspace_quantity_receipts"]) {
      if (!lookup.get(table)) continue;
      const previous = db.prepare(`SELECT received_on, remarks FROM ${table} WHERE id = ?`).get(receiptId);
      if (!previous) continue;
      if (previous.received_on === date && previous.remarks === remarks) return { saved: true };
      if (previous.received_on !== value("previousDate") || previous.remarks !== value("previousRemarks")) {
        return { error: "This receipt changed. Reopen it before submitting another correction." };
      }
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
