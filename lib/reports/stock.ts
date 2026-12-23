import { inventoryEvents, inventoryUnits, inventoryUrl, isAvailable, isPhysical, isService, type InventoryEvent, type Unit } from "../workspace-inventory";
import { staffDb } from "../staff-db.mjs";
import { saleTableExists } from "../workspace-sales.mjs";
import { quantityProducts } from "../quantity-receipts.mjs";
import { componentMovements,componentLocations,componentProducts,componentActions } from "../workspace-components";
import { dateToday } from "../service-workflow";
import type { ReportRow, ReportQuery } from "./types";

const canonical=(value:string)=>({"BLR Store":"Bangalore store","Chennai Store":"Chennai store"}[value]??value);
const tokenKey=(value:string)=>value.trim().toLowerCase();
export const dayShift=(day:string,days:number)=>{
  const date=new Date(day+"T00:00:00Z");date.setUTCDate(date.getUTCDate()+days);return date.toISOString().slice(0,10);
};

export function stockData() {
  const units=inventoryUnits();
  const products=quantityProducts();
  return {units,products,events:()=>laptopEvents(inventoryEvents(units,products))};
}

function laptopEvents(events:InventoryEvent[]) {
  const recorded=new Set(events.filter((event)=>!event.historical&&event.countsForAnalysis!==false)
    .map((event)=>[event.type,tokenKey(event.item),event.date].join("|")));
  const older=new Set<string>();
  return events.filter((event)=>{
    if(event.kind!=="laptop"||!event.date||event.countsForAnalysis===false||/revers|void|cancel/i.test(event.type))return false;
    if(!event.historical)return true;
    const key=[event.type,tokenKey(event.item),event.date].join("|");
    if(recorded.has(key)||older.has(key))return false;
    older.add(key);return true;
  });
}

function configuration(unit:Unit) {
  return [unit.processor,unit.fields.RAM,unit.fields.SSD,unit.fields.Graphics].filter(Boolean).join(" / ");
}

export function stockRows(filter:string):ReportRow[] {
  const laptops:ReportRow[]=inventoryUnits().filter((unit)=>{
    if(filter==="physical")return isPhysical(unit);
    if(filter==="available")return isAvailable(unit);
    if(filter==="service")return isService(unit);
    return !filter||unit.status===filter;
  }).map((unit)=>({
    key:unit.token, href:inventoryUrl({token:unit.token}), token:unit.token, brand:unit.brand,series:unit.series,model:unit.model,
    category:"Laptop",processor:unit.processor,configuration:configuration(unit),condition:unit.condition,location:unit.site,status:unit.status,quantity:1,
  }));
  if(filter!=="physical")return laptops;
  const items=quantityProducts().filter((product)=>!["RAM","SSD","Spare Parts"].includes(product.category)).flatMap((product)=>{
    const locations=new Set([...Object.keys(product.balances),...Object.keys(product.faulty),...Object.keys(product.reserved)]);
    return [...locations].filter((location)=>location!=="Reserved").flatMap((location)=>{
      const fields=product.specifications;
      const quantities=[
        [product.serviceHold?"Service":"On hand",product.balances[location]??0],
        ["Faulty",product.faulty[location]??0],
        ["Reserved",product.reserved[location]??0],
      ] as const;
      return quantities.filter(([,amount])=>amount>0).map(([status,quantity]):ReportRow=>({
        key:[product.id,location,status].join("|"),href:inventoryUrl({product:product.id}),token:product.id,
        brand:fields.Brand,model:fields.Model||product.name,configuration:Object.values(fields).filter(Boolean).join(" / "),
        category:product.category,location,status:location==="In Transit"?"In Transit":status,quantity,
      }));
    });
  });
  return [...laptops,...items];
}

type Flow={incoming:number;sold:number;returned:number;adjustments:number;transferIn:number;transferOut:number;net:number};
const initialFlow=():Flow=>({incoming:0,sold:0,returned:0,adjustments:0,transferIn:0,transferOut:0,net:0});

