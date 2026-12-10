import { Suspense } from "react";
import { redirect } from "next/navigation";
import { inventoryUrl } from "@/lib/workspace-inventory";

export default function QuantityInventory({searchParams}:PageProps<"/admin/inventory/quantity">) {
  return <Suspense fallback={<p className="admin-inventory" role="status">Loading product inventory…</p>}>
    <QuantityRedirect searchParams={searchParams}/>
  </Suspense>;
}

async function QuantityRedirect({searchParams}:Pick<PageProps<"/admin/inventory/quantity">,"searchParams">):Promise<never> {
  const {category}=await searchParams;
  redirect(inventoryUrl({view:"products",category:typeof category==="string"?category:undefined}));
}
