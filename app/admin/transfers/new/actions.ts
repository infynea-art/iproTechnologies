"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { dispatchTransfer } from "@/lib/stock-transfers.mjs";

export async function submitTransfer(_: {error?:string}, form: FormData): Promise<{error?:string}> {
  const payload = form.get("transfer");
  if (typeof payload !== "string" || payload.length > 100_000) return { error: "Invalid move form." };
  let input;
  try { input = JSON.parse(payload); } catch { return { error: "Invalid move form." }; }
  const token = (await cookies()).get("ipro_workspace")?.value ?? "";
  const result = dispatchTransfer(token,input);
  if (!("id" in result) || !result.id) return { error: result.error };
  for (const path of ["/admin","/admin/reports","/admin/transfers","/admin/inventory","/admin/inventory/quantity","/admin/sales/new","/"]) revalidatePath(path);
  redirect(`/admin/transfers/${result.id}?result=moved`);
}
