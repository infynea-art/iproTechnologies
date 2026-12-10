"""Read the authoritative stock sheets without changing the workbook or inventory."""
import argparse
from collections import Counter
from pathlib import Path
import re
import sqlite3
from decimal import Decimal
import xml.etree.ElementTree as ET
from zipfile import ZipFile

MAIN = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
REL = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"


class WorkbookRow(dict):
    def __init__(self, number):
        super().__init__()
        self.number = number


def workbook_rows(path, names, *, preserve=False):
    with ZipFile(path) as workbook:
        strings = []
        if "xl/sharedStrings.xml" in workbook.namelist():
            tree = ET.fromstring(workbook.read("xl/sharedStrings.xml"))
            strings = ["".join(t.text or "" for t in item.iter(MAIN + "t")) for item in tree]
        sheets = ET.fromstring(workbook.read("xl/workbook.xml"))
        relationships = {
            item.attrib["Id"]: item.attrib["Target"]
            for item in ET.fromstring(workbook.read("xl/_rels/workbook.xml.rels"))
        }
        for sheet in sheets.iter(MAIN + "sheet"):
            name = sheet.attrib["name"]
            if name not in names:
                continue
            target = relationships[sheet.attrib[REL + "id"]]
            xml_path = target.lstrip("/") if target.startswith("/") else f"xl/{target}"
            with workbook.open(xml_path) as source:
                rows = []
                for _, row in ET.iterparse(source, events=("end",)):
                    if row.tag != MAIN + "row":
                        continue
                    values = WorkbookRow(int(row.attrib["r"]))
                    for cell in row:
                        if cell.tag != MAIN + "c":
                            continue
                        column = re.match(r"[A-Z]+", cell.attrib["r"]).group()
                        value = cell.findtext(MAIN + "v", "")
                        if cell.get("t") == "s" and value:
                            value = strings[int(value)]
                        elif cell.get("t") == "inlineStr":
                            value = "".join(t.text or "" for t in cell.iter(MAIN + "t"))
                        if value.strip():
                            values[column] = value if preserve else value.strip()
                    if values:
                        rows.append(values)
                    row.clear()
                yield name, rows


def records(rows, first_header):
    header_index = next(i for i, row in enumerate(rows) if row.get("A", "").casefold() == first_header)
    headers = rows[header_index]
    return [{label.casefold(): row.get(column, "") for column, label in headers.items()} for row in rows[header_index + 1:] if row.get("A")]


def token_key(value):
    # Excel serializes numeric token cells with a decimal suffix.
    return re.sub(r"(?<=\d)\.0+$", "", value).casefold() if re.fullmatch(r"\d+(?:\.0+)?", value) else value.casefold()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("workbook", type=Path)
    parser.add_argument("--database", type=Path, help="Compare with an existing SQLite database in read-only mode")
    args = parser.parse_args()
    sheets = dict(workbook_rows(args.workbook, {"ALL Details", "Other PC All"}))
    laptops = records(sheets["ALL Details"], "token no.")
    products = [row for row in records(sheets["Other PC All"], "product id") if row["category"]]
    physical = [row for row in laptops if row["location"].casefold() != "sold"]
    locations = Counter(row["location"] or "Unverified" for row in physical)
    conditions = Counter(row["condition"] or "Unverified" for row in physical)
    categories = Counter()
    for product in products:
        categories[product["category"]] += Decimal(product["total qty"] or "0")
    tokens = Counter(token_key(row["token no."]) for row in laptops)
    serials = Counter(row["serial number"].casefold() for row in laptops if row["serial number"])
    print(f"Laptops: {len(laptops)} total, {len(physical)} physical, {len(laptops) - len(physical)} sold")
    print("Physical by location:", dict(sorted(locations.items())))
    print("Physical by condition:", dict(sorted(conditions.items())))
    print("Other stock:", {key: str(value.normalize()) if value % 1 else str(int(value)) for key, value in sorted(categories.items())})
    print("Other stock total:", int(sum(categories.values())))
    print("Repeated tokens:", sum(count > 1 for count in tokens.values()))
    print("Repeated non-empty serials:", sum(count > 1 for count in serials.values()))
    if args.database:
        with sqlite3.connect(args.database.resolve().as_uri() + "?mode=ro", uri=True) as database:
            live = dict(database.execute("SELECT lower(token), status FROM inventory_units"))
        workbook_sold = {token_key(row["token no."]) for row in laptops if row["location"].casefold() == "sold"}
        live_sold = {token for token, status in live.items() if str(status).casefold() == "sold"}
        print(f"Live laptops: {len(live)} total, {len(live) - len(live_sold)} physical, {len(live_sold)} sold")
        print("Workbook tokens missing from live:", len(tokens.keys() - live.keys()))
        print("Live tokens missing from workbook:", len(live.keys() - tokens.keys()))
        print("Shared tokens with different sold status:", len((workbook_sold ^ live_sold) & tokens.keys() & live.keys()))


if __name__ == "__main__":
    main()
