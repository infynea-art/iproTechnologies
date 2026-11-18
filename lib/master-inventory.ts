import "server-only";
import { randomUUID } from "node:crypto";
import { parse } from "csv-parse/sync";
import { readSheet, SheetNotFoundError } from "read-excel-file/node";
import { staffDb, transact } from "./staff-db.mjs";

export const sourceColumns = [
  "Token NO.", "Brand", "Series", "Model", "Processor", "Variant", "RAM", "RAM Upgrade Option", "SSD",
  "Screen Size", "Resolution", "Touch / NOn Touch", "Keyboard BL", "Graphics", "Condition", "Remarks",
  "Location", "Offer Price", "Final Price", "Sale Between", "Circle Price", "Circle Final Price", "Serial Number",
] as const;

type SourceField = (typeof sourceColumns)[number];
export type SourceFields = Record<SourceField, string>;
type ExcelNumber = { numberText: string };
type Cell = string | boolean | Date | ExcelNumber | null;
type ImportRow = {
  row: number;
  token: string;
  fields?: SourceFields;
  disposition: "ready" | "existing" | "duplicate" | "invalid";
  error?: string;
};
type Summary = { total: number; imported: number; existing: number; duplicate: number; invalid: number };
type ImportRecord = {
  id: string; name: string; preview: string | null; summary: string | null;
};
const previewLifetime = 24 * 60 * 60 * 1000;

const physicalLocations = new Map([
  ["warehouse", "Warehouse"],
  ["blr store", "BLR Store"],
  ["bangalore store", "Bangalore store"],
  ["chennai store", "Chennai Store"],
  ["other", "Other"],
]);

export function inventoryState(fields: SourceFields) {
  const sourceLocation = fields.Location.trim().toLowerCase();
  const physicalLocation = physicalLocations.get(sourceLocation) ?? null;
  let status: string | null = null;
  if (sourceLocation === "sold") status = "Sold";
  else if (fields.Condition.trim().toLowerCase() === "service" || sourceLocation === "service") status = "Service";
  else if (physicalLocation) status = "On hand";
  return { physicalLocation, status };
}

function cellValue(value: Cell) {
  if (value === null) return "";
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "object") return value.numberText;
  return String(value);
}

function tokenKey(cell: Cell) {
  if (cell === null || typeof cell === "boolean" || cell instanceof Date) return "";
  if (typeof cell === "object") {
    // Excel may store integer identifiers as decimal numbers. The original value is retained separately.
    return /^(\d+)(?:\.0+)?$/.exec(cell.numberText)?.[1] ?? "";
  }
  return cell.trim();
}

function columnKey(value: string) {
  return value.trim().toLowerCase();
}

async function workbookRows(bytes: Buffer): Promise<Cell[][]> {
  const options = { trim: false, parseNumber: (numberText: string) => ({ numberText }) };
  let sheet: string | number = "ALL Details";
  try {
    return await readSheet(bytes, sheet, options) as Cell[][];
  } catch (error) {
    if (!(error instanceof SheetNotFoundError)) throw error;
    const availableSheets = (error as SheetNotFoundError & { sheets?: string[] }).sheets;
    sheet = availableSheets?.find((name) => name.trim().toLowerCase() === "all details") ?? 1;
    return await readSheet(bytes, sheet, options) as Cell[][];
  }
}

export class MasterImportError extends Error {}

async function sourceRows(file: File) {
  if (!file.size || file.size > 4 * 1024 ** 2) throw new MasterImportError("Choose a spreadsheet up to 4 MB.");
  const extension = file.name.split(".").at(-1)?.toLowerCase();
  if (extension !== "xlsx" && extension !== "csv" && extension !== "tsv" && extension !== "txt") {
    throw new MasterImportError("Upload an .xlsx workbook or a UTF-8 CSV, TSV or TXT export.");
  }
  const bytes = Buffer.from(await file.arrayBuffer());
  try {
    if (extension === "xlsx") return await workbookRows(bytes);
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const delimiter = extension === "csv" ? "," : "\t";
    return parse(text, { delimiter, bom: true, relax_quotes: delimiter === "\t", relax_column_count: true }) as string[][];
  } catch {
    throw new MasterImportError("This file could not be read. Verify the sheet name, file format and quoted cells, then upload it again.");
  }
}

