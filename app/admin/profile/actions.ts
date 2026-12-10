"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { updateWorkspaceProfile } from "@/lib/admin-workspace.mjs";

export async function saveProfile(_: {error?:string},form:FormData):Promise<{error?:string}> {
  const token=(await cookies()).get("ipro_workspace")?.value??"";
  const error=await updateWorkspaceProfile(token,form);
  if(error)return {error};
  revalidatePath("/admin","layout");
  redirect("/admin/profile?saved=1");
}
