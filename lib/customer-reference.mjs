/** @param {string} reference */
export function customerReferenceLabel(reference) {
  return reference.trim().toLowerCase()==="existing customer"?"Old Customer":reference;
}
