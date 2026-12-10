"""Stage a private workbook for owner approval. Run on the inventory server."""
import argparse
from collections import Counter
from datetime import datetime, timedelta
from decimal import Decimal, InvalidOperation
import hashlib
import importlib.util
import json
from pathlib import Path
import re
import sqlite3
from zipfile import ZipFile

spec = importlib.util.spec_from_file_location("stock_preview", Path(__file__).with_name("preview-stock-workbook.py"))
preview = importlib.util.module_from_spec(spec)
spec.loader.exec_module(preview)

SOURCE_SHEETS = {
    "ALL Details", "Other PC All", "INOUT", "INOUT - Other",
    "RAM & SSD INOUT", "RAM & SSD History", "PC All", "Price Ref", "SYNC ERRORS",
    "_IPRO_LAPTOP_TX", "_IPRO_RAMSSD_TX", "_IPRO_SAFETY_LEDGER_V4",
}
HISTORY = {"INOUT", "INOUT - Other", "RAM & SSD INOUT", "RAM & SSD History"}
LOCATIONS = {"Warehouse", "BLR Store", "Chennai Store", "Other", "SOLD"}


def integer(value):
    if value is None or not value.strip():
        return None
    number = Decimal(value)
    if not number.is_finite() or number % 1 or number < 0:
        raise ValueError("Expected a non-negative whole number")
    return int(number)


def source_records(rows):
    headers = rows[0]
    return [
        (row.number, {label: row.get(column) for column, label in headers.items()})
        for row in rows[1:]
    ]


def normalized_history(raw):
    result = dict(raw)
    date = raw.get("Date")
    if date:
        try:
            serial = Decimal(date)
            if serial.is_finite() and 1 <= serial < 2958466:
                result["Date"] = (datetime(1899, 12, 30) + timedelta(days=float(serial))).isoformat()
        except InvalidOperation:
            pass
    phone = raw.get("Phone Number")
    if phone and re.fullmatch(r"\d+(?:\.\d+)?(?:[Ee][+-]?\d+)?", phone.strip()):
        if "." in phone or "e" in phone.lower():
            number = Decimal(phone)
            if number == number.to_integral_value() and number.adjusted() < 20:
                result["Phone Number"] = str(int(number))
    return result


