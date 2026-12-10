import { cookies } from "next/headers";
import { connection } from "next/server";
import { workspaceSession } from "@/lib/admin-workspace.mjs";

export async function readAdminSession() {
  await connection();
  return workspaceSession((await cookies()).get("ipro_workspace")?.value ?? "");
}
