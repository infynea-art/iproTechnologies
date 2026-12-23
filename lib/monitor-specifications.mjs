export const monitorColumns=["Screen Size","Resolution","Panel Type","Refresh Rate","Type-C","Power Delivery","Colour","Brightness","Ports","Stand Type"];

/** @param {Record<string,string>} fields @param {string} name @param {string} id @returns {Record<string,string>} */
export function monitorSpecifications(fields,name,id) {
  const [brand,...details]=(fields.Brand||"").split(/\s*\|\s*/);
  const [model,...modelDetails]=(fields.Model||name).split(/\s*\|\s*/);
  const specs={...fields,Brand:brand.trim(),Model:model.trim()};
  for(const detail of [...details,...modelDetails]){
    const match=/^([^:]+):\s*(.+)$/.exec(detail);
    const label=match&&monitorColumns.find(column=>column.toLowerCase()===match[1].trim().toLowerCase());
    if(label&&match&&!specs[label]?.trim())specs[label]=match[2].trim();
  }
  if(brand&&specs.Model.toLowerCase().startsWith(brand.toLowerCase()+" "))specs.Model=specs.Model.slice(brand.length).trim();
  if(specs["Screen Size"])specs.Model=specs.Model.replace(/\b\d+(?:\.\d+)?\s*(?:["″]|inches?\b|inch\b|in\b)/gi,"");
  if(specs.Resolution)specs.Model=specs.Model.replace(/\b(?:full hd|fhd|qhd|uhd|4k|1080p|1440p|2160p)\b/gi,"");
  specs.Model=specs.Model.replace(/\bmonitor\s*$/i,"").replace(/\s+/g," ").trim()||id;
  return specs;
}