def stage(workbook, database_path):
    with ZipFile(workbook) as archive:
        files = archive.infolist()
        if len(files) > 1000 or sum(member.file_size for member in files) > 100 * 1024 * 1024:
            raise ValueError("Workbook expands beyond the staging limit")

    source_id = hashlib.sha256(workbook.read_bytes()).hexdigest()
    sheets = dict(preview.workbook_rows(workbook, SOURCE_SHEETS, preserve=True))
    stock = source_records(sheets["ALL Details"])
    products = [(row, raw) for row, raw in source_records(sheets["Other PC All"]) if raw["Category"]]
    records = []
    locations = Counter()
    conditions = Counter()
    tokens = set()
    serials = Counter()
    for row, raw in stock:
        token = preview.token_key(raw["Token NO."].strip())
        location = raw["Location"].strip()
        if not token.isdecimal() or token in tokens or location not in LOCATIONS:
            raise ValueError(f"Invalid token, duplicate token or unknown location on ALL Details row {row}")
        tokens.add(token)
        locations[location] += 1
        if location != "SOLD":
            conditions[(raw["Condition"] or "Unverified").strip()] += 1
        serial = (raw["Serial Number"] or "").strip().casefold()
        if serial and serial != "-":
            serials[serial] += 1
        values = dict(raw)
        values["Token NO."] = token
        if re.fullmatch(r"\d+\.0+", raw["Model"] or ""):
            values["Model"] = raw["Model"].split(".")[0]
        records.append(("ALL Details", row, "laptop", token, raw, values))

    product_locations = Counter()
    product_categories = Counter()
    product_ids = set()
    for row, raw in products:
        product_id = raw["Product ID"].strip()
        if product_id in product_ids:
            raise ValueError(f"Duplicate Product ID on Other PC All row {row}")
        product_ids.add(product_id)
        counts = {location: integer(raw[location]) for location in ("Warehouse", "BLR Store", "Chennai Store")}
        quantity = integer(raw["Total QTY"])
        if quantity is None or sum(value or 0 for value in counts.values()) != quantity:
            raise ValueError(f"Location quantities do not reconcile on Other PC All row {row}")
        product_locations.update({key: value or 0 for key, value in counts.items()})
        product_categories[raw["Category"].strip()] += quantity
        records.append(("Other PC All", row, "product", product_id, raw, {
            **raw, **counts, "Total QTY": quantity, "Faulty Qty": integer(raw["Faulty Qty"]),
        }))

    history_counts = Counter()
    history_statuses = {}
    issued_tokens = {int(token) for token in tokens}
    for name, rows in sheets.items():
        if name in {"ALL Details", "Other PC All"}:
            continue
        for row, raw in source_records(rows):
            if name == "RAM & SSD INOUT" and not any(raw.get(field) for field in ("Date", "Action", "Token No.")):
                continue
            if name in HISTORY:
                history_counts[name] += 1
                history_statuses.setdefault(name, Counter())[(raw.get("Status") or "Unverified").strip()] += 1
                for value in re.split(r"[,;\n]", raw.get("Token NO.") or raw.get("Token No.") or ""):
                    token = preview.token_key(value.strip())
                    if token.isdecimal():
                        issued_tokens.add(int(token))
            kind = "history" if name in HISTORY else "reference"
            records.append((name, row, kind, None, raw, normalized_history(raw) if kind == "history" else raw))

    report = next(
        (raw for _, raw in source_records(sheets["PC All"]) if (raw.get("S.NO") or "").strip() == "GRAND TOTAL"),
        {},
    )
    summary = {
        "format": 2, "laptops": len(tokens), "locations": dict(locations), "conditions": dict(conditions),
        "products": len(product_ids), "productLocations": dict(product_locations), "productCategories": dict(product_categories),
        "historical": dict(history_counts), "historyStatuses": history_statuses,
        "highestIssued": max(issued_tokens), "duplicateSerials": sum(count > 1 for count in serials.values()),
        "cachedPhysical": integer(report.get("Total QTY")),
        "cachedLocations": {location: integer(report.get(f"{location} QTY")) for location in LOCATIONS - {"SOLD"}},
    }
    with sqlite3.connect(database_path.resolve().as_uri() + "?mode=rw", uri=True, timeout=10) as database:
        database.execute("PRAGMA foreign_keys = ON")
        database.executescript("""
            CREATE TABLE IF NOT EXISTS workspace_import_batches (
              id TEXT PRIMARY KEY, label TEXT NOT NULL, summary TEXT NOT NULL,
              staged_at INTEGER NOT NULL, approved_at INTEGER, approved_by INTEGER REFERENCES workspace_users(id)
            );
            CREATE TABLE IF NOT EXISTS workspace_import_rows (
              batch_id TEXT NOT NULL REFERENCES workspace_import_batches(id),
              sheet TEXT NOT NULL, source_row INTEGER NOT NULL, kind TEXT NOT NULL, source_key TEXT,
              raw TEXT NOT NULL CHECK(json_valid(raw)), normalized TEXT NOT NULL CHECK(json_valid(normalized)),
              PRIMARY KEY(batch_id, sheet, source_row)
            );
            CREATE INDEX IF NOT EXISTS workspace_import_kind ON workspace_import_rows(batch_id, kind);
        """)
        with database:
            database.execute("BEGIN IMMEDIATE")
            live = dict(database.execute("SELECT token, status FROM inventory_units"))
            fingerprint = database.execute("""
                SELECT json_group_array(json_array(token, product_id, serial, location, status, remarks,
                  final_price, sale_between, circle_price, circle_final_price, updated_at, source_fields))
                FROM (SELECT * FROM inventory_units ORDER BY token)
            """).fetchone()[0]
            summary["liveFingerprint"] = hashlib.sha256(fingerprint.encode()).hexdigest()
            summary["missingFromLive"] = len(tokens - live.keys())
            summary["missingFromWorkbook"] = len(live.keys() - tokens)
            workbook_sold = {record[3] for record in records if record[2] == "laptop" and record[4]["Location"].strip() == "SOLD"}
            live_sold = {token for token, status in live.items() if status == "Sold"}
            summary["soldStatusChanges"] = len((workbook_sold ^ live_sold) & tokens & live.keys())
            inserted = database.execute(
                "INSERT OR IGNORE INTO workspace_import_batches (id,label,summary,staged_at) VALUES (?,?,?,unixepoch())",
                (source_id, workbook.name, json.dumps(summary)),
            )
            replaced = None
            if not inserted.rowcount:
                replaced = database.execute("""
                    UPDATE workspace_import_batches SET summary = ?, staged_at = unixepoch()
                    WHERE id = ? AND approved_at IS NULL AND (
                      COALESCE(json_extract(summary, '$.format'), 0) < ?
                      OR json_extract(summary, '$.liveFingerprint') IS NOT ?
                    )
                """, (json.dumps(summary), source_id, summary["format"], summary["liveFingerprint"]))
                if replaced.rowcount:
                    database.execute("DELETE FROM workspace_import_rows WHERE batch_id = ?", (source_id,))
            if inserted.rowcount or (replaced and replaced.rowcount):
                database.executemany(
                    "INSERT INTO workspace_import_rows VALUES (?,?,?,?,?,?,?)",
                    ((source_id, sheet, row, kind, key, json.dumps(raw), json.dumps(values)) for sheet, row, kind, key, raw, values in records),
                )
    print(json.dumps({key: value for key, value in summary.items() if key != "liveFingerprint"}, indent=2))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("workbook", type=Path)
    parser.add_argument("--database", required=True, type=Path)
    args = parser.parse_args()
    stage(args.workbook, args.database)
