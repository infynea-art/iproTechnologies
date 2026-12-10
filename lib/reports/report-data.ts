import { displayDate } from "../date-format";
import { dateToday,locationLabel } from "../service-workflow";
import { ledgerDate } from "../account-ledger";
import { salePaymentAccounts } from "../workspace-sales.mjs";
import { accountLabel } from "../../app/admin/administration/payments/statement-utils";
import { reportSelection } from "../report-catalog";
import { componentMoveRows,componentStockRows,dayShift,planningRows,stockFlowRows,stockRows } from "./stock";
import { customerRows,financeRows,outstandingRows,purchaseRows,returnRows,saleRows,serviceRows,statementRows,transactionRows,transferRows } from "./operations";
import type { ReportColumn,ReportQuery,ReportRow,ReportValue } from "./types";

const labels:Record<string,string>={
  date:"Date",week:"Week Starting",month:"Month",reference:"Reference",token:"Token / Product ID",brand:"Brand",series:"Series",
  model:"Model / Product",configuration:"Configuration",processor:"Processor",condition:"Condition",location:"Location",status:"Status",
  category:"Category",quantity:"Qty",opening:"Opening Stock",incoming:"Stock IN",sold:"Sold Qty",returned:"Returned Qty",
  adjustments:"Adjustments",transferIn:"Transfer IN",transferOut:"Transfer OUT",warehouse:"Warehouse",bangalore:"BLR Store",
  chennai:"Chennai Store",other:"Other",transit:"In Transit",closing:"Closing Stock",customer:"Customer",customerReference:"Customer Reference",
  employee:"Employee",paymentAccount:"Payment Account",destinationAccount:"To Account",total:"Sold Amount",received:"Amount Received",
  credit:"Replacement Credit",outstanding:"Outstanding",fromLocation:"From Location",toLocation:"To Location",method:"Sent Through",
  type:"Transaction Type",work:"Work Completed",parts:"Parts Changed",reason:"Reason",cost:"Service Cost",charges:"Customer Charges",
  amount:"Amount",outgoing:"Amount OUT",description:"Name / Description",difference:"Difference",
  serviceId:"Service ID",added:"Added",deducted:"Deducted",faulty:"Faulty",usable:"Usable",reserved:"Reserved",
  replacement:"Replacement Token",installedToken:"Installed On Token",original:"Original Sale",refund:"Refund Amount",age:"Age (days)",stock:"Current Stock",
  available:"Available Stock",service:"Service Stock",suggested:"Suggested Purchase",supplier:"Supplier",phone:"Phone",
  bargaining:"Bargaining Category",running:"Remaining Balance",index:"S.NO",count:"Records",
};
const moneyKeys=["cost","charges","amount","total","received","credit","outstanding","outgoing","difference","refund","running"];
const totalKeys=["quantity","opening","incoming","sold","returned","adjustments","transferIn","transferOut","warehouse","bangalore","chennai",
  "other","transit","closing","added","deducted","faulty","usable","reserved","stock","available","service","suggested","count",
  ...moneyKeys.filter((key)=>!["running","difference"].includes(key))];
