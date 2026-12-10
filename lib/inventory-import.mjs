import { createHash } from "node:crypto";
import { workspaceSession } from "./admin-workspace.mjs";
import { staffDb, transact } from "./staff-db.mjs";

export function latestInventoryImport() {
  const db = staffDb();
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'workspace_import_batches'").get()) return undefined;
  return db.prepare(`
    SELECT id, label, summary, approved_at FROM workspace_import_batches
    ORDER BY staged_at DESC, rowid DESC LIMIT 1
  `).get();
}

const locations = { Warehouse: "Warehouse", "BLR Store": "Bangalore store", "Chennai Store": "Chennai store", Other: "Other" };

/** @param {string | null} value */
function amount(value) {
  const text = value?.trim();
  return text && /^\d+(?:\.0+)?$/.test(text) && Number.isSafeInteger(Number(text)) ? Number(text) : null;
}

/** @param {string} token @param {string} batchId */
export function approveInventoryImport(token, batchId) {
  const db = staffDb();
  return transact(() => {
    const user = workspaceSession(token);
    if (!user || user.role !== "Owner / Super Admin") return "denied";
    const batch = latestInventoryImport();
    if (!batch || batch.id !== batchId) return "stale";
    if (batch.approved_at) return "approved";
    if (db.prepare("SELECT 1 FROM workspace_import_batches WHERE approved_at IS NOT NULL").get()) return "stale";

    if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='workspace_service_jobs'").get() && db.prepare(`
      SELECT 1 FROM workspace_service_jobs j JOIN workspace_import_rows row ON j.device_id='token:' || lower(row.source_key)
      WHERE row.batch_id=? AND row.kind='laptop' AND j.status NOT IN ('Delivered','Returned Without Repair','Deleted')
        AND NOT(j.kind='Internal Service' AND j.status='Service Done') LIMIT 1
    `).get(batchId)) return "service";
    const summary = JSON.parse(String(batch.summary));
    const fingerprintRow = db.prepare(`
      SELECT json_group_array(json_array(token, product_id, serial, location, status, remarks,
        final_price, sale_between, circle_price, circle_final_price, updated_at, source_fields)) AS inventory
      FROM (SELECT * FROM inventory_units ORDER BY token)
    `).get();
    const fingerprint = createHash("sha256").update(String(fingerprintRow?.inventory)).digest("hex");
    if (fingerprint !== summary.liveFingerprint || summary.missingFromWorkbook || summary.missingFromLive) return "stale";

    db.exec(`
      CREATE TABLE IF NOT EXISTS workspace_import_prior_units (
        batch_id TEXT NOT NULL REFERENCES workspace_import_batches(id),
        token TEXT NOT NULL, previous TEXT NOT NULL CHECK(json_valid(previous)),
        PRIMARY KEY(batch_id, token)
      );
      CREATE TABLE IF NOT EXISTS workspace_token_sequence (
        id INTEGER PRIMARY KEY CHECK(id = 1), highest_issued INTEGER NOT NULL
      );
    `);
    const prior = db.prepare("INSERT INTO workspace_import_prior_units VALUES (?, ?, ?)");
    const existing = db.prepare("SELECT * FROM inventory_units WHERE token = ?");
    const update = db.prepare(`
      UPDATE inventory_units SET serial = ?, location = ?, status = ?, remarks = ?, final_price = ?,
        sale_between = ?, circle_price = ?, circle_final_price = ?, updated_at = ?, source_fields = ?
      WHERE token = ?
    `);
    const rows = db.prepare("SELECT source_key, normalized FROM workspace_import_rows WHERE batch_id = ? AND kind = 'laptop'").all(batchId);
    const time = Math.floor(Date.now() / 1000);
    for (const row of rows) {
      const key = String(row.source_key);
      const previous = existing.get(key);
      if (!previous) throw new Error("The reviewed token no longer exists");
      const source = JSON.parse(String(row.normalized));
      const sold = source.Location === "SOLD";
      const location = sold ? null : locations[/** @type {keyof typeof locations} */ (source.Location)];
      const previousSource = JSON.parse(String(previous.source_fields ?? "{}"));
      const specsMatch = ["Brand", "Series", "Model", "Variant", "RAM", "SSD", "Graphics", "Condition", "Remarks"]
        .every((field) => String(previousSource[field] ?? "").trim() === String(source[field] ?? "").trim());
      const status = sold ? "Sold"
        : source.Condition === "Service" ? "Service"
        : source.Condition === "For Circle" ? "For Circle"
        : previous.status === "Pending QC" ? "Pending QC"
        : previous.status === "On hand" && specsMatch && source.Location === previousSource.Location ? "On hand"
        : "Unverified";
      prior.run(batchId, key, JSON.stringify(previous));
      update.run(source["Serial Number"]?.trim() ?? "", location, status, source.Remarks ?? "", amount(source["Final Price"]),
        source["Sale Between"] ?? "", amount(source["Circle Price"]), amount(source["Circle Final Price"]), time, String(row.normalized), key);
    }

    db.prepare(`
      INSERT INTO workspace_token_sequence VALUES (1, ?)
      ON CONFLICT(id) DO UPDATE SET highest_issued = max(highest_issued, excluded.highest_issued)
    `).run(summary.highestIssued);
    db.prepare("UPDATE workspace_import_batches SET approved_at = ?, approved_by = ? WHERE id = ?").run(time, user.id, batchId);
    return "approved";
  });
}