function flow(events:InventoryEvent[],location:string):Flow {
  const result=initialFlow();
  for(const event of events) {
    const quantity=event.qty??0;
    const from=canonical(event.from),to=canonical(event.to);
    const matchesIn=!location||to===location;
    const matchesOut=!location||from===location;
    if(event.type==="Stock IN"&&matchesIn)result.incoming+=quantity;
    if(event.type==="Stock OUT / Sale"&&matchesOut)result.sold+=quantity;
    if(event.type==="Customer Return"&&matchesIn)result.returned+=quantity;
    if(event.type==="Replacement Issued"&&matchesOut)result.adjustments-=quantity;
    if(location&&from!==to&&/^(Stock Transfer|Service Stock Move|Service Move|Outside Service|Service Returned)$/.test(event.type)) {
      if(matchesOut)result.transferOut+=quantity;
      if(matchesIn)result.transferIn+=quantity;
    }
  }
  result.net=result.incoming-result.sold+result.returned+result.adjustments+result.transferIn-result.transferOut;
  return result;
}

export function stockFlowRows(query:ReportQuery):ReportRow[] {
  const {units,events}=stockData();
  const byToken=new Map<string,InventoryEvent[]>();
  for(const event of events()) {
    const key=tokenKey(event.item);
    const list=byToken.get(key)??[];
    list.push(event);byToken.set(key,list);
  }
  const byModel=new Map<string,ReportRow>();
  const end=query.to||dateToday();
  for(const unit of units) {
    const modelKey=unit.modelKey;
    const tokenEvents=byToken.get(tokenKey(unit.token))??[];
    const later=tokenEvents.filter(({date})=>date>end);
    const period=tokenEvents.filter(({date})=>(!query.from||date>=query.from)&&date<=end);
    const activity=flow(period,query.location||"");
    const laterActivity=flow(later,query.location||"");
    const current=isPhysical(unit)&&(!query.location||unit.site===query.location)?1:0;
    const closing=current-laterActivity.net;
    const opening=closing-activity.net;
    const row:ReportRow=byModel.get(modelKey)??{
      key:modelKey,href:inventoryUrl({model:modelKey}),brand:unit.brand,series:unit.series,model:unit.model,
      opening:0,incoming:0,sold:0,returned:0,adjustments:0,transferIn:0,transferOut:0,
      warehouse:0,bangalore:0,chennai:0,other:0,transit:0,closing:0,warnings:0,
      links:{opening:inventoryUrl({model:modelKey,tab:"transactions",to:query.from?dayShift(query.from,-1):""}),
        incoming:inventoryUrl({model:modelKey,tab:"transactions",transaction:"Stock IN",from:query.from,to:query.to}),
        sold:inventoryUrl({model:modelKey,tab:"transactions",transaction:"Stock OUT / Sale",from:query.from,to:query.to}),
        returned:inventoryUrl({model:modelKey,tab:"transactions",transaction:"Customer Return",from:query.from,to:query.to}),
        ...Object.fromEntries([["warehouse","Warehouse"],["bangalore","Bangalore store"],["chennai","Chennai store"],["other","Other"],["transit","In Transit"]]
          .map(([field,location])=>[field,inventoryUrl({model:modelKey,tab:"tokens",location,status:"physical"})])),
        closing:inventoryUrl({model:modelKey,tab:"tokens",status:"physical",location:query.location})},
    };
    for(const key of ["incoming","sold","returned","adjustments","transferIn","transferOut"] as const)row[key]=Number(row[key])+activity[key];
    if(opening<0||closing<0)row.warnings=Number(row.warnings)+1;
    row.opening=Number(row.opening)+opening;row.closing=Number(row.closing)+closing;
    for(const [key,site] of [["warehouse","Warehouse"],["bangalore","Bangalore store"],["chennai","Chennai store"],["other","Other"],["transit","In Transit"]]) {
      const stock=isPhysical(unit)&&unit.site===site?1:0;
      row[key]=Number(row[key])+stock-flow(later,site).net;
    }
    byModel.set(modelKey,row);
  }
  return [...byModel.values()].filter((row)=>["opening","closing","incoming","sold","returned","transferIn","transferOut"].some((key)=>row[key]!==0))
    .map((row)=>({...row,opening:Number(row.warnings)>0?null:row.opening,closing:Number(row.warnings)>0?null:row.closing}));
}

