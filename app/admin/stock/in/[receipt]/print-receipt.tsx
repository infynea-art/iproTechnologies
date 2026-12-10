"use client";

export function PrintReceipt() {
  return <button type="button" className="admin-primary admin-print-receipt" onClick={() => window.print()}>Print stock receipt</button>;
}
