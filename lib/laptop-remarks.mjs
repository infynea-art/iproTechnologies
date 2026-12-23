export const chennaiOriginNote = /^from\s+chennai(?:\s+store)?[.!]?$/i;
export const qcPendingNote = /^(?:qc\s*(?:[-–—:]\s*)?(?:is\s+)?pending|pending\s+qc)[.!]?$/i;

/** @param {string|null|undefined} value @param {boolean} [clearQC] */
export function cleanLaptopRemarks(value,clearQC=false) {
  const remarks=value ?? "";
  const parts=remarks.split(/\s*(?:\||·|\n|,)\s*/);
  const retained=parts.filter(part=>!chennaiOriginNote.test(part.trim())&&!(clearQC&&qcPendingNote.test(part.trim())));
  return retained.length===parts.length?remarks:retained.filter(part=>part.trim()).join(" · ");
}

/** @param {Record<string,string>} fields @param {boolean} clearQC */
export function cleanLaptopRemarkFields(fields,clearQC) {
  const clean={...fields};
  for(const label of ["Remarks","Service Issues"]){
    if(typeof clean[label]==="string")clean[label]=cleanLaptopRemarks(clean[label],clearQC);
  }
  return clean;
}
