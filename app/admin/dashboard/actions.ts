"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { readAdminSession } from "../session";
import { dashboardAccess,dashboardPeriods,sectionKeys } from "@/lib/dashboard/data";
import { staffDb } from "@/lib/staff-db.mjs";

export async function saveDashboard(form:FormData) {
  const user=await readAdminSession();
  if(!user)redirect("/admin/login");
  const db=staffDb();
  db.exec(`CREATE TABLE IF NOT EXISTS workspace_dashboard_preferences (
    owner INTEGER PRIMARY KEY REFERENCES workspace_users(id), settings TEXT NOT NULL
  )`);
  if(form.get("intent")==="reset")db.prepare("DELETE FROM workspace_dashboard_preferences WHERE owner=?").run(user.id);
  else {
    const location=dashboardAccess(user).locations.find((site)=>site.stockName===form.get("defaultLocation"))?.stockName??"";
    const period=dashboardPeriods.find(([key])=>key===form.get("defaultPeriod"))?.[0]??"month";
    const position=(key:string)=>Number(form.get("position-"+key))||sectionKeys.length;
    const order=[...sectionKeys].sort((a,b)=>position(a)-position(b));
    const hidden=sectionKeys.filter((key)=>!form.getAll("show").includes(key));
    db.prepare(`INSERT INTO workspace_dashboard_preferences(owner,settings) VALUES(?,?)
      ON CONFLICT(owner) DO UPDATE SET settings=excluded.settings`).run(user.id,JSON.stringify({location,period,order,hidden}));
  }
  revalidatePath("/admin");
  revalidatePath("/admin/transactions");
  redirect("/admin");
}
