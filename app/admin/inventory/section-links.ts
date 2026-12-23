export const primaryInventoryBrands = ["Lenovo", "Dell", "HP", "Apple"] as const;

const inventory = "/admin/inventory";
export const tokenWiseInventoryHref=inventory+"?view=token-wise";

export const otherInventoryCategories = [
  ["Monitor", "Monitors"],
  ["CPU", "CPU"],
  ["Accessories", "Other Accessories"],
] as const;

export const inventorySectionLinks = [
  ["Available for Sale", inventory + "?status=on-hand"],
  ["Service Stock", inventory + "?status=service"],
  ["Sold Stock", inventory + "?status=sold"],
  ["Faulty Stock", inventory + "?status=faulty"],
  ...primaryInventoryBrands.map((brand) => [brand, inventory + "?brand=" + brand] as const),
  ...otherInventoryCategories.map(([category, label]) =>
    [label, inventory + "?" + new URLSearchParams({ category, module: "inventory" })] as const),
] as const;