type Schema={fields:string;date?:boolean;extra?:Record<string,string>};
const schemas:Record<string,Schema>={
  stock:{fields:"token brand series model processor configuration condition category location status quantity"},
  stockFlow:{fields:"brand series model opening incoming sold returned adjustments transferIn transferOut warehouse bangalore chennai other transit closing",date:true},
  sales:{fields:"date reference customer token brand model configuration category quantity location total received credit outstanding paymentAccount employee customerReference status",date:true,extra:{reference:"Sale ID"}},
  salePayments:{fields:"date reference paymentAccount type description location received",date:true,extra:{reference:"Sale ID"}},
  transfers:{fields:"date reference token model brand category quantity fromLocation toLocation method employee status type",date:true,extra:{reference:"Transfer ID",employee:"Received By"}},
  service:{fields:"reference token customer model brand date reason work parts cost charges location employee status type",date:true,extra:{reference:"Service ID",token:"Token / Customer Device",date:"Received Date",reason:"Problem",employee:"Technician",type:"Service Type"}},
  outside:{fields:"date reference token model fromLocation toLocation type location quantity employee status",date:true,extra:{reference:"Service ID",toLocation:"Service Provider"}},
  serviceParts:{fields:"date reference token customer model category quantity location employee reason",date:true,extra:{reference:"Service ID",model:"Component"}},
  componentStock:{fields:"token model category location usable faulty reserved closing",extra:{token:"Product ID",model:"Component"}},
  componentMoves:{fields:"date type model token serviceId category location opening added deducted faulty closing employee reason",date:true,extra:{model:"Component",opening:"Usable Start of Day",closing:"Usable End of Day"}},
  finance:{fields:"date type reference description customer location paymentAccount destinationAccount received outgoing amount difference",date:true,extra:{received:"Amount IN"}},
  statement:{fields:"index date paymentAccount type description reference received outgoing running",date:true,extra:{received:"Amount IN"}},
  monthly:{fields:"month paymentAccount opening received outgoing closing",date:true,extra:{opening:"Opening Balance",received:"Amount IN",closing:"Closing Balance"}},
  outstanding:{fields:"date reference customer model location total charges outstanding paymentAccount",date:true},
  returns:{fields:"date reference customer original token model replacement reason credit total received refund location paymentAccount",date:true,
    extra:{reference:"Transaction ID",token:"Returned Token",credit:"Return Value",total:"New Sale Amount",received:"Additional Payment"}},
  purchases:{fields:"date reference supplier token model brand category quantity location total outgoing employee",date:true,
    extra:{reference:"Receipt ID",total:"Purchase Cost",outgoing:"Amount Paid"}},
  planning:{fields:"brand model stock available service incoming sold suggested age",date:true,extra:{sold:"Recent Sales",incoming:"Incoming Qty",age:"Oldest Unit (days)"}},
  aging:{fields:"token brand model date location status age quantity",extra:{date:"Stock IN Date"}},
  customers:{fields:"customer phone location bargaining customerReference date quantity",extra:{date:"Latest Purchase",quantity:"Purchases"}},
  customerSales:{fields:"date reference customer model location customerReference total quantity status",date:true},
  stockEvents:{fields:"date type reference token category model processor configuration condition fromLocation toLocation quantity amount employee description",date:true},
  transactions:{fields:"date type reference token category model customer location fromLocation toLocation paymentAccount quantity received outgoing amount employee description",date:true,extra:{received:"Amount IN"}},
};

const filterKeys=["location","category","brand","model","processor","configuration","condition","token","customer","employee","paymentAccount","status","customerReference","type","supplier","bargaining","reason"] as const;
export const reportPeriods=[
  ["today","Today"],["yesterday","Yesterday"],["week","This Week"],["month","This Month"],["last-month","Last Month"],
  ["year","This Year"],["all","All Time"],["custom","Custom Date Range"],
] as const;

export function reportQuery(params:URLSearchParams):ReportQuery {
  const all:ReportQuery={};
  for(const name of ["categoryId","report","period","from","to","q","group","sort","direction","page","columns","snapshot","columnGroup",...filterKeys]) {
    const value=params.get(name)?.trim();
    if(value)all[name]=value.slice(0,name==="columns"?500:150);
  }
  const columns=params.getAll("col").join(",");
  if(columns)all.columns=columns.slice(0,500);
  return all;
}

function range(query:ReportQuery,defaultPeriod:string) {
  const period=reportPeriods.some(([id])=>id===query.period)?query.period:defaultPeriod;
  const today=dateToday(),start=today.slice(0,7)+"-01";
  const weekday=new Date(today+"T00:00:00Z").getUTCDay();
  if(period==="today")return {period,from:today,to:today};
  if(period==="yesterday")return {period,from:dayShift(today,-1),to:dayShift(today,-1)};
  if(period==="week")return {period,from:dayShift(today,-((weekday+6)%7)),to:today};
  if(period==="month")return {period,from:start,to:today};
  if(period==="last-month") {
    const to=dayShift(start,-1);
    return {period,from:to.slice(0,7)+"-01",to};
  }
  if(period==="year")return {period,from:today.slice(0,4)+"-01-01",to:today};
  if(period==="custom")return {period,from:ledgerDate(query.from||"")?query.from:"",to:ledgerDate(query.to||"")?query.to:""};
  return {period,from:"",to:""};
}

