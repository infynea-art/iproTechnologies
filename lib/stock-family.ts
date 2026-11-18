import type { Product } from "./products";

export function componentType(product: Pick<Product, "category" | "details">) {
  if (product.category !== "accessories") return;
  const type = product.details.find(({ label }) => label === "Category")?.value.trim().toUpperCase();
  if (type === "RAM" || type === "SSD") return type;
}

export function stockFamily(product: Pick<Product, "category" | "details">) {
  if (product.category === "laptops") return "laptops";
  if (product.category === "monitors") return "monitors";
  if (componentType(product)) return "components";
  return "cpu";
}
