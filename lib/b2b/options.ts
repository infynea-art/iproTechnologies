export const categories = ["B2B Dealer","B2B Company"] as const;
export type Territory = {id:string;parent:string|null;level:number;name:string;aliases:string;active:number};

export const b2bStates = [
  ["karnataka","Karnataka"],
  ["tamil-nadu","Tamil Nadu"],
  ["kerala","Kerala"],
] as const;
export const gridStatuses = ["Not Contacted","No Response","Interested","Not Interested","Ready to Purchase","Existing Buyer","Do Not Contact"] as const;
export const gridHeadings = ["Date","Customer Category","Name","Contact Number","Shop / Company / Group Name","Interested or Not","Follow-up Date"];
export type GridInput = {date:string;category:string;person:string;number:string;business:string;status:string;due:string;consent:boolean};
export type GridRow = GridInput & {id:number;linkedSale:boolean;invalidNumber:boolean};
export type GridArea = {id:string;name:string;covered:boolean;rows:GridRow[];plan?:{position:number;neighbours:string}};
export type Audience = "dealers"|"companies"|"ready";
export function audienceNumber(row:GridRow,audience:Audience) {
  if(!row.consent||row.invalidNumber||row.status==="Do Not Contact")return "";
  if(audience==="ready"?row.status!=="Ready to Purchase":row.status!=="Interested"||row.category!==categories[audience==="dealers"?0:1])return "";
  const number=row.number.replace(/[\s()+-]/g,"").replace(/^(?:91|0)(?=[6-9]\d{9}$)/,"");
  return /^[6-9]\d{9}$/.test(number)?"+91"+number:"";
}
