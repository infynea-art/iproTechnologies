import { componentCapacity, ramGeneration } from "./component-capacity.mjs";

export const saleComponentKinds = ["RAM","SSD"];

/**
 * @typedef {{action:"add"|"replace"|"remove";install:string;installQty:number;price:string;
 * removed:string;removeQty:number;destination:""|"customer"|"usable"|"faulty";verified:boolean}} SaleComponentChange
 */

/**
 * @template {{kind:string;id:string;quantity:number;price:string;componentChanges?:Partial<Record<string,SaleComponentChange>>}} T
 * @param {T[]} items
 */
export function saleItemsWithComponentCharges(items) {
  return items.flatMap(item=>[
    item,
    ...(item?.componentChanges?saleComponentKinds.flatMap(category=>{
      const change=item.componentChanges?.[category];
      if(!change||(change.action!=="add"&&change.action!=="replace"))return [];
      return [{kind:"quantity",id:change.install,quantity:change.installQty*item.quantity,price:change.price,
        installedOn:item.id,compatibilityVerified:change.verified,componentChange:category}];
    }):[]),
  ]);
}

/** @param {{name:string;specifications:Record<string,string>}} product @returns {Record<string,string>} */
export function salePartSpecifications({name,specifications}) {
  const namedCapacity = /\b\d+(?:\.\d+)?\s*(?:GB|TB)\b/i.exec(name)?.[0] ?? "";
  return {
    ...specifications,
    Capacity: specifications.Capacity?.trim() || namedCapacity,
    "RAM Type": specifications["RAM Type"]?.trim() || ramGeneration(name),
    "Form Factor": specifications["Form Factor"]?.trim() || (/\bdesktop\b/i.test(name) ? "Desktop" : ""),
  };
}

/** @param {string} part @param {string} installed @param {Record<string,string>} specifications */
export function replacementReturnQuantity(part, installed, specifications) {
  const current = componentCapacity(installed);
  const capacity = componentCapacity(specifications.Capacity ?? "");
  const generation = ramGeneration(installed);
  const partGeneration = ramGeneration(specifications["RAM Type"] ?? "");
  if (!current || !capacity || (part === "RAM" && generation && partGeneration && generation !== partGeneration)) return 0;
  const quantity = current / capacity;
  return Number.isInteger(quantity) && quantity >= 1 && quantity <= 100 ? quantity : 0;
}

/**
 * @template {{id:string;specifications:Record<string,string>}} T
 * @param {string} part @param {string} installed @param {T[]} products @param {string} recordedId
 */
export function replacementReturnStock(part, installed, products, recordedId) {
  const generation = part === "RAM" ? ramGeneration(installed) : "";
  const matches = products.flatMap(product => {
    const quantity = replacementReturnQuantity(part, installed, product.specifications);
    if (!quantity) return [];
    const exactGeneration = Boolean(generation && generation === ramGeneration(product.specifications["RAM Type"] ?? ""));
    return [{product,quantity,exactGeneration}];
  });
  const recorded = matches.find(({product}) => product.id === recordedId);
  if (recorded) return recorded;
  matches.sort((a,b) => Number(b.exactGeneration) - Number(a.exactGeneration) || a.quantity - b.quantity);
  const [best,next] = matches;
  if (!next || best.exactGeneration !== next.exactGeneration || best.quantity !== next.quantity) return best;
}
