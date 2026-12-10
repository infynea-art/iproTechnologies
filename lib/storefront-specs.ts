import type { Product, ProductDetail } from "./products";

const internalFields = /\b(token|serial|s\/n|imei|remarks?|notes?|internal|cost|purchase price|cost price|final price|sale between|circle price|sold amount|customer|phone number|payment)\b/i;

export const isPublicListingField=(label:string)=>!internalFields.test(label.replace(/[_-]/g," "));

export function storefrontProduct(product: Product): Product {
  return { ...product, model: product.options?.website?.title || product.model,
    summary: product.options?.website?.description || product.summary,
    details: product.details.filter(({ label }) => isPublicListingField(label)) };
}

export function storefrontPromotion(product: Product, lowestPrice: number) {
  const label = product.options?.website?.promotion || product.details.find(({ label }) => label.trim().toLowerCase() === "promotion")?.value;
  if (!product.qty || !label) return undefined;
  if (label === "Lowest Price" && Number(product.price.replace(/[^0-9.]/g, "")) !== lowestPrice) return undefined;
  if (label === "Limited Stock" && product.qty > 2) return undefined;
  return label;
}

export const dimensionLabels = ["Length", "Width"] as const;

export function productDimensions(product: Product) {
  return dimensionLabels.map((label) => {
    const detail=product.details.find((row)=>row.label.trim().toLowerCase()===label.toLowerCase());
    return {label,value:detail?.value.trim(),displayLabel:detail?.displayLabel};
  });
}

export function publicSpecifications(product: Product):ProductDetail[] {
  const specs = product.details.filter(({ label, value }) =>
    value && !/^(qty|quantity|stock quantity|listed quantity|offer price|condition|length|width)$/i.test(label.trim()),
  );
  const recordedCondition = product.details.find(({ label }) => label.trim().toLowerCase() === "condition")?.value;
  const condition = product.condition || recordedCondition;

  return [
    ...specs,
    ...productDimensions(product).map(({ label, value, displayLabel }) => ({ label, value: value || "Ask the store", displayLabel })),
    { label: "Condition", value: condition || "Ask the store" },
  ];
}

export function briefSpecification(label: string, value: string) {
  if (label === "Processor") {
    const intel = value.match(/\b(i[3579])\s*-?\s*\d+(?:st|nd|rd|th)[^()]*\(([\w ]+)\)/i);
    if (intel) return `${intel[1]}-${intel[2].replace(/\s+/g, "")}`;
    return value.replace(/\b(?:Intel\s+Core|AMD\s+Ryzen)\s+/i, "").replace(/\s+CPU\b.*$/i, "").trim();
  }

  if (label === "RAM" || label === "SSD") {
    const capacities = Array.from(value.matchAll(/\b(\d+(?:\.\d+)?)\s*(GB|TB)\b/gi));
    if (capacities.length === 1) return `${capacities[0][1]} ${capacities[0][2].toUpperCase()}`;
  }

  return value;
}
