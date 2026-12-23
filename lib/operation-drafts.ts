import "server-only";
import { staffDb } from "./staff-db.mjs";

const table="workspace_operation_drafts";

export function readOperationDraft<T>(actor:number,scope:string):T|undefined {
  const db=staffDb();
  if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table))return;
  const row=db.prepare("SELECT payload FROM workspace_operation_drafts WHERE actor=? AND scope=?").get(actor,scope);
  return row?JSON.parse(String(row.payload)) as T:undefined;
}

export function saveOperationDraft(actor:number,scope:string,request:string,payload:unknown) {
  const db=staffDb();
  const encoded=JSON.stringify(payload);
  if(!encoded||new TextEncoder().encode(encoded).length>120_000)return false;
  db.exec(`CREATE TABLE IF NOT EXISTS workspace_operation_drafts (
    actor INTEGER NOT NULL REFERENCES workspace_users(id), scope TEXT NOT NULL, request TEXT NOT NULL,
    payload TEXT NOT NULL CHECK(json_valid(payload)), PRIMARY KEY(actor,scope)
  )`);
  return Boolean(db.prepare(`INSERT INTO workspace_operation_drafts(actor,scope,request,payload) VALUES(?,?,?,?)
    ON CONFLICT(actor,scope) DO UPDATE SET request=excluded.request,payload=excluded.payload`).run(actor,scope,request,encoded).changes);
}

export function clearOperationDraft(actor:number,request:string) {
  const db=staffDb();
  if(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table)){
    db.prepare("DELETE FROM workspace_operation_drafts WHERE actor=? AND request=?").run(actor,request);
  }
}

export function deleteOperationDraft(actor:number,scope:string,request:string) {
  const db=staffDb();
  if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table))return false;
  return Boolean(db.prepare("DELETE FROM workspace_operation_drafts WHERE actor=? AND scope=? AND request=?")
    .run(actor,scope,request).changes);
}
