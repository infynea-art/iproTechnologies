"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { currentStaff, hasPermission } from "@/lib/staff-access";
import { confirmImport, MasterImportError, previewImport } from "@/lib/master-inventory";
import type { ActionState } from "./actions";

const masterPath = "/admin?view=stock&section=all-details";

export async function uploadMasterInventory(_state: ActionState, data: FormData): Promise<ActionState> {
  const staff = await currentStaff();
  if (!staff || !hasPermission(staff, "stock")) return { message: "Stock access is required." };
  const file = data.get("spreadsheet");
  if (!(file instanceof File) || !file.size) return { message: "Choose the All Details spreadsheet." };
  let id: string;
  try {
    id = await previewImport(file, staff.id);
  } catch (error) {
    if (error instanceof MasterImportError) return { message: error.message };
    throw error;
  }
  redirect(`${masterPath}&import=${id}#import-review`);
}

export async function confirmMasterInventory(id: string, _state: ActionState): Promise<ActionState> {
  const staff = await currentStaff();
  if (!staff || !hasPermission(staff, "stock")) return { message: "Stock access is required." };
  try {
    confirmImport(id, staff.id);
  } catch (error) {
    if (error instanceof MasterImportError) return { message: error.message };
    throw error;
  }
  revalidatePath("/admin");
  redirect(`${masterPath}&import=${id}#import-review`);
}
