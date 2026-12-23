/** @param {string|null|undefined} status @param {string|undefined} condition */
export function isServiceMoveLaptop(status,condition) {
  return ["Service","Inspection Pending","Pending QC","Outside Service"].includes(status ?? "") ||
    (["On hand","Unverified"].includes(status ?? "") && condition === "Service");
}

export const editableQuantityCategories = ["CPU","Monitor","RAM","SSD"];

/** @param {string} category */
export function canMoveFaultyQuantity(category) {
  return editableQuantityCategories.includes(category)||category==="Spare Parts";
}
