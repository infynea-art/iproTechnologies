import { monitorSpecifications } from "./monitor-specifications.mjs";
import { cpuSpecifications } from "./cpu-specifications.mjs";

export type TransferItem = {
  kind:string;
  reference:string;
  name:string;
  category?:string;
  quantity?:number|null;
  faulty?:boolean;
  remarks?:string;
  fields?:Record<string,string>;
};

export function transferItemSpecifications(fields:Record<string,string> = {}) {
  return {
    Processor:fields.Variant || fields.Processor,
    RAM:fields.RAM,
    SSD:fields.SSD,
    Graphics:fields.Graphics,
    Touch:fields["Touch / NOn Touch"] || fields["Touch / Non Touch"] || fields.Touch,
    Backlight:fields["Keyboard Backlight"] || fields["Keyboard BL"],
    Condition:fields.Condition,
  };
}

export function transferCpuDetails(name:string,fields:Record<string,string>={}) {
  const specs=cpuSpecifications(fields);
  const model=specs.Model || name;
  const title=specs.Brand&&!model.toLowerCase().startsWith(specs.Brand.toLowerCase())?`${specs.Brand} ${model}`:model;
  const labels=["Processor","RAM","SSD","Graphics","Wi-Fi","Ports","RAM Upgrade Option"];
  const details=labels.flatMap(label=>{
    const value=specs[label]?.trim();
    return value&&!/^[-—]$/.test(value)?[[label,value] as const]:[];
  });
  return {title,series:specs.Series,details,specs};
}

export function groupTransferItems(items:TransferItem[]) {
  const groups=new Map<string,TransferItem & {references:Set<string>;quantity:number|null}>();
  for(const [index,original] of items.entries()) {
    const monitor=original.category==="Monitor"?monitorSpecifications(original.fields??{},original.name,original.reference):undefined;
    const item=monitor?{...original,fields:monitor,name:[monitor.Brand,monitor.Model].filter(Boolean).join(" ")}:original;
    const fields=item.fields ?? {};
    const specs=transferItemSpecifications(fields);
    const matchingSpecs=[item.name,fields.Brand,fields.Series,fields.Model,fields["Processor Brand"],
      ...Object.values(specs),fields["RAM Upgrade Option"],fields["Screen Size"],fields.Resolution];
    const key=JSON.stringify(item.kind==="laptop"&&item.name&&specs.Processor&&specs.RAM&&specs.SSD
      ? [Boolean(item.faulty),...matchingSpecs.map(value=>value?.trim().toLowerCase().replace(/\s+/g," ") || "")]
      : [index]);
    const group=groups.get(key) ?? {...item,references:new Set<string>(),quantity:0};
    if(item.reference)group.references.add(item.reference);
    group.quantity=group.quantity===null||item.quantity==null?null:group.quantity+item.quantity;
    groups.set(key,group);
  }
  return [...groups.values()];
}
