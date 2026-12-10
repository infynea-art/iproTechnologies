"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { saveBillSettings } from "@/lib/bill-settings.mjs";

export async function updateBillSettings(form: FormData) {
  const session = (await cookies()).get("ipro_workspace")?.value ?? "";
  const saved = saveBillSettings(session,form);
  if (saved) revalidatePath("/admin/sales/[reference]", "page");
  redirect(`/admin/administration/bill?result=${saved ? "saved" : "invalid"}`);
}
