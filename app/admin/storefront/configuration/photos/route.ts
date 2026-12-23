import { readAdminSession } from "@/app/admin/session";
import { getListing,inventoryDb } from "@/lib/inventory";
import { zip } from "@/lib/inventory-spreadsheet";
import { hasWorkspacePermission } from "@/lib/workspace-policy.mjs";

export async function GET(request:Request) {
  if(!hasWorkspacePermission(await readAdminSession(),"Storefront","View"))return new Response(null,{status:404});
  const params=new URL(request.url).searchParams;
  const listing=getListing(params.get("listing")??"");
  if(!listing)return new Response(null,{status:404});
  const selected=new Set(params.getAll("photo"));
  const files:Record<string,Uint8Array>={};
  const read=inventoryDb().prepare("SELECT data FROM media WHERE id=? AND product_id=? AND content_type='image/webp'");
  for(const [index,photo] of (listing.product.options?.photos??[]).entries()){
    if(params.get("scope")!=="all"&&!selected.has(String(index)))continue;
    const id=photo.src.match(/^\/product-media\/([a-f0-9-]{36})$/)?.[1];
    if(!id)continue;
    const data=read.get(id,listing.product.id)?.data;
    if(data instanceof Uint8Array)files[`Photo-${index+1}.webp`]=data;
  }
  if(!Object.keys(files).length)return new Response("Select uploaded photos to download.",{status:400});
  return new Response(new Uint8Array(zip(files)),{headers:{
    "Content-Type":"application/zip","Content-Disposition":'attachment; filename="product-photos.zip"',"Cache-Control":"private, no-store",
  }});
}
