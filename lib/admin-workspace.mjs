import { verifyAuthenticatorCode } from "./workspace-totp.mjs";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { hashPassword, staffDb, transact, verifyPassword } from "./staff-db.mjs";

const digest = (value) => createHash("sha256").update(value).digest("hex");
const now = () => Math.floor(Date.now() / 1000);
const hour = 3600;

function db() {
  const database = staffDb();
  database.exec(`
    CREATE TABLE IF NOT EXISTS workspace_locations (
      id TEXT PRIMARY KEY, name TEXT UNIQUE NOT NULL
    );
    INSERT OR IGNORE INTO workspace_locations VALUES
      ('warehouse', 'Warehouse'), ('blr', 'BLR Store'),
      ('chennai', 'Chennai Store'), ('other', 'Other / Outside Service');
    CREATE TABLE IF NOT EXISTS workspace_roles (
      id TEXT PRIMARY KEY, name TEXT UNIQUE NOT NULL
    );
    INSERT OR IGNORE INTO workspace_roles VALUES
      ('owner', 'Owner / Super Admin'), ('administrator','Administrator'), ('store-manager','Store Manager'), ('sales','Sales Staff'), ('inventory', 'Inventory Manager'),
      ('warehouse', 'Warehouse Staff'), ('service', 'Service Technician'),
      ('blr', 'BLR Store Staff'), ('chennai', 'Chennai Store Staff'),
      ('accounts', 'Accounts Staff'), ('purchase', 'Purchase Manager'),
      ('storefront', 'Storefront Manager');
    CREATE TABLE IF NOT EXISTS workspace_users (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL COLLATE NOCASE UNIQUE,
      mobile TEXT NOT NULL, password TEXT NOT NULL,
      role_id TEXT NOT NULL REFERENCES workspace_roles(id),
      location_id TEXT NOT NULL REFERENCES workspace_locations(id),
      enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
      created_at INTEGER NOT NULL, last_login INTEGER
    );
    CREATE TABLE IF NOT EXISTS workspace_business (
      id INTEGER PRIMARY KEY CHECK (id = 1), name TEXT NOT NULL,
      default_location TEXT NOT NULL REFERENCES workspace_locations(id),
      time_zone TEXT NOT NULL, currency TEXT NOT NULL,
      owner_id INTEGER NOT NULL REFERENCES workspace_users(id)
    );
    CREATE TABLE IF NOT EXISTS workspace_sessions (
      digest TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES workspace_users(id),
      expires_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS workspace_session_user ON workspace_sessions(user_id);
    CREATE TABLE IF NOT EXISTS workspace_auth_events (
      id INTEGER PRIMARY KEY, user_id INTEGER REFERENCES workspace_users(id),
      action TEXT NOT NULL, occurred_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS workspace_auth_limits (
      scope TEXT PRIMARY KEY, attempts INTEGER NOT NULL, expires_at INTEGER NOT NULL
    );
  `);
  return database;
}

export function workspaceReady() {
  return Boolean(db().prepare("SELECT 1 FROM workspace_business WHERE id = 1").get());
}

export function workspaceLocations() {
  return /** @type {{ id: string, name: string }[]} */ (
    db().prepare("SELECT id, name FROM workspace_locations ORDER BY rowid").all()
  );
}

/** @param {string} scope @param {number} limit */
function allowAttempt(scope, limit) {
  const database = db();
  const time = now();
  return transact(() => {
    database.prepare("DELETE FROM workspace_auth_limits WHERE expires_at <= ?").run(time);
    const result = database.prepare(`
      INSERT INTO workspace_auth_limits VALUES (?, 1, ?)
      ON CONFLICT(scope) DO UPDATE SET attempts = attempts + 1
      WHERE attempts < ? RETURNING attempts
    `).get(scope, time + 900, limit);
    return Boolean(result);
  });
}

/** @param {{ name: string, email: string, mobile: string, password: string, business: string, location: string, code: string }} details */
export async function createWorkspaceOwner(details) {
  const database = db();
  const code = process.env.IPRO_ADMIN_SETUP_KEY;
  if (!code || code.length < 32 || workspaceReady() || !allowAttempt("setup", 12)) return false;
  if (!timingSafeEqual(Buffer.from(digest(code)), Buffer.from(digest(details.code)))) return false;
  if (!workspaceLocations().some((location) => location.id === details.location)) return false;
  const password = await hashPassword(details.password);
  return transact(() => {
    if (workspaceReady()) return false;
    const owner = database.prepare(`
      INSERT INTO workspace_users (name, email, mobile, password, role_id, location_id, created_at)
      VALUES (?, ?, ?, ?, 'owner', ?, ?)
    `).run(details.name, details.email, details.mobile, password, details.location, now());
    database.prepare(`
      INSERT INTO workspace_business VALUES (1, ?, ?, 'Asia/Kolkata', 'INR', ?)
    `).run(details.business, details.location, owner.lastInsertRowid);
    database.prepare("INSERT INTO workspace_auth_events (user_id, action, occurred_at) VALUES (?, 'owner_created', ?)").run(owner.lastInsertRowid, now());
    return true;
  });
}

