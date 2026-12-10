import { readAdminSession } from "@/app/admin/session";
import { hasWorkspacePermission } from "@/lib/workspace-policy.mjs";
import { staffDb } from "@/lib/staff-db.mjs";

export async function GET(request: Request, { params }: RouteContext<"/product-media/[id]">) {
  const { id } = await params;
  if (!/^[a-f0-9-]{36}$/.test(id)) return new Response(null, { status: 404 });
  const db = staffDb();
  const asset = db.prepare(`
    SELECT content_type, length(data) AS size, published
    FROM media JOIN inventory ON inventory.id = product_id WHERE media.id = ?
  `).get(id) as { content_type: string; size: number; published: number } | undefined;
  if (!asset) return new Response(null, { status: 404 });
  if (!asset.published&&!hasWorkspacePermission(await readAdminSession(),"Storefront","View"))return new Response(null,{status:404});

  const headers = new Headers({
    "Content-Type": asset.content_type,
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  });
  const range = request.headers.get("range");
  let start = 0;
  let end = asset.size - 1;
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!match || (!match[1] && !match[2])) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${asset.size}` } });
    if (match[1]) {
      start = Number(match[1]);
      if (match[2]) end = Math.min(end, Number(match[2]));
    } else start = Math.max(0, asset.size - Number(match[2]));
    if (start > end) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${asset.size}` } });
    headers.set("Content-Range", `bytes ${start}-${end}/${asset.size}`);
  }

  const size = end - start + 1;
  const content = db.prepare("SELECT substr(data, ?, ?) AS data FROM media WHERE id = ?").get(start + 1, size, id)?.data;
  if (!(content instanceof Uint8Array)) return new Response(null, { status: 404 });
  headers.set("Content-Length", String(size));
  return new Response(Buffer.from(content), { status: range ? 206 : 200, headers });
}
