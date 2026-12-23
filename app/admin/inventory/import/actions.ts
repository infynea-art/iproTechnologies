"use server";

import { capturePriceListChanges } from "@/lib/price-list";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { approveInventoryImport } from "@/lib/inventory-import.mjs";

export async function approveImport(form: FormData) {
  const batchId = form.get("batch");
  if (typeof batchId !== "string" || !/^[a-f0-9]{64}$/.test(batchId)) redirect("/admin/inventory/import?result=invalid");
  const result = approveInventoryImport((await cookies()).get("ipro_workspace")?.value ?? "", batchId);
  if (result === "denied") redirect("/admin/login");
  if (result === "approved") {
    capturePriceListChanges();
    revalidatePath("/admin/price-list");
    revalidatePath("/admin/inventory");
    revalidatePath("/");
  }
  redirect(`/admin/inventory/import?result=${result}`);
}
