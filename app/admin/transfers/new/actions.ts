"use server";

import { readAdminSession } from "@/app/admin/session";
import { employeeSubmenus } from "@/lib/employee-navigation";
import { transferSubmenu } from "../../workspace-menu";

import { capturePriceListChanges } from "@/lib/price-list";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { clearOperationDraft,saveOperationDraft } from "@/lib/operation-drafts";
import { validDraftId } from "@/lib/stock-drafts.mjs";
import type { MoveDraft } from "./transfer-form";
import { dispatchTransfer,transferLocations,transferPurposes } from "@/lib/stock-transfers.mjs";
import { canConfirmWorkspaceOperation,canUseLocation,transactionLocationsFor } from "@/lib/workspace-policy.mjs";
import { serviceMoveIssueSuggestions } from "@/lib/workspace-service";

export async function findMoveIssueSuggestions(tokens:string[],source:string,purpose:string) {
  const actor=await readAdminSession();
  if(!actor||!canConfirmWorkspaceOperation(actor,"Stock Operations")||
    !["Stock Move","Service Move","Service Stock Move"].includes(purpose)||
    !transactionLocationsFor("transfers",transferLocations).includes(source)||!canUseLocation(actor,source)||
    !Array.isArray(tokens)||tokens.length>100||tokens.some(token=>typeof token!=="string"||token.length>100))return [];
  const allowed=employeeSubmenus(actor);
  if(allowed&&!allowed.includes(transferSubmenu(purpose)))return [];
  return serviceMoveIssueSuggestions(tokens,source);
}

export async function saveMoveDraft(scope:string,draft:MoveDraft) {
  const actor=await readAdminSession();
  const allowed=actor&&employeeSubmenus(actor);
  if(!actor||!canConfirmWorkspaceOperation(actor,"Stock Operations")||!draft||typeof draft.request!=="string"||
    !validDraftId(draft.request)||![...transferPurposes,""].includes(scope)||!transferPurposes.includes(draft.purpose)||
    scope&&draft.purpose!==scope||allowed&&!allowed.includes(transferSubmenu(draft.purpose))||
    !Array.isArray(draft.items)||draft.items.length>100||
    [draft.source,draft.destination].some(site=>site&&(!transactionLocationsFor("transfers",transferLocations).includes(site)||!canUseLocation(actor,site)))){
    return {error:"The move draft could not be saved. Check the move type and locations."};
  }
  if(!saveOperationDraft(actor.id,"move:"+scope,draft.request,draft))return {error:"The move draft is too large."};
  revalidatePath("/admin/transfers/new");
  return {saved:true};
}

export async function submitTransfer(_: {error?:string}, form: FormData): Promise<{error?:string}> {
  const payload = form.get("transfer");
  if (typeof payload !== "string" || payload.length > 100_000) return { error: "Invalid move form." };
  let input;
  try { input = JSON.parse(payload); } catch { return { error: "Invalid move form." }; }
  const actor=await readAdminSession();
  const allowed=actor&&employeeSubmenus(actor);
  if(allowed&&!allowed.includes(transferSubmenu(String(input?.purpose??""))))return {error:"This stock move submenu is restricted."};
  const token = (await cookies()).get("ipro_workspace")?.value ?? "";
  const result = dispatchTransfer(token,input);
  if (!("id" in result) || !result.id) return { error: result.error };
  if(actor)clearOperationDraft(actor.id,String(input.request));
  for (const path of ["/admin","/admin/transactions","/admin/reports","/admin/transfers","/admin/inventory","/admin/inventory/quantity","/admin/sales/new","/"]) revalidatePath(path);
  capturePriceListChanges();
  revalidatePath("/admin/price-list");
  revalidatePath("/admin/inventory/toys");
  redirect(`/admin/transfers/${result.id}?result=moved`);
}
