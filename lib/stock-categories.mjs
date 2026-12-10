import { workspaceSession } from "./admin-workspace.mjs";
import { staffDb, transact } from "./staff-db.mjs";

/** @typedef {{ label: string, type: string, required: boolean, options: string[] }} Specification */
/** @typedef {{ name: string, description: string, icon: string, conditions: string[], fields: Specification[] }} StockCategory */

export function customStockCategories() {
  const db = staffDb();
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name='workspace_stock_categories' AND type='table'").get()) return [];
  return /** @type {{ definition: string }[]} */ (db.prepare("SELECT definition FROM workspace_stock_categories ORDER BY name").all())
    .map((row) => /** @type {StockCategory} */ (JSON.parse(row.definition)));
}

export function stockFieldLayouts() {
  const db = staffDb();
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name='workspace_stock_field_layouts' AND type='table'").get()) return {};
  return Object.fromEntries(/** @type {{ category: string, definition: string }[]} */ (
    db.prepare("SELECT category, definition FROM workspace_stock_field_layouts").all()
  ).map((row) => [row.category, /** @type {{hidden: string[], fields: Specification[]}} */ (JSON.parse(row.definition))]));
}

/** @param {FormData} form @param {Specification[]} fields */
export function readStockFields(form, fields) {
  const entries = fields.map(({ label, type, options, required }) => {
    const key = `extra:${label}`;
    const value = type === "multiple"
      ? [...new Set(form.getAll(key).map(String))].sort().join(", ")
      : String(form.get(key) ?? "").trim();
    const valid = !value ? !required : value.length <= 150 &&
      (type !== "number" || Number.isFinite(Number(value))) &&
      (type !== "select" || options.includes(value)) &&
      (type !== "boolean" || ["Yes", "No"].includes(value)) &&
      (type !== "multiple" || value.split(", ").every((item) => options.includes(item)));
    return { label, value, valid };
  });
  const invalid = entries.find(({ valid }) => !valid);
  return invalid ? { error: `Check the ${invalid.label} specification.` } : {
    values: Object.fromEntries(entries.map(({ label, value }) => [label, value])),
  };
}

/** @param {string} session @param {FormData} form @param {string[]} builtIn @param {{label: string, required: boolean}[]} [standard] */
export function createStockCategory(session, form, builtIn, standard = []) {
  const editing = String(form.get("editCategory") ?? "");
  const name = editing || String(form.get("name") ?? "").trim();
  const previous = editing ? customStockCategories().find((item) => item.name === name) : undefined;
  const editingStandard = Boolean(editing && builtIn.includes(editing));
  if (editing && !previous && !editingStandard) return { error: "That category does not exist." };
  const hidden = form.getAll("hiddenField").map(String);
  const description = previous?.description ?? String(form.get("description") ?? "").trim();
  const icon = previous?.icon ?? (editingStandard ? "box" : String(form.get("icon") ?? ""));
  const conditions = previous?.conditions ?? (editingStandard ? ["Unused"] : String(form.get("conditions") ?? "").split(",").map((item) => item.trim()).filter(Boolean));
  const fieldNames = form.getAll("fieldName");
  const types = form.getAll("fieldType");
  const values = form.getAll("fieldOptions");
  const required = new Set(form.getAll("fieldRequired"));
  const fields = fieldNames.map((field, index) => ({
    label: String(field).trim(), type: String(types[index]), required: required.has(String(index)),
    options: String(values[index] ?? "").split(",").map((item) => item.trim()).filter(Boolean),
  })).filter(({ label }) => label);
  const identifiers = ["category", "condition", "date", "intent", "location", "product", "quantity", "remarks", "request", "unitserial", "unitremarks", "productname", "health percentage", "serial number", "supplier", "purchase reference", "purchase cost"];
  if (
    !/^[\p{L}\p{N}][\p{L}\p{N} &()/-]{0,49}$/u.test(name) ||
    (!editingStandard && builtIn.some((item) => item.toLowerCase() === name.toLowerCase())) ||
    hidden.some((label) => !standard.some((item) => item.label === label && !item.required)) ||
    description.length > 300 || !["box", "monitor", "memory", "specs"].includes(icon) ||
    conditions.length < 1 || conditions.length > 12 || new Set(conditions).size !== conditions.length ||
    conditions.some((item) => item.length > 40) || fields.length > 12 ||
    new Set(fields.map(({ label }) => label.toLowerCase())).size !== fields.length ||
    fields.some(({ label, type, options }) =>
      !/^[\p{L}\p{N}][\p{L}\p{N} &()/-]{0,49}$/u.test(label) || identifiers.includes(label.toLowerCase()) || standard.some((item) => item.label.toLowerCase() === label.toLowerCase()) ||
      !["text", "number", "select", "boolean", "multiple"].includes(type) ||
      ((type === "select" || type === "multiple") && (!options.length || options.length > 30 ||
        new Set(options).size !== options.length || options.some((item) => item.length > 100))))
  ) return { error: "Check the category name, conditions and specification fields." };

  return transact(() => {
    const owner = workspaceSession(session);
    if (!owner || owner.role !== "Owner / Super Admin") return { error: "Owner access is required to create a category." };
    const db = staffDb();
    if (editingStandard) {
      db.exec(`CREATE TABLE IF NOT EXISTS workspace_stock_field_layouts (
        category TEXT PRIMARY KEY, definition TEXT NOT NULL CHECK(json_valid(definition))
      )`);
      db.prepare(`INSERT INTO workspace_stock_field_layouts VALUES (?, ?)
        ON CONFLICT(category) DO UPDATE SET definition=excluded.definition`).run(name, JSON.stringify({ hidden, fields }));
      return { updated: name };
    }
    if (previous) {
      db.prepare("UPDATE workspace_stock_categories SET definition = ? WHERE name = ?").run(JSON.stringify({ ...previous, fields }), name);
      return { updated: name };
    }
    db.exec(`
      CREATE TABLE IF NOT EXISTS workspace_stock_categories (
        name TEXT PRIMARY KEY COLLATE NOCASE,
        definition TEXT NOT NULL CHECK(json_valid(definition)),
        created_by INTEGER NOT NULL REFERENCES workspace_users(id), created_at INTEGER NOT NULL
      )
    `);
    const saved = db.prepare("INSERT OR IGNORE INTO workspace_stock_categories VALUES (?, ?, ?, unixepoch())")
      .run(name, JSON.stringify({ name, description, icon, conditions, fields }), owner.id);
    return saved.changes ? { created: name } : { error: "A category with this name already exists." };
  });
}
