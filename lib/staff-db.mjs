import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const derive = promisify(scrypt);
let database;

export function staffDb() {
  if (database) return database;
  // The live database belongs on a runtime volume and must stay out of build tracing.
  const path = resolve(/* turbopackIgnore: true */ process.env.IPRO_INVENTORY_DB || ".data/inventory.sqlite");
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS staff (
      id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, password TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('admin','developer')), permissions TEXT NOT NULL DEFAULT '[]',
      enabled INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS sessions (
      digest TEXT PRIMARY KEY, staff_id INTEGER NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
      expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS login_attempts (
      email TEXT PRIMARY KEY, attempts INTEGER NOT NULL, expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS inventory (
      id TEXT PRIMARY KEY, product TEXT NOT NULL, published INTEGER NOT NULL DEFAULT 0,
      balances TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS movements (
      id INTEGER PRIMARY KEY, request_id TEXT NOT NULL UNIQUE,
      product_id TEXT NOT NULL REFERENCES inventory(id), staff_id INTEGER NOT NULL REFERENCES staff(id),
      recorded_at INTEGER NOT NULL, quantity INTEGER NOT NULL, source TEXT, destination TEXT,
      reference TEXT NOT NULL, notes TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS movement_product ON movements(product_id, id DESC);
    CREATE TABLE IF NOT EXISTS movement_details (
      movement_id INTEGER PRIMARY KEY REFERENCES movements(id) ON DELETE CASCADE,
      occurred_on TEXT NOT NULL, customer TEXT NOT NULL, phone TEXT NOT NULL,
      sale_amount INTEGER, payment_reference TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS movement_records (
      movement_id INTEGER PRIMARY KEY REFERENCES movements(id) ON DELETE CASCADE,
      movement_type TEXT NOT NULL, product_snapshot TEXT NOT NULL,
      token TEXT NOT NULL, serial_numbers TEXT NOT NULL, remarks TEXT NOT NULL,
      final_price INTEGER, payment_details TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS inventory_units (
      token TEXT PRIMARY KEY COLLATE NOCASE, product_id TEXT NOT NULL REFERENCES inventory(id),
      serial TEXT NOT NULL DEFAULT '', location TEXT, status TEXT NOT NULL,
      remarks TEXT NOT NULL DEFAULT '', final_price INTEGER, sale_between TEXT NOT NULL DEFAULT '',
      circle_price INTEGER, circle_final_price INTEGER,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS unit_product_location ON inventory_units(product_id, location);
    CREATE TABLE IF NOT EXISTS movement_components (
      movement_id INTEGER PRIMARY KEY REFERENCES movements(id) ON DELETE CASCADE,
      laptop_token TEXT NOT NULL, previous_component TEXT NOT NULL, component_context TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS media (
      id TEXT PRIMARY KEY, product_id TEXT NOT NULL REFERENCES inventory(id),
      content_type TEXT NOT NULL, data BLOB NOT NULL
    );
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY);
  `);
  database = db;
  return db;
}

/** @template T @param {() => T} work @returns {T} */
export function transact(work) {
  const db = staffDb();
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = work();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

/** @param {string} password */
export async function hashPassword(password) {
  const salt = randomBytes(16).toString("hex");
  const key = await derive(password, salt, 64);
  return `${salt}:${key.toString("hex")}`;
}

/** @param {string} password @param {string | undefined} hash */
export async function verifyPassword(password, hash) {
  const [salt, key] = (hash ?? `${"0".repeat(32)}:${"0".repeat(128)}`).split(":");
  const candidate = await derive(password, salt, 64);
  const matches = timingSafeEqual(candidate, Buffer.from(key, "hex"));
  return Boolean(hash && matches);
}
