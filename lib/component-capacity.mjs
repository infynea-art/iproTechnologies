/** @param {string} value */
export function componentCapacity(value) {
  const match = /^\s*(\d+(?:\.\d+)?)\s*(GB|TB)\b/i.exec(value);
  return match ? Number(match[1]) * (match[2].toUpperCase() === "TB" ? 1024 : 1) : 0;
}

/** @param {string} value */
export function knownComponentCapacity(value) {
  return !value || Boolean(componentCapacity(value)) || /^(?:none|missing|without \w+|0\s*GB|-|n\/a)$/i.test(value.trim());
}

/** @param {string} value */
export const ramGeneration = (value) => /\bDDR[2345]\b/i.exec(value)?.[0].toUpperCase() ?? "";

/** @param {number} capacity @param {string} [generation] */
export function installedCapacity(capacity,generation) {
  return capacity ? [`${capacity} GB`,generation].filter(Boolean).join(" ") : "";
}

/** @param {string} category @param {Record<string,string>} specs */
export function laptopPartCompatible(category,specs) {
  const form = (specs["Form Factor"] ?? "").trim();
  return category !== "RAM" || !(/\bdesktop\b/i.test(form) || /^DIMM$/i.test(form));
}
