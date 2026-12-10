"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { receiptSpecificationFields } from "@/lib/laptop-receipts.mjs";
import { createStockCategory } from "@/lib/stock-categories.mjs";
import { quantityFields } from "@/lib/quantity-receipts.mjs";

type CategoryResult = { error?: string; created?: string; updated?: string };

export async function saveCategory(_: CategoryResult, form: FormData): Promise<CategoryResult> {
  const token = (await cookies()).get("ipro_workspace")?.value ?? "";
  const name = String(form.get("editCategory") ?? "");
  const standard = name === "Laptop" ? Object.entries(receiptSpecificationFields).map(([key, label]) => ({ label, required: ["brand", "model", "variant"].includes(key) }))
    : (Object.hasOwn(quantityFields, name) ? quantityFields[name as keyof typeof quantityFields] : []).map((label) => ({
      label, required: (name === "RAM" ? ["Capacity", "RAM Type", "Form Factor"]
        : name === "SSD" ? ["Capacity", "SSD Type", "Form Factor"] : ["Brand", "Model"]).includes(label),
    }));
  const result: CategoryResult = createStockCategory(token, form, ["Laptop", ...Object.keys(quantityFields)], standard);
  if (result.created || result.updated) {
    revalidatePath("/admin/administration/general");
    revalidatePath("/admin/stock/in");
  }
  return result;
}
