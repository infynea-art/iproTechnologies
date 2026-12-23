import { groupRupees } from "./amount-format";
import { displayDate,operationDate } from "./date-format";
import type { Device } from "./service-workflow";
import { processorGeneration } from "./processor-generation.mjs";
import { groupTransferItems, transferCpuDetails, transferItemSpecifications, type TransferItem } from "./transfer-items";

type ShareField = readonly [label:string,value:string|number|null|undefined];

function operationMessage(title:string,date:string|undefined,fields:ShareField[]) {
  const lines = fields.flatMap(([label,value]) => {
    const raw = String(value ?? "").trim();
    const numeric=raw.replaceAll(",","");
    const text=/\b(?:amount|price|charges?|cost|balance|subtotal|total|credit|discount|refund)\b/i.test(label)&&/^-?\d+(?:\.\d+)?$/.test(numeric)
      ? groupRupees(numeric):raw;
    return text ? [`${label}: ${text}`] : [];
  });
  return [title,`Date: ${displayDate(operationDate(date))}`,...lines].filter(Boolean).join("\n");
}

export function stockItemsWhatsAppMessage(
  title:string,
  date:string,
  details:Parameters<typeof operationMessage>[2],
  items:TransferItem[],
  itemHeading:string,
) {
  const header=operationMessage(`*${title}*`,date,details);
  const lines=groupTransferItems(items).map(({name,fields,faulty,references,quantity,kind,category,remarks},index)=>{
    const laptop=kind==="laptop";
    const {Processor,RAM,SSD,Touch}=transferItemSpecifications(fields);
    const generation=(processorGeneration(Processor || "") || fields?.Processor || Processor)?.replace(/\s*-\s*/g,"-");
    const ram=RAM?.replace(/^(\d+)\s*GB(?:\s*DDR.*)?$/i,"$1");
    const ssd=SSD?.replace(/^(\d+)\s*GB(?:\s*SSD)?$/i,"$1");
    const capacity=ram&&ssd?`${ram}/${ssd}`:[RAM,SSD].filter(Boolean).join(" ");
    const touch=/^yes$/i.test(Touch || "")?"touch":/^no$/i.test(Touch || "")?"non-touch":Touch;
    const cpu=category==="CPU"?transferCpuDetails(name,fields):undefined;
    const description=[cpu?.title || name || (laptop?"Laptop":"Product"),
      ...(laptop?[generation,capacity,touch]:cpu?[cpu.specs.Processor,cpu.specs.RAM,cpu.specs.SSD]:[]),faulty?"faulty":""].filter(Boolean).join(" ");
    const tail=[quantity===null?"":`${quantity} qty`,references.size?`(${[...references].join(", ")})`:""].filter(Boolean).join(" ");
    return `${index+1}) ${description}${tail?` - ${tail}`:""}${remarks?`\n   Remarks: ${remarks}`:""}`;
  });
  return lines.length?`${header}\n\n*${itemHeading}*\n${lines.join("\n")}`:header;
}

export function transferWhatsAppMessage(
  title:string,
  date:string,
  details:Parameters<typeof operationMessage>[2],
  items:TransferItem[],
) {
  return stockItemsWhatsAppMessage(title,date,details,items,"Items moved");
}

export function serviceShareItem(device:Device,fields:Record<string,string>={}):TransferItem {
  const specification=device.specifications.split(/\s*\/\s*/);
  const capacities=specification.filter(value=>/^\d+\s*(?:GB|TB)\b/i.test(value));
  const brand=device.brand || fields.Brand;
  const model=device.model || fields.Model;
  const name=brand&&model&&!model.toLowerCase().startsWith(brand.toLowerCase()+" ")?`${brand} ${model}`:model;
  return {kind:"laptop",name,reference:device.token??"",quantity:1,fields:{
    ...fields,Processor:fields.Processor||specification.find(value=>processorGeneration(value))||"",
    RAM:fields.RAM||device.currentRAM||capacities[0]||"",
    SSD:fields.SSD||device.currentSSD||capacities[1]||"",
  }};
}