export function planningRows(query:ReportQuery,filter:string):ReportRow[] {
  const {units,events}=stockData();
  const asOf=dateToday();
  const window=query.from||dayShift(asOf,-29);
  const end=query.to||asOf;
  const receipts=new Map<string,string>();
  const demand=new Map<string,number>();
  for(const event of events()) {
    const key=tokenKey(event.item);
    if(event.type==="Stock OUT / Sale"&&event.date>=window&&event.date<=end)demand.set(key,(demand.get(key)||0)+(event.qty??0));
    if(event.type==="Stock IN"&&(!receipts.has(key)||event.date<(receipts.get(key)??"")))receipts.set(key,event.date);
  }
  const transit=new Map<string,number>();
  const rows=new Map<string,ReportRow>();
  for(const unit of units) {
    const k=tokenKey(unit.token);
    const date=receipts.get(k);
    const age=isPhysical(unit)&&date?Math.max(0,Math.floor((Date.parse(asOf)-Date.parse(date))/86400000)):null;
    if(filter==="aging") {
      if(isPhysical(unit)&&(!query.location||unit.site===query.location))rows.set(k,{key:k,href:inventoryUrl({token:unit.token}),
        token:unit.token,brand:unit.brand,model:unit.model,location:unit.site,status:unit.status,date,age,quantity:1});
      continue;
    }
    const row=rows.get(unit.modelKey)??{key:unit.modelKey,href:inventoryUrl({model:unit.modelKey}),brand:unit.brand,model:unit.model,
      stock:0,available:0,service:0,incoming:0,sold:0,suggested:0,age:null};
    if(unit.status==="In Transit")transit.set(unit.modelKey,(transit.get(unit.modelKey)||0)+1);
    if(isAvailable(unit))row.available=Number(row.available)+1;
    if(isPhysical(unit))row.stock=Number(row.stock)+1;
    if(isService(unit))row.service=Number(row.service)+1;
    row.sold=Number(row.sold)+(demand.get(k)||0);
    if(age!==null)row.age=Math.max(Number(row.age??0),age);
    rows.set(unit.modelKey,row);
  }
  return [...rows.values()].map((row):ReportRow=>{
    if(filter==="aging")return row;
    const incoming=transit.get(row.key)||0;
    return {...row,incoming,suggested:Math.max(0,Number(row.sold)-Number(row.available)-incoming)};
  }).filter((row)=>{
    if(filter==="out")return row.available===0;
    if(filter==="low")return Number(row.available)>0&&Number(row.available)<=2;
    if(filter==="fast")return Number(row.sold)>0;
    if(filter==="slow")return row.sold===0&&Number(row.stock)>0;
    return true;
  }).sort((a,b)=>Number(b[filter==="aging"?"age":filter==="requirements"?"suggested":"sold"])-Number(a[filter==="aging"?"age":filter==="requirements"?"suggested":"sold"]));
}

export function componentStockRows(filter:string):ReportRow[] {
  return componentProducts().filter((product)=>!filter||filter==="usable"||filter==="faulty"||filter===product.category||
    filter==="spare"&&!["RAM","SSD"].includes(product.category)).flatMap((product)=>{
    const locations=new Set([...componentLocations,...Object.keys(product.balances),...Object.keys(product.faulty),...Object.keys(product.reserved)]);
    return [...locations].flatMap((location)=>{
      const usable=product.balances[location]??0,faulty=product.faulty[location]??0,reserved=product.reserved[location]??0;
      if(filter==="usable"&&!usable||filter==="faulty"&&!faulty)return [];
      return [{key:product.id+"-"+location,href:"/admin/components?view=history&part="+encodeURIComponent(product.id),token:product.id,model:product.name,
        category:product.category,location,usable,faulty,reserved,closing:usable+faulty+reserved}];
    });
  });
}