export async function previewImport(file: File, staffId: number) {
  const [header = [], ...body] = await sourceRows(file);
  const received = header.map((value) => columnKey(cellValue(value)));
  const expected = sourceColumns.map(columnKey);
  const missing = sourceColumns.filter((_, index) => !received.includes(expected[index]));
  const unexpected = header.filter((_, index) => !expected.includes(received[index])).map(cellValue);
  if (missing.length || unexpected.length || header.length !== expected.length || new Set(received).size !== received.length) {
    const errors = ["The header row must contain all 23 All Details columns exactly once."];
    if (missing.length) errors.push(`Missing: ${missing.join(", ")}.`);
    if (unexpected.length) errors.push(`Unexpected: ${unexpected.map((name) => name || "(blank header)").join(", ")}.`);
    if (new Set(received).size !== received.length) errors.push("Duplicate column names found.");
    throw new MasterImportError(errors.join(" "));
  }
  if (body.length > 5000) throw new MasterImportError("Upload up to 5,000 data rows at a time.");

  const indexes = expected.map((name) => received.indexOf(name));
  const seen = new Map<string, number>();
  const rows: ImportRow[] = [];
  for (const [index, cells] of body.entries()) {
    if (cells.every((value) => cellValue(value) === "")) continue;
    const row = index + 2;
    const sourceToken = cells[indexes[0]] ?? null;
    const token = tokenKey(sourceToken);
    const validToken = /^[a-z0-9][a-z0-9._-]{0,99}$/i.test(token) && !/^\d+\.\d+$/.test(token) && !/^0+$/.test(token);
    if (validToken) {
      const key = token.toLowerCase();
      seen.set(key, (seen.get(key) ?? 0) + 1);
    }
    if (cells.length !== expected.length) {
      rows.push({ row, token, disposition: "invalid", error: `Expected 23 cells. Found ${cells.length}.` });
      continue;
    }
    if (!validToken) {
      rows.push({ row, token: cellValue(sourceToken), disposition: "invalid", error: cellValue(sourceToken).trim() ? "Invalid token number." : "Token number is required." });
      continue;
    }
    const fields = Object.fromEntries(sourceColumns.map((name, column) => [name, cellValue(cells[indexes[column]])])) as SourceFields;
    rows.push({ row, token, fields, disposition: "ready" });
  }
  if (!rows.length) throw new MasterImportError("The sheet has headers but contains no data rows.");

  const db = staffDb();
  const existing = db.prepare("SELECT 1 FROM inventory_units WHERE token = ?");
  for (const row of rows) {
    if (row.disposition !== "ready") continue;
    if ((seen.get(row.token.toLowerCase()) ?? 0) > 1) {
      row.disposition = "duplicate";
      row.error = "Duplicate token in this upload. All rows with this token will be skipped.";
    } else if (existing.get(row.token)) {
      row.disposition = "existing";
      row.error = "Token already exists. The current record will be kept.";
    }
  }

  const id = randomUUID();
  transact(() => {
    db.prepare("DELETE FROM master_imports WHERE preview IS NOT NULL AND created_at < ?").run(Date.now() - previewLifetime);
    db.prepare("INSERT INTO master_imports (id, staff_id, name, created_at, preview) VALUES (?, ?, ?, ?, ?)").run(id, staffId, file.name.slice(0, 200), Date.now(), JSON.stringify(rows));
  });
  return id;
}

export function readImport(id: string, staffId: number) {
  const record = staffDb().prepare(`
    SELECT id, name, preview, summary FROM master_imports
    WHERE id = ? AND staff_id = ? AND (summary IS NOT NULL OR created_at >= ?)
  `).get(id, staffId, Date.now() - previewLifetime) as ImportRecord | undefined;
  if (!record) return;
  return {
    name: record.name,
    rows: record.preview ? JSON.parse(record.preview) as ImportRow[] : undefined,
    summary: record.summary ? JSON.parse(record.summary) as Summary : undefined,
  };
}

export function confirmImport(id: string, staffId: number) {
  const db = staffDb();
  return transact(() => {
    const record = readImport(id, staffId);
    if (!record) throw new MasterImportError("This preview expired or is no longer available. Upload the file again.");
    if (record.summary) return record.summary;
    const rows = record.rows ?? [];
    if (!rows.some((row) => row.disposition === "ready")) throw new MasterImportError("There are no valid new rows to import.");
    const summary: Summary = { total: rows.length, imported: 0, existing: 0, duplicate: 0, invalid: 0 };
    const insert = db.prepare(`
      INSERT INTO inventory_units (token, serial, location, status, remarks, sale_between, updated_at, source_fields)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(token) DO NOTHING
    `);
    for (const row of rows) {
      if (row.disposition !== "ready") {
        summary[row.disposition]++;
        continue;
      }
      const fields = row.fields!;
      const { physicalLocation, status } = inventoryState(fields);
      const saved = insert.run(row.token, fields["Serial Number"], physicalLocation, status, fields.Remarks, fields["Sale Between"], Date.now(), JSON.stringify(fields));
      if (saved.changes) summary.imported++;
      else summary.existing++;
    }
    db.prepare("UPDATE master_imports SET preview = NULL, summary = ? WHERE id = ?").run(JSON.stringify(summary), id);
    return summary;
  });
}

export function masterRecords() {
  const records = staffDb().prepare(`
    SELECT units.token, units.serial, units.location, units.status, units.source_fields AS source,
      json_extract(inventory.product, '$.brand') AS brand,
      json_extract(inventory.product, '$.model') AS model
    FROM inventory_units AS units LEFT JOIN inventory ON inventory.id = units.product_id
    WHERE units.source_fields IS NOT NULL OR json_extract(inventory.product, '$.category') = 'laptops'
  `).all() as { token: string; serial: string; location: string | null; status: string | null; source: string | null; brand: string | null; model: string | null }[];
  return records.map(({ source, ...record }) => {
    const fields = source ? JSON.parse(source) as SourceFields : null;
    return { ...record, fields, brand: fields?.Brand ?? record.brand, model: fields?.Model ?? record.model };
  });
}
