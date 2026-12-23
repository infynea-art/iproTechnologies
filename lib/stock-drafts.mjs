import { canUseLocation,canStartWorkspaceOperation,hasWorkspacePermission } from "./workspace-policy.mjs";
import { workspaceSession } from "./admin-workspace.mjs";
import { permanentDeletionScope, staffDb, transact } from "./staff-db.mjs";

/** @param {string} request */
export function validDraftId(request) {
  return /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(request);
}

/** @param {number} ownerId */
export function stockDrafts(ownerId) {
  const db = staffDb();
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name='workspace_stock_drafts' AND type='table'").get()) return [];
  return /** @type {{ id: string, category: string, values_json: string, saved_at: number }[]} */ (
    db.prepare("SELECT id, category, values_json, saved_at FROM workspace_stock_drafts WHERE owner_id = ? ORDER BY saved_at DESC").all(ownerId)
  );
}

/** @param {string} token @param {FormData} form */
export function saveStockDraft(token, form) {
  const owner = workspaceSession(token);
  if (!canStartWorkspaceOperation(owner,"Stock Operations")||!canUseLocation(owner,form.get("location"))) return { error: "Stock IN creation access is required for this location." };
  const id = String(form.get("request") ?? "");
  const category = String(form.get("category") ?? "");
  const items = Array.from(form, ([key, value]) => [key, String(value)]);
  const values = JSON.stringify(items);
  if (!validDraftId(id) || !category || category.length > 100 || (category!=="Laptop" && values.length > 300000)) return { error: "The draft could not be saved. Check the receipt form." };
  return transact(() => {
    if (permanentDeletionScope("stock-receipt").has(id)) return {error:"This draft was permanently deleted."};
    const db = staffDb();
    db.exec(`
      CREATE TABLE IF NOT EXISTS workspace_stock_drafts (
        id TEXT PRIMARY KEY, owner_id INTEGER NOT NULL REFERENCES workspace_users(id),
        category TEXT NOT NULL, values_json TEXT NOT NULL CHECK(json_valid(values_json)), saved_at INTEGER NOT NULL
      )
    `);
    db.prepare(`
      INSERT INTO workspace_stock_drafts VALUES (?, ?, ?, ?, unixepoch())
      ON CONFLICT(id) DO UPDATE SET category=excluded.category, values_json=excluded.values_json, saved_at=excluded.saved_at
      WHERE workspace_stock_drafts.owner_id=excluded.owner_id
    `).run(id, owner.id, category, values);
    return { saved: true };
  });
}

/** @param {string} token @param {string} id @param {boolean} [permanently] */
export function clearStockDraft(token, id, permanently = false) {
  const owner = workspaceSession(token);
  if (!hasWorkspacePermission(owner,"Stock Operations",permanently?"Delete Draft":"Create") || !validDraftId(id)) return false;
  return transact(() => {
    if (!stockDrafts(owner.id).some((draft) => draft.id === id)) return false;
    const removed = staffDb().prepare("DELETE FROM workspace_stock_drafts WHERE owner_id = ? AND id = ?").run(owner.id,id).changes;
    if (removed && permanently) permanentDeletionScope("stock-receipt").save(id);
    return Boolean(removed);
  });
}