type ComponentActivity={key:string;id:string;location:string;date:string;bucket:string;delta:number};
function componentActivity(products:ReturnType<typeof componentProducts>) {
  const db=staffDb();
  const activity:ComponentActivity[]=[];
  const events=inventoryEvents([],products);
  for(const event of events) {
    if(event.kind!=="product"||event.historical||event.countsForAnalysis===false||!event.date||!event.qty||/reversal|reversed/i.test(event.type))continue;
    const manual=event.key.startsWith("component-move:");
    const service=event.key.startsWith("part-stock:");
    const incoming=event.type==="Stock IN", sale=event.type==="Stock OUT / Sale";
    if(!manual&&!service&&!incoming&&!sale)continue;
    let bucket=manual||service?event.condition:/faulty|low health/i.test(event.condition)?"faulty":"usable";
    if(!["faulty","reserved","repair","usable"].includes(bucket))bucket="usable";
    if(event.from&&!incoming)activity.push({key:event.key,id:event.item,location:canonical(event.from),date:event.date,bucket,delta:-event.qty});
    if(event.to&&!sale)activity.push({key:event.key,id:event.item,location:canonical(event.to),date:event.date,bucket,delta:event.qty});
  }
  if(saleTableExists("workspace_transfer_items")) {
    const lines=db.prepare(`
      SELECT t.id,i.line,t.departed_on AS date,i.stock_id AS item,t.source,t.destination,i.sent,i.received,i.faulty
      FROM workspace_transfer_items i JOIN workspace_transfers t ON t.id=i.transfer_id
      WHERE i.kind='quantity' AND t.status<>'Cancelled'
    `).all() as {id:number;line:number;item:string;date:string;source:string;destination:string;sent:number;received:number;faulty:number}[];
    for(const line of lines) {
      const base={key:"move:"+line.id+":"+line.line,id:line.item,date:line.date,bucket:line.faulty?"faulty":"usable"};
      activity.push({...base,location:line.source,delta:-line.sent},{...base,location:line.destination,delta:line.received});
      if(line.sent>line.received)activity.push({...base,location:"In Transit",delta:line.sent-line.received});
    }
  }
  return activity;
}

export function componentMoveRows(filter:string,query:ReportQuery):ReportRow[] {
  const products=componentProducts();
  const productMap=new Map(products.map((product)=>[product.id,product]));
  const moves=componentMovements().filter((move)=>move.state==="posted");
  const timeline=componentActivity(products).filter((event)=>event.bucket==="usable");
  const movementsBySite=new Map<string,ComponentActivity[]>();
  const keyFor=(id:string,site:string)=>id+"\0"+site;
  for(const event of timeline) {
    const key=keyFor(event.id,event.location);
    const list=movementsBySite.get(key)??[];
    list.push(event);movementsBySite.set(key,list);
  }
  const rows:ReportRow[]=[];
  for(const move of moves) {
    if(filter&&move.input.action!==filter)continue;
    const lines=move.entries.length?move.entries:[{product:move.input.product,bucket:"",delta:0}];
    for(const [index,line] of lines.entries()) {
      const product=productMap.get(line.product);
      const balance=product?.balances[move.location]??0;
      const history=movementsBySite.get(keyFor(line.product,move.location))??[];
      const date=move.date;
      const sumAfter=(inclusive:boolean)=>history.reduce((total,item)=>total+(item.date>date||inclusive&&item.date===date?item.delta:0),0);
      const opening=balance-sumAfter(true),closing=balance-sumAfter(false);
      rows.push({key:move.id+"-"+index,href:"/admin/components?view=history&entry="+move.id,date,
        model:product?.name??line.product,token:move.input.token,serviceId:move.input.job,category:product?.category,
        location:move.location,employee:move.actor,type:componentActions[move.input.action],
        opening:opening>=0?opening:null,closing:closing>=0?closing:null,added:line.bucket==="usable"?Math.max(0,line.delta):0,
        deducted:line.bucket==="usable"?Math.max(0,-line.delta):0,faulty:line.bucket==="faulty"?line.delta:0,
        reason:move.input.reason,links:{token:move.input.token?inventoryUrl({token:move.input.token}):undefined,
          serviceId:move.input.job?"/admin/service?job="+encodeURIComponent(move.input.job)+"&history=1":undefined}});
    }
  }
  return rows.filter((row)=>(!query.from||String(row.date)>=query.from)&&(!query.to||String(row.date)<=query.to));
}
