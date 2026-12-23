/** @param {string} variant */
export function processorGeneration(variant) {
  const model=variant.trim().replace(/[‐‑‒–—]/g,"-").replace(/[®™]/g,"").replace(/\s*-\s*/g,"-");

  const core=/\b(i[3579])[\s-]*(\d{4,5})(?:[a-z]+\d*)?\b/i.exec(model);
  if(core){
    const [,tier,sku]=core;
    // Some mobile SKUs use four digits even for two-digit generations.
    const generation=Number(sku.match(/^1[0-4]/)?.[0]??(sku.length===4?sku[0]:""));
    if(generation>=2&&generation<=14){
      const suffix=({2:"nd",3:"rd"})[generation]??"th";
      return `${tier.toLowerCase()} - ${generation}${suffix}`;
    }
  }

  const ryzen=/\b(?:amd(?:\s+ryzen)?|ryzen)\s+(?:pro\s+)?([3579])(?:\s+pro)?[\s-]+([2-9])\d{3,4}(?:[a-z]+)?\b/i.exec(model);
  if(ryzen)return `AMD ${ryzen[1]} ${ryzen[2]}000 series`;

  return "";
}

/** @param {string} processor */
export function processorBrand(processor) {
  if (/\b(?:amd|ryzen)\b/i.test(processor)) return "AMD";
  if (/\b(?:intel|i[3579])\b/i.test(processor)) return "Intel";
  return "";
}
