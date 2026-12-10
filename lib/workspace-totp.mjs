import { createHmac,randomBytes,timingSafeEqual } from "node:crypto";
import { staffDb } from "./staff-db.mjs";
import { policyTable } from "./workspace-policy.mjs";

const alphabet="ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const epoch=()=>Math.floor(Date.now()/1000);

function base32(buffer) {
  let bits=0,value=0,result="";
  for(const byte of buffer) {
    value=(value<<8)|byte;bits+=8;
    while(bits>=5) { result+=alphabet[(value>>>(bits-5))&31];bits-=5; }
  }
  if(bits)result+=alphabet[(value<<(5-bits))&31];
  return result;
}

export function authenticatorStatus(user) {
  if(!policyTable("workspace_authenticator"))return {enabled:false,pending:false};
  const row=staffDb().prepare("SELECT verified,created_at FROM workspace_authenticator WHERE user_id=?").get(user);
  return {enabled:Boolean(row?.verified),pending:Boolean(row&&!row.verified&&Number(row.created_at)>epoch()-900)};
}

export function pendingAuthenticator(user) {
  if(!authenticatorStatus(user).pending)return "";
  const row=staffDb().prepare("SELECT secret FROM workspace_authenticator WHERE user_id=? AND verified=0").get(user);
  return row?base32(Buffer.from(String(row.secret),"hex")):"";
}

export function setupAuthenticator(user) {
  const db=staffDb();
  db.exec(`CREATE TABLE IF NOT EXISTS workspace_authenticator (
    user_id INTEGER PRIMARY KEY REFERENCES workspace_users(id), secret TEXT NOT NULL, verified INTEGER NOT NULL,
    created_at INTEGER NOT NULL, last_step INTEGER NOT NULL
  )`);
  return Boolean(db.prepare(`
    INSERT INTO workspace_authenticator VALUES (?,?,0,?,-1)
    ON CONFLICT(user_id) DO UPDATE SET secret=excluded.secret,created_at=excluded.created_at,last_step=-1
    WHERE verified=0
  `).run(user,randomBytes(20).toString("hex"),epoch()).changes);
}

function matchingStep(secret,code) {
  if(!/^\d{6}$/.test(code))return undefined;
  const current=Math.floor(epoch()/30);
  for(const step of [current,current-1,current+1]) {
    const counter=Buffer.alloc(8);
    counter.writeBigUInt64BE(BigInt(step));
    const mac=createHmac("sha1",Buffer.from(secret,"hex")).update(counter).digest();
    const offset=mac[mac.length-1]&15;
    const token=String((mac.readUInt32BE(offset)&0x7fffffff)%1000000).padStart(6,"0");
    if(timingSafeEqual(Buffer.from(token),Buffer.from(code)))return step;
  }
  return undefined;
}

export function confirmAuthenticator(user,code) {
  if(!authenticatorStatus(user).pending)return false;
  const db=staffDb();
  const row=db.prepare("SELECT secret FROM workspace_authenticator WHERE user_id=? AND verified=0").get(user);
  const step=row?matchingStep(String(row.secret),code):undefined;
  return step!==undefined&&Boolean(db.prepare("UPDATE workspace_authenticator SET verified=1,last_step=? WHERE user_id=? AND verified=0").run(step,user).changes);
}

export function verifyAuthenticatorCode(user,code) {
  if(!authenticatorStatus(user).enabled)return true;
  const db=staffDb();
  const row=db.prepare("SELECT secret,last_step FROM workspace_authenticator WHERE user_id=? AND verified=1").get(user);
  const step=row?matchingStep(String(row.secret),code):undefined;
  return step!==undefined&&Boolean(db.prepare("UPDATE workspace_authenticator SET last_step=? WHERE user_id=? AND last_step<? AND verified=1").run(step,user,step).changes);
}

export function removeAuthenticator(user,code) {
  if(!authenticatorStatus(user).enabled||!verifyAuthenticatorCode(user,code))return false;
  return Boolean(staffDb().prepare("DELETE FROM workspace_authenticator WHERE user_id=?").run(user).changes);
}
