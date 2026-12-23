"use server";

import { capturePriceListChanges,ensurePriceListBaseline } from "@/lib/price-list";

import { requireWorkspaceApproval } from "@/lib/administration-approval";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { postInventoryReturn } from "@/lib/workspace-inventory";
import { importedReplacementSources } from "@/lib/customer-details";
import { workspaceSession } from "@/lib/admin-workspace.mjs";
import { postWorkspaceReplacement } from "@/lib/workspace-sales.mjs";

export async function settleReplacement(_: {error?:string}, form: FormData): Promise<{error?:string}> {
  const session = (await cookies()).get("ipro_workspace")?.value ?? "";
  const importedKey = form.get("imported");
  if (importedKey && workspaceSession(session)?.role !== "Owner / Super Admin") return {error:"Owner access is required."};
  const imported = typeof importedKey === "string" && importedKey ? importedReplacementSources().get(importedKey) : undefined;
  if (importedKey && !imported) return {error:"The imported sale is unavailable."};
  const actor=workspaceSession(session);
  if(actor?.role!=="Owner / Super Admin")return {error:"Owner access is required."};
  const approval=requireWorkspaceApproval(actor,form.get("mode")==="refund"?"Refunds":"Warranty Replacements",
    Number(form.get("credit")),form,`SALE-${form.get("sale")??"Imported"}`);
  if(approval)return {error:approval};
  ensurePriceListBaseline();
  const result = postWorkspaceReplacement(session, form, postInventoryReturn, imported);
  if (!("id" in result) || !result.id) return {error:result.error};
  for (const path of ["/", "/admin", "/admin/finance", "/admin/administration/payments", "/admin/replacements", "/admin/reports", "/admin/sales", "/admin/inventory", "/admin/inventory/quantity", "/admin/customers"]) {
    revalidatePath(path);
  }
  revalidatePath("/admin/sales/[reference]", "page");
  revalidatePath("/admin/administration/payments/[account]","page");
  capturePriceListChanges();
  revalidatePath("/admin/price-list");
  redirect(`/admin/sales/${result.id}?settled=${result.exchange ? "1" : "return&tab=payments#sale-payments"}`);
}
