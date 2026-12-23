import { submenuGroups } from "@/app/admin/workspace-menu";
import { adminSettings,administrativeAudit,initializePolicy } from "./workspace-policy.mjs";
import { transact } from "./staff-db.mjs";

type Actor={id:number;role:string};
const owner="Owner / Super Admin";
const section=(id:number)=>"employee-submenus:"+id;

export function employeeSubmenus(actor:Actor) {
  if(actor.role===owner)return undefined;
  return adminSettings(section(actor.id),{links:undefined as string[]|undefined}).links;
}

export function saveEmployeeSubmenus(actor:Actor,form:FormData) {
  const id=Number(form.get("id"));
  const mode=form.get("submenuMode");
  const links=[...new Set(form.getAll("submenu").map(String))];
  const known=new Set(submenuGroups.flatMap(group=>group.options.map(({key})=>key)));
  if(actor.role!==owner||!Number.isSafeInteger(id)||id<1||!["custom","defaults"].includes(String(mode))||links.some(key=>!known.has(key)))return false;
  return transact(()=>{
    const db=initializePolicy();
    const target=db.prepare("SELECT role_id FROM workspace_users WHERE id=?").get(id);
    if(!target||target.role_id==="owner")return false;
    const before=adminSettings(section(id),{});
    if(mode==="defaults")db.prepare("DELETE FROM workspace_admin_settings WHERE section=?").run(section(id));
    else db.prepare(`INSERT INTO workspace_admin_settings VALUES (?,?) ON CONFLICT(section)
      DO UPDATE SET details=excluded.details`).run(section(id),JSON.stringify({links}));
    administrativeAudit(actor.id,"Permissions","Save employee submenu access",String(id),before,mode==="custom"?{links}:null);
    return true;
  });
}