function data(source:string,filter:string,query:ReportQuery):ReportRow[] {
  switch(source) {
    case "stock":return stockRows(filter);
    case "stockFlow":return stockFlowRows(query);
    case "sales":return saleRows(filter);
    case "salePayments":return financeRows("in").filter((row)=>row.key.startsWith("sale-"));
    case "transfers":return transferRows(filter);
    case "outside":return serviceRows("outside");
    case "service":return serviceRows(filter);
    case "serviceParts":return serviceRows("parts");
    case "componentStock":return componentStockRows(filter);
    case "componentMoves":return componentMoveRows(filter,query);
    case "finance":return financeRows(filter);
    case "statement":return statementRows(query,false,filter==="individual");
    case "monthly":return statementRows(query,true);
    case "outstanding":return outstandingRows();
    case "returns":return returnRows(filter);
    case "purchases":return purchaseRows();
    case "planning":case "aging":return planningRows(query,filter);
    case "customers":return customerRows(filter);
    case "customerSales":return customerRows("",true);
    case "stockEvents":return transactionRows();
    case "transactions":return [...transactionRows(),...financeRows(""),...serviceRows("").map((row)=>({...row,type:row.type,description:row.reason}))];
    default:return [];
  }
}

const value=(row:ReportRow,key:string)=>row[key] as ReportValue;
const text=(row:ReportRow,key:string)=>String(value(row,key)??"");
const sort=new Intl.Collator("en",{numeric:true,sensitivity:"base"});
const rupees=new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR"});
export function relatedReportQuery(group:string,key:string):ReportQuery|undefined {
  if(group==="date"&&ledgerDate(key))return {period:"custom",from:key,to:key};
  if(group==="week"&&ledgerDate(key))return {period:"custom",from:key,to:dayShift(key,6)};
  if(group==="month"&&ledgerDate(key+"-01")) {
    const month=new Date(key+"-01T00:00:00Z");
    month.setUTCMonth(month.getUTCMonth()+1);
    return {period:"custom",from:key+"-01",to:dayShift(month.toISOString().slice(0,10),-1)};
  }
  return filterKeys.some((field)=>field===group)?{[group]:key}:undefined;
}

export function reportCell(value:ReportValue,column:ReportColumn) {
  if(value===undefined||value===null||value==="")return "Not Recorded";
  if(typeof value==="number")return column.money?rupees.format(value/100):value.toLocaleString("en-IN");
  return ["date","week"].includes(column.key)?displayDate(value):["location","fromLocation","toLocation"].includes(column.key)?locationLabel(value):value;
}

export function reportTotals(rows:ReportRow[],columns:ReportColumn[]) {
  return Object.fromEntries(columns.filter((column)=>column.total&&!rows.some((row)=>row[column.key]===null)&&rows.some((row)=>typeof row[column.key]==="number"))
    .map(({key})=>[key,rows.reduce((sum,row)=>sum+(typeof row[key]==="number"?row[key]:0),0)]));
}

function grouped(rows:ReportRow[],group:string,columns:ReportColumn[]) {
  const groups=new Map<string,ReportRow[]>();
  for(const row of rows) {
    const name=text(row,group)||"Not Recorded";
    const list=groups.get(name)??[];list.push(row);groups.set(name,list);
  }
  return [...groups].map(([key,list]):ReportRow=>({key,[group]:key,count:list.length,...reportTotals(list,columns)}));
}

