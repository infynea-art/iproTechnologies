const embeddedColumns = new Map([
  ["series","Series"],["processor brand","Processor Brand"],["processor","Processor"],
  ["ram","RAM"],["ram upgrade","RAM Upgrade Option"],["ram upgrade option","RAM Upgrade Option"],
  ["ssd","SSD"],["graphics","Graphics"],["wi-fi","Wi-Fi"],["ports","Ports"],
]);

/** @param {Record<string,string>} fields @returns {Record<string,string>} */
export function cpuSpecifications(fields) {
  const [brand,...embedded]=(fields.Brand ?? "").split(/\s*\|\s*/);
  const packed=embedded.flatMap(segment=>{
    const match=/^([^:]+):\s*(.+)$/.exec(segment);
    const label=match&&embeddedColumns.get(match[1].trim().toLowerCase());
    return label&&match?[[label,match[2].trim()]]:[];
  });
  if(!packed.length)return fields;
  /** @type {Record<string,string>} */
  const specs={...fields,Brand:brand.trim()};
  for(const [label,value] of packed)if(!specs[label]?.trim())specs[label]=value;
  return specs;
}
