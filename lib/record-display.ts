type Values=Record<string,unknown>;
type Pair=[string,string];
export type DisplayPayment={account:string;amount:string};
const text=(value:unknown)=>typeof value==="string"||typeof value==="number"?String(value).trim():"";
export function transportMethodLabel(method:string|null|undefined) {
  const label=method?.trim() ?? "";
  return /^employee$/i.test(label)?"Staff":label;
}
export const amountLabel=(value:unknown)=>{
  const number=text(value).replace(/[₹,\s]/g,"");
  return /^\d+(\.\d{1,2})?$/.test(number)?new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR",minimumFractionDigits:0,maximumFractionDigits:2}).format(Number(number)):"";
};

const sections:Record<string,[string,string]>={
  "INOUT":["laptops","Laptop Transactions"],"INOUT - Other":["products","Product Transactions"],
  "Other PC All":["stock","Product Stock"],"RAM & SSD INOUT":["component-movements","Component Movements"],
  "RAM & SSD History":["component-activity","Component Activity"],"Price Ref":["prices","Product Prices"],
  "Sale Payments":["payments","Payments"],"New Sale":["sales","Sales"],"Sale Items":["sale-items","Sale Items"],
  "Stock IN":["receipts","Stock Receipts"],"Move":["moves","Stock Moves"],"Service Move":["service","Service Moves"],
  "Laptop Balance":["laptop-stock","Laptop Stock"],"Product Balance":["product-stock","Product Balances"],
  "All Token Records":["tokens","Laptop Records"],"Returns & Links":["returns","Returns and Replacements"],
  "Dispositions":["disposals","Stock Disposals"],"Component History":["component-work","Component Work"],
};
export const recordSection=(sheet:string)=>sections[sheet]?.[0]??sheet;
export const recordSectionLabel=(sheet:string)=>sections[sheet]?.[1]??"Records";
export const recordSheet=(section:string)=>Object.keys(sections).find((sheet)=>sections[sheet][0]===section)??section;
export function recordHref(batch:string,sheet:string,row?:number) {
  return "/admin/inventory/import/records?"+new URLSearchParams({batch,kind:recordSection(sheet),...(row?{row:String(row)}:{})});
}

const site=(value:unknown)=>{const label=text(value);return /^sold$/i.test(label)?"":/^blr store$/i.test(label)?"Bangalore store":label;};
export function activityTitle(type:string) {
  if(/^(stock out\s*\/\s*sale|stock out|out|sale)$/i.test(type))return "Sale";
  if(/^(in|stock in)$/i.test(type))return "Stock IN";
  if(/^stock transfer$/i.test(type))return "Stock Move";
  if(/^qc completion$/i.test(type))return "QC Completed";
  if(/^historical (stock activity|sale)$/i.test(type))return type.toLowerCase().endsWith("sale")?"Sale":"Stock Activity";
  return type;
}
export function transactionTone(type:string) {
  const title = activityTitle(type);
  if (/service|inspection|\bqc\b|work and parts/i.test(title)) return "service";
  if (/\bsale\b|replacement issued/i.test(title)) return "sale";
  if (/stock in|receipt/i.test(title)) return "receipt";
  if (/move|transfer|dispatch/i.test(title)) return "move";
  return undefined;
}

export function activityLocation(type:string,from:unknown,to:unknown) {
  const a=site(from),b=site(to);
  if(activityTitle(type)==="Sale")return a||b;
  return [...new Set([a,b].filter(Boolean))].join(" → ");
}

export function recordRemarks(value:unknown) {
  return text(value).split(/\s*\|\s*|\r?\n/).map((part)=>part.trim()).filter((part)=>part&&
    !/^(?:historical source|source|original payment|workbook source|import source)\s*:/i.test(part)&&
    !/^(?:historical|imported|history only|historical only)$/i.test(part)&&
    !/^historical (?:opening|stock|service|payment|sale|move)\b/i.test(part)&&
    !/^(?:synced historical movement|historical\s*[—–-])/i.test(part)).join(" | ");
}

export const hideRecordField=/^(reference|transaction reference|sale ref|move ref|service move ref|receipt ref|source reference|s\.?no\.?|row|in\s*\/\s*out|action|type|source status|import status|status|payment details|recorded received|amount received \(inr\)|selling location|from(?: location| \/ current location)?|to(?: location| \(cross-location only\))?|location)$/i;
const labels:Record<string,string>={
  "Token NO.":"Token","Token No.":"Token","Token(s)":"Token","Customer Name":"Customer",
  "Sold Amount":"Sale Amount","Outstanding Reference":"Outstanding","Actual Amount (INR)":"Amount",
  "Receiving Account":"Payment Account","Phone Number":"Phone","System Location":"Location",
};
export function recordDetails(fields:Values,section=""):Pair[] {
  const rawType=text(fields["IN / OUT"]||fields.Action||fields["Move Type"]||fields.Type);
  const type=activityTitle(rawType||(["INOUT","New Sale","Sale Items"].includes(section)&&
    (fields["Sold Amount"]!==undefined||fields["Confirmed Total (INR)"]!==undefined||section!=="INOUT")?"Sale":""));
  const location=activityLocation(type,fields["Selling Location"]||fields["From Location"]||fields["From / Current Location"]||fields.From,
    fields["To Location"]||fields["To (cross-location only)"]||fields.To)||site(fields.Location||fields["Receiving Location"]||fields["System Location"]);
  const result:Pair[]=location?[["Location",location]]:[];
  for(const [key,value] of Object.entries(fields)) {
    const item=/^(remarks|notes|overall remarks|remarks \/ discrepancy)$/i.test(key)?recordRemarks(value):text(value);
    if(!item||key==="Outstanding Reference"&&Number(item)===0||
      key!=="Outstanding Reference"&&/\b(?:ref|references?)\b/i.test(key)||hideRecordField.test(key)||key==="Receiving Location"||key==="System Location"||/^reference data|^workbook|^source\b/i.test(key))continue;
    const label=labels[key]??key;
    if(result.some(([existing])=>existing===label))continue;
    result.push([label,/^(Sold Amount|Actual Amount \(INR\)|Confirmed Total \(INR\)|Outstanding Reference)$/.test(key)?amountLabel(item)||item:item]);
  }
  return result;
}
export function simplePayment(value:unknown):DisplayPayment[] {
  const parts=text(value).split("·").map((part)=>part.trim()).filter(Boolean);
  if(parts.length!==2||!parts[0]||/unknown|unavailable|not recorded/i.test(parts[0]))return [];
  const amount=amountLabel(parts[1]);
  return amount?[{account:parts[0],amount}]:[];
}