export function buildReport(input:ReportQuery) {
  const {section,item}=reportSelection(input.categoryId,input.report);
  if(!section||!item)return undefined;
  const [id,title,kind,filter="",defaultGroup=""]=item;
  const source=kind==="planning"&&filter==="aging"?"aging":kind;
  const schema=schemas[source];
  const period=range(input,source==="stockFlow"||source==="statement"||source==="monthly"?"month":"all");
  const query={...input,...period};
  const allFields=(schema.fields+(filter==="upgrades"?" installedToken":"")).split(" ");
  const fieldColumns=allFields.map((key)=>({
    key,label:schema.extra?.[key]??labels[key]??key,total:totalKeys.includes(key),
    money:moneyKeys.includes(key)||source==="monthly"&&["opening","closing"].includes(key),
  }));
  // Statement running balances and monthly openings are not additive over time.
  const columns=fieldColumns.map((column)=>["monthly","componentMoves"].includes(source)&&["opening","closing"].includes(column.key)?{...column,total:false}:column);
  const raw=data(source,filter,query);
  const dated=schema.date&&!["stockFlow","planning","statement"].includes(source)?raw.filter((row)=>{
    const date=text(row,"date");
    if(source==="monthly"&&date)return (!query.from||date.slice(0,7)>=query.from.slice(0,7))&&(!query.to||date.slice(0,7)<=query.to.slice(0,7));
    return (!query.from||date>=query.from)&&(!query.to||Boolean(date)&&date<=query.to);
  }):raw;
  const fields=filterKeys.filter((key)=>allFields.includes(key)||key==="location"&&(allFields.includes("fromLocation")||allFields.includes("toLocation"))||source==="stockFlow"&&key==="location");
  const options=fields.map((key)=>{
    let values=dated.flatMap((row)=>key==="location"?[text(row,key),text(row,"fromLocation"),text(row,"toLocation")]:key==="paymentAccount"?[...text(row,key).split(" / "),text(row,"destinationAccount")]:[text(row,key)]);
    if(source==="stockFlow"&&key==="location")values=["Warehouse","Bangalore store","Chennai store","Other","In Transit"];
    if(key==="paymentAccount")values.push(...salePaymentAccounts(true).filter((account)=>account.active).map(accountLabel));
    return {key,label:labels[key],values:[...new Set(values.filter(Boolean))].sort(sort.compare)};
  }).filter(({values,key})=>values.length||input[key]);
  const terms=(input.q??"").toLowerCase().split(/\s+/).filter(Boolean);
  const selectedKeys=input.columns?.split(",")??[];
  const searchedColumns=columns.filter(({key})=>selectedKeys.includes(key));
  const searchColumns=searchedColumns.length?searchedColumns:columns;
  let matching=dated.filter((row)=>fields.every((key)=>{
    if(!input[key]||source==="stockFlow"&&key==="location")return true;
    if(key==="location")return [text(row,key),text(row,"fromLocation"),text(row,"toLocation")].includes(input[key]);
    if(key==="paymentAccount")return [text(row,key),text(row,"destinationAccount"),...text(row,key).split(" / ")].includes(input[key]);
    return text(row,key)===input[key];
  })&&terms.every((term)=>searchColumns.some((column)=>[text(row,column.key),reportCell(value(row,column.key),column)].some((item)=>item.toLowerCase().includes(term)))));
  const groupOptions=[...new Set([defaultGroup,...["brand","model","location"].filter((key)=>allFields.includes(key))])].filter(Boolean);
  const group=input.group==="none"?"":groupOptions.includes(input.group)?input.group:defaultGroup;
  const totals=reportTotals(matching,columns);
  let viewColumns:ReportColumn[]=columns;
  if(group) {
    if(group==="week"||group==="month")matching=matching.map((row)=>{
      const date=text(row,"date");
      return {...row,[group]:date?(group==="month"?date.slice(0,7):dayShift(date,-((new Date(date+"T00:00:00Z").getUTCDay()+6)%7))):null};
    });
    matching=grouped(matching,group,columns);
    viewColumns=[{key:group,label:labels[group]},...columns.filter((column)=>column.total&&column.key!==group),{key:"count",label:"Records"}];
  }
  const wanted=viewColumns.filter(({key})=>selectedKeys.includes(key));
  if(wanted.length&&(!input.columnGroup||input.columnGroup===(group||"none")))viewColumns=wanted;
  const order=viewColumns.some(({key})=>key===input.sort)?input.sort:group||"date";
  const direction=input.direction==="asc"?1:-1;
  if(order&&(group||allFields.includes(order))&&source!=="statement")matching.sort((a,b)=>{
    const left=value(a,order),right=value(b,order);
    if(left===undefined||left===null||left==="")return right===undefined||right===null||right===""?0:1;
    if(right===undefined||right===null||right==="")return -1;
    return direction*(typeof left==="number"&&typeof right==="number"?left-right:sort.compare(String(left),String(right)));
  });
  return {section,id,title,source,schema,period,query,columns,viewColumns,group,groupOptions,options,rows:matching,totals};
}
