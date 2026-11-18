import "server-only";
import { staffDb } from "./staff-db.mjs";

export const sourceColumns = [
  "Token NO.", "Brand", "Series", "Model", "Processor", "Variant", "RAM", "RAM Upgrade Option", "SSD",
  "Screen Size", "Resolution", "Touch / NOn Touch", "Keyboard BL", "Graphics", "Condition", "Remarks",
  "Location", "Offer Price", "Final Price", "Sale Between", "Circle Price", "Circle Final Price", "Serial Number",
] as const;

type SourceField = (typeof sourceColumns)[number];
export type SourceFields = Record<SourceField, string>;

export function masterRecords() {
  const records = staffDb().prepare(`
    SELECT units.token, units.serial, units.location, units.status, units.source_fields AS source,
      json_extract(inventory.product, '$.brand') AS brand,
      json_extract(inventory.product, '$.model') AS model,
      json_extract(inventory.product, '$.details') AS catalogue_details
    FROM inventory_units AS units LEFT JOIN inventory ON inventory.id = units.product_id
    WHERE units.source_fields IS NOT NULL OR json_extract(inventory.product, '$.category') = 'laptops'
  `).all() as { token: string; serial: string; location: string | null; status: string | null; source: string | null; brand: string | null; model: string | null; catalogue_details: string | null }[];
  return records.map(({ source, catalogue_details, ...record }) => {
    const fields = source ? JSON.parse(source) as SourceFields : null;
    const catalogueDetails = catalogue_details ? JSON.parse(catalogue_details) as { label: string; value: string }[] : [];
    return { ...record, fields, catalogueDetails, brand: fields?.Brand ?? record.brand, model: fields?.Model ?? record.model };
  });
}