/** @param {string} email @param {string} password @param {boolean} remember @param {string} [otp] */
export async function signInWorkspace(email, password, remember, otp="") {
  const database = db();
  if (!allowAttempt("login", 120) || !allowAttempt(`login:${digest(email)}`, 8)) return null;
  const account = /** @type {{id: number, password: string}|undefined} */ (
    database.prepare("SELECT id, password FROM workspace_users WHERE email = ? AND enabled = 1").get(email)
  );
  if (!await verifyPassword(password, account?.password) || !account) return null;

  const token = randomBytes(32).toString("hex");
  const maxAge = (remember ? 24 * 14 : 8) * hour;
  const time = now();
  return transact(() => {
    const verified=database.prepare("SELECT 1 FROM workspace_users WHERE id=? AND enabled=1 AND password=?").get(account.id,account.password);
    if(!verified||!verifyAuthenticatorCode(account.id,otp))return null;
    const updated = database.prepare("UPDATE workspace_users SET last_login = ? WHERE id = ? AND enabled = 1 AND password = ?").run(time, account.id,account.password);
    if (!updated.changes) return null;
    database.prepare("DELETE FROM workspace_sessions WHERE expires_at <= ?").run(time);
    database.prepare("INSERT INTO workspace_sessions VALUES (?, ?, ?)").run(digest(token), account.id, time + maxAge);
    database.prepare("INSERT INTO workspace_auth_events (user_id, action, occurred_at) VALUES (?, 'signed_in', ?)").run(account.id, time);
    database.prepare("DELETE FROM workspace_auth_limits WHERE scope = ?").run(`login:${digest(email)}`);
    return { token, maxAge };
  });
}

/** @param {string} token */
export function workspaceSession(token) {
  if (!/^[a-f0-9]{64}$/.test(token)) return null;
  return /** @type {{ id: number, name: string, email: string, role: string, roleId:string, location: string, locationId:string, business: string } | undefined} */ (
    db().prepare(`
      SELECT u.id, u.name, u.email, r.name AS role, u.role_id AS roleId, l.name AS location, u.location_id AS locationId, b.name AS business
      FROM workspace_sessions s JOIN workspace_users u ON s.user_id = u.id
      JOIN workspace_roles r ON u.role_id = r.id
      JOIN workspace_locations l ON u.location_id = l.id
      CROSS JOIN workspace_business b
      WHERE s.digest = ? AND s.expires_at > ? AND u.enabled = 1
    `).get(digest(token), now())
  ) ?? null;
}

/** @param {number} userId */
export function workspaceLoginActivity(userId) {
  return /** @type {{ id: number, action: string, occurred_at: number }[]} */ (
    db().prepare(`
      SELECT id, action, occurred_at FROM workspace_auth_events
      WHERE user_id = ? ORDER BY id DESC LIMIT 20
    `).all(userId)
  );
}

/** @param {string} token @param {boolean} all */
export function signOutWorkspace(token, all) {
  const database = db();
  transact(() => {
    const session = workspaceSession(token);
    if (!session) return;
    if (all) database.prepare("DELETE FROM workspace_sessions WHERE user_id = ?").run(session.id);
    else database.prepare("DELETE FROM workspace_sessions WHERE digest = ?").run(digest(token));
    database.prepare("INSERT INTO workspace_auth_events (user_id, action, occurred_at) VALUES (?, ?, ?)").run(session.id, all ? "signed_out_all" : "signed_out", now());
  });
}

/** @param {string} token @param {FormData} form */
export async function updateWorkspaceProfile(token,form) {
  const actor=workspaceSession(token);
  if(!actor)return "Sign in to continue.";
  const name=String(form.get("name")??"").trim();
  const email=String(form.get("email")??"").trim().toLowerCase();
  const mobile=String(form.get("mobile")??"").trim();
  const password=String(form.get("password")??"");
  if(!name||name.length>100||email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||mobile&&(!/^[+\d ()-]{7,25}$/.test(mobile)||mobile.replace(/\D/g,"").length<7))
    return "Enter a valid name, email address and phone number.";
  if(!allowAttempt("profile:"+actor.id,8))return "Too many attempts. Try again in 15 minutes.";
  const database=db();
  const current=database.prepare("SELECT password FROM workspace_users WHERE id=? AND enabled=1").get(actor.id);
  if(password.length>250||!await verifyPassword(password,current?.password))return "Enter your current password to save your profile.";
  return transact(()=>{
    const currentActor=workspaceSession(token);
    if(currentActor?.id!==actor.id)return "Sign in again to save your profile.";
    if(database.prepare("SELECT 1 FROM workspace_users WHERE email=? AND id<>?").get(email,actor.id))return "This email address is already in use.";
    const changed=database.prepare("UPDATE workspace_users SET name=?,email=?,mobile=? WHERE id=? AND enabled=1 AND password=?")
      .run(name,email,mobile,actor.id,current?.password);
    if(!changed.changes)return "Your sign-in details changed. Sign in again and retry.";
    database.prepare("DELETE FROM workspace_auth_limits WHERE scope=?").run("profile:"+actor.id);
    database.prepare("INSERT INTO workspace_auth_events(user_id,action,occurred_at) VALUES(?, 'profile_updated', ?)").run(actor.id,now());
    return "";
  });
}
