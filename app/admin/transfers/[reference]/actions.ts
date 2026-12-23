"use server";

import { capturePriceListChanges } from "@/lib/price-list";

import { cookies } from "next/headers";
import { redirect,RedirectType } from "next/navigation";
import { revalidatePath } from "next/cache";
import { deleteStockMove, editStockMove } from "@/lib/stock-transfers.mjs";

type Result = { error?: string };

export async function saveMoveCorrection(_:Result,form:FormData):Promise<Result> {
  const result=editStockMove((await cookies()).get("ipro_workspace")?.value??"",form);
  if(!("id" in result)||!result.id)return {error:result.error};
  for(const path of ["/admin","/admin/transactions","/admin/transfers","/admin/reports","/admin/inventory"])revalidatePath(path);
  capturePriceListChanges();
  revalidatePath("/admin/price-list");
  revalidatePath(`/admin/transfers/${result.id}`);
  redirect(`/admin/transfers/${result.id}?result=edited`,RedirectType.replace);
}

export async function removeMove(_:Result,form:FormData):Promise<Result>{
  if (form.get("confirmPermanentDelete") !== "confirmed") return {error:"Confirm permanent deletion to continue."};
  const result=deleteStockMove((await cookies()).get("ipro_workspace")?.value??"",form);
  if(!("id" in result)||!result.id)return {error:result.error};
  for(const path of ["/admin","/admin/transactions","/admin/transfers","/admin/reports","/admin/inventory","/admin/inventory/quantity","/admin/sales/new","/"])revalidatePath(path);
  capturePriceListChanges();
  revalidatePath("/admin/price-list");
  revalidatePath(`/admin/transfers/${result.id}`);
  redirect("/admin/transfers?result=deleted");
}
