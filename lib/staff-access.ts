import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { staffDb, transact, verifyPassword } from "./staff-db.mjs";

type Role = "admin" | "developer";

export const permissions = {
  create: "Create draft listings",
  details: "Edit listing details and specifications",
  prices: "Edit prices, upgrades and advance checkout",
  stock: "Manage stock, transfers and movement history",
  media: "Manage product photos and video",
  publish: "Publish or unpublish listings",
} as const;

export type Permission = keyof typeof permissions;
type Staff = { id: number; email: string; role: Role; permissions: string };
const cookieName = "ipro_staff";
const lifetime = 60 * 60 * 8;
const digest = (token: string) => createHash("sha256").update(token).digest("hex");

export async function currentStaff(): Promise<Staff | undefined> {
  const token = (await cookies()).get(cookieName)?.value;
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return;
  return resolveStaff(digest(token));
}

function resolveStaff(session: string): Staff | undefined {
  return staffDb().prepare(`
    SELECT staff.id, email, role, permissions FROM sessions JOIN staff ON staff.id = staff_id
    WHERE digest = ? AND expires > ? AND enabled = 1
  `).get(session, Date.now()) as Staff | undefined;
}

export function canManageAdmins(staff: Staff | undefined) {
  return staff?.role === "developer";
}

export function hasPermission(staff: Staff, permission: Permission) {
  return canManageAdmins(staff) || (JSON.parse(staff.permissions) as string[]).includes(permission);
}

export async function authenticate(email: string, password: string) {
  const now = Date.now();
  const db = staffDb();
  const allowed = transact(() => {
    db.prepare("DELETE FROM login_attempts WHERE expires <= ?").run(now);
    const count = db.prepare("SELECT attempts FROM login_attempts WHERE email = ?").get(email)?.attempts ?? 0;
    if (Number(count) >= 8) return false;
    db.prepare(`
      INSERT INTO login_attempts (email, attempts, expires) VALUES (?, 1, ?)
      ON CONFLICT(email) DO UPDATE SET attempts = attempts + 1
    `).run(email, now + 15 * 60 * 1000);
    return true;
  });
  if (!allowed) return false;

  const entry = db.prepare("SELECT id, password, enabled FROM staff WHERE email = ?").get(email) as
    | { id: number; password: string; enabled: number }
    | undefined;
  const valid = await verifyPassword(password, entry?.password);
  if (!valid || !entry?.enabled) return false;

  const token = randomBytes(32).toString("hex");
  const jar = await cookies();
  const previous = jar.get(cookieName)?.value;
  const created = transact(() => {
    const unchanged = db.prepare("SELECT id FROM staff WHERE id = ? AND password = ? AND enabled = 1").get(entry.id, entry.password);
    if (!unchanged) return false;
    db.prepare("DELETE FROM sessions WHERE expires <= ? OR digest = ?").run(now, previous ? digest(previous) : "");
    db.prepare("INSERT INTO sessions (digest, staff_id, expires) VALUES (?, ?, ?)").run(digest(token), entry.id, now + lifetime * 1000);
    db.prepare("DELETE FROM login_attempts WHERE email = ?").run(email);
    return true;
  });
  if (!created) return false;
  jar.set(cookieName, token, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: lifetime });
  return true;
}

export async function endSession() {
  const jar = await cookies();
  const token = jar.get(cookieName)?.value;
  if (token) staffDb().prepare("DELETE FROM sessions WHERE digest = ?").run(digest(token));
  jar.delete(cookieName);
}
