import Link from "next/link";
import { notFound } from "next/navigation";
import { availableQuantity, getListing } from "@/lib/inventory";
import { storefrontProduct } from "@/lib/storefront-specs";
import { StoreHeader } from "../../store-shell";
import type { Product } from "@/lib/products";

export function publishedLaptop(id: string) {
  const listing = getListing(id);
  if (!listing?.published || listing.product.category !== "laptops") notFound();
  return { ...listing, product: storefrontProduct({ ...listing.product, qty: availableQuantity(listing) }) };
}

export function ModelHeader({ product, page }: { product: Product; page: "photos" | "details" }) {
  const url = `/laptops/${encodeURIComponent(product.id)}`;
  return (
    <StoreHeader>
        <nav aria-label="Model pages">
          <Link href={url} aria-current={page === "photos" ? "page" : undefined}>Photos</Link>
          <Link href={`${url}/details`} aria-current={page === "details" ? "page" : undefined}>Details &amp; pricing</Link>
        </nav>
    </StoreHeader>
  );
}
