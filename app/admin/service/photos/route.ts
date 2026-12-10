import { readAdminSession } from "../../session";
import { canUseLocation,canViewWorkspaceService } from "@/lib/workspace-policy.mjs";
import { servicePhoto } from "@/lib/workspace-service";

export async function GET(request: Request) {
  const actor = await readAdminSession();
  const id = new URL(request.url).searchParams.get("id");
  if (!id || !actor || !canViewWorkspaceService(actor)) return new Response(null,{ status:404 });
  const photo = servicePhoto(id);
  if (!photo||!canUseLocation(actor,photo.location)) return new Response(null,{ status:404 });
  return new Response(Buffer.from(photo.bytes),{
    headers:{ "Content-Type":photo.mime,"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff" },
  });
}
