import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { hashPassword, staffDb, transact } from "../lib/staff-db.mjs";

const email = process.argv[2]?.trim().toLowerCase();
if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
  console.error("Usage: npm run staff:setup -- owner@example.com");
  process.exit(1);
}

const output = new Writable({ write(_chunk, _encoding, done) { done(); } });
const input = createInterface({ input: process.stdin, output, terminal: process.stdin.isTTY });
if (process.stdin.isTTY) process.stderr.write("Account owner password (12–128 characters, hidden): ");
const iterator = input[Symbol.asyncIterator]();
const { value: password } = await iterator.next();
input.close();
if (process.stdin.isTTY) process.stderr.write("\n");
if (typeof password !== "string" || password.length < 12 || password.length > 128) {
  console.error("Enter a password between 12 and 128 characters.");
  process.exit(1);
}

const hash = await hashPassword(password);
transact(() => {
  const db = staffDb();
  const existing = db.prepare("SELECT id, role FROM staff WHERE email = ?").get(email);
  if (existing?.role === "admin") throw new Error("An admin already uses that email.");
  if (existing) {
    db.prepare("UPDATE staff SET password = ?, enabled = 1 WHERE id = ?").run(hash, existing.id);
    db.prepare("DELETE FROM sessions WHERE staff_id = ?").run(existing.id);
  } else {
    db.prepare("INSERT INTO staff (email, password, role) VALUES (?, ?, 'developer')").run(email, hash);
  }
});
console.log("Account owner login is ready at /admin.");
