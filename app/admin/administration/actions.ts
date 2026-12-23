"use server";

import { setupAuthenticator,confirmAuthenticator,removeAuthenticator } from "@/lib/workspace-totp.mjs";
import { confirmAccountOpenings,stageAccountOpenings } from "@/lib/workspace-openings";
import { staffDb,transact,verifyPassword } from "@/lib/staff-db.mjs";
import { cookies } from "next/headers";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdtemp,rm,writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join,resolve } from "node:path";
import { promisify } from "node:util";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { readAdminSession } from "@/app/admin/session";
import { changeEmployeeStatus,createBackup,decideApproval,saveApprovalRule,saveEmployee,saveEmployeeAccess,saveLocation,saveMasterValue,saveQCCheck,saveSettings } from "@/lib/workspace-administration";
import { administrativeAudit,hasWorkspacePermission } from "@/lib/workspace-policy.mjs";

import { saveEmployeeSubmenus } from "@/lib/employee-navigation";
import { saveEmployeeLedgerAccess } from "@/lib/payment-ledger-access";

const run=promisify(execFile);

export async function saveAdministration(form:FormData) {
  const actor=await readAdminSession();
  if(!actor)redirect("/admin/login");
  const section=String(form.get("section")??"");
  const operation=String(form.get("operation")??"");
  if(actor.role!=="Owner / Super Admin"&&(section!=="employees"||!hasWorkspacePermission(actor,"Administration","View")))redirect("/admin");
  let saved=false;
  switch(section) {
    case "employees":
      saved=operation==="submenus"?saveEmployeeSubmenus(actor,form):operation==="ledger-access"?saveEmployeeLedgerAccess(actor,form):operation==="access"?saveEmployeeAccess(actor,form):["activate","deactivate","sessions"].includes(operation)
        ? changeEmployeeStatus(actor,Number(form.get("id")),operation,String(form.get("reason")??"").trim())
        :await saveEmployee(actor,form);
      break;
    case "locations":saved=saveLocation(actor,form);break;
    case "master":saved=saveMasterValue(actor,form);break;
    case "business":case "policies":case "numbering":saved=saveSettings(actor,section,form);break;
    case "qc":saved=saveQCCheck(actor,form);break;
    case "approvals":saved=operation==="decision"?decideApproval(actor,form):saveApprovalRule(actor,form);break;
    case "security":if(operation==="backup")saved=createBackup(actor);break;
    default:redirect("/admin/administration");
  }
  if(saved) {
    revalidatePath("/admin","layout");
    if(section==="master"&&form.get("group")==="Storefront Specification Names") {
      revalidatePath("/");
      revalidatePath("/laptops/[id]","page");
      revalidatePath("/laptops/[id]/details","page");
    }
  }
  const query=new URLSearchParams({section,result:saved?"saved":"invalid"});
  if(section==="master")query.set("group",String(form.get("group")??""));
  redirect("/admin/administration?"+query);
}

export async function stageAdministrationWorkbook(form:FormData) {
  const actor=await readAdminSession();
  if(actor?.role!=="Owner / Super Admin")redirect("/admin/login");
  const file=form.get("workbook");
  if(!(file instanceof File)||file.size<20||file.size>20*1024*1024||!file.name.toLowerCase().endsWith(".xlsx")) {
    redirect("/admin/administration?section=imports&result=invalid");
  }
  const temp=await mkdtemp(join(tmpdir(),"ipro-workbook-"));
  let staged=false;
  try {
    const name=file.name.replace(/[^\w. -]/g,"_").slice(-120);
    const path=join(/* turbopackIgnore: true */ temp,name||"inventory.xlsx");
    await writeFile(path,Buffer.from(await file.arrayBuffer()),{mode:0o600});
    await run("python3",[
      resolve(/* turbopackIgnore: true */ "scripts/stage-stock-workbook.py"),path,"--database",
      resolve(/* turbopackIgnore: true */ process.env.IPRO_INVENTORY_DB||".data/inventory.sqlite"),
    ],{timeout:30000,maxBuffer:1024*1024});
    administrativeAudit(actor.id,"Imports","Stage workbook",name,null,{bytes:file.size});
    staged=true;
  } catch {
    staged=false;
  } finally {
    await rm(temp,{recursive:true,force:true});
  }
  if(!staged)redirect("/admin/administration?section=imports&result=invalid");
  revalidatePath("/admin/inventory/import");
  redirect("/admin/inventory/import");
}


export async function configureAuthenticator(form:FormData) {
  const actor=await readAdminSession();
  if(actor?.role!=="Owner / Super Admin")redirect("/admin/login");
  const action=String(form.get("operation")??"");
  const password=String(form.get("password")??"");
  const code=String(form.get("code")??"").trim();
  const db=staffDb();
  const hash=db.prepare("SELECT password FROM workspace_users WHERE id=? AND enabled=1").get(actor.id)?.password;
  let saved=false;
  if(typeof hash==="string"&&password.length<=128&&await verifyPassword(password,hash)) {
    const token=(await cookies()).get("ipro_workspace")?.value??"";
    const current=createHash("sha256").update(token).digest("hex");
    const valid=["setup","confirm","disable"].includes(action);
    if(valid)saved=transact(()=>{
      const verified=db.prepare("SELECT 1 FROM workspace_users WHERE id=? AND enabled=1 AND password=?").get(actor.id,hash);
      if(!verified)return false;
      const changed=action==="setup"?setupAuthenticator(actor.id):action==="confirm"?confirmAuthenticator(actor.id,code):removeAuthenticator(actor.id,code);
      if(changed) {
        if(action!=="setup")db.prepare("DELETE FROM workspace_sessions WHERE user_id=? AND digest<>?").run(actor.id,current);
        administrativeAudit(actor.id,"Security",action==="confirm"?"Enable authenticator":action==="disable"?"Disable authenticator":"Start authenticator setup",String(actor.id),null,null);
      }
      return changed;
    });
  }
  revalidatePath("/admin/administration");
  redirect("/admin/administration?section=security&result="+(saved?"saved":"invalid"));
}


export async function importAccountOpenings(form:FormData) {
  const actor=await readAdminSession();
  if(actor?.role!=="Owner / Super Admin")redirect("/admin/login");
  const batch=String(form.get("batch")??"");
  if(batch) {
    const saved=confirmAccountOpenings(actor.id,batch);
    if(saved)revalidatePath("/admin","layout");
    redirect("/admin/administration?"+new URLSearchParams({section:"imports",batch,result:saved?"saved":"invalid"}));
  }
  const file=form.get("openingCSV");
  if(!(file instanceof File)||file.size===0||file.size>2*1024*1024||!file.name.toLowerCase().endsWith(".csv"))redirect("/admin/administration?section=imports&result=invalid");
  const id=stageAccountOpenings(actor.id,await file.text());
  revalidatePath("/admin/administration");
  redirect("/admin/administration?section=imports&batch="+id);
}
