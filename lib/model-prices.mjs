import { createHash } from "node:crypto";
import { staffDb } from "./staff-db.mjs";

/** @typedef {{offer:string|null;final:string|null}} ModelPrices */
const key = values => createHash("sha256").update(JSON.stringify(values)).digest("hex");
const normalize = value => String(value ?? "").trim().toLowerCase().replace(/\s+/g,"");

/** @param {Record<string,string|null>} fields */
export function laptopPriceKey(fields) {
  if(!fields.Brand||!fields.Model)return "";
  return key(["laptop",fields.Brand,fields.Series,fields.Model,fields.Variant||fields.Processor,fields.RAM,fields.SSD].map(normalize));
}

/** @param {string} id */
export const productPriceKey = id => key(["product",id]);

/** @returns {Map<string,ModelPrices>} */
export function modelPrices() {
  const db=staffDb();
  if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='workspace_model_prices'").get())return new Map();
  return new Map(/** @type {{key:string;offer:string|null;final:string|null}[]} */ (db.prepare(
    "SELECT key,offer,final FROM workspace_model_prices"
  ).all()).map(({key,offer,final})=>[key,{offer,final}]));
}

/** @param {string} key @param {ModelPrices} prices */
export function writeModelPrices(key,prices) {
  const db=staffDb();
  db.exec(`CREATE TABLE IF NOT EXISTS workspace_model_prices (
    key TEXT PRIMARY KEY, offer TEXT, final TEXT
  )`);
  db.prepare(`INSERT INTO workspace_model_prices VALUES(?,?,?)
    ON CONFLICT(key) DO UPDATE SET offer=excluded.offer,final=excluded.final`).run(key,prices.offer,prices.final);
}

/** @param {ModelPrices|undefined} price */
export function assignedPriceFields(price) {
  return {
    ...(price?.offer!=null?{"Offer Price":price.offer}:{}),
    ...(price?.final!=null?{"Final Price":price.final}:{}),
  };
}
