import { monitorColumns,monitorSpecifications } from "@/lib/monitor-specifications.mjs";
import { quantityProducts } from "@/lib/quantity-receipts.mjs";
import { staffDb } from "@/lib/staff-db.mjs";
import { billSettings } from "@/lib/bill-settings.mjs";
import { saleSalespersonSql, saleLines, salePayments, saleReplacements, saleTableExists, saleVoid } from "@/lib/workspace-sales.mjs";
import { operationDate, displayDate } from "@/lib/date-format";
import { stores } from "@/lib/store-contact";
import { amountInWords } from "./amount-in-words";

type Sale = {
  request_id:string; sold_on:string; posted_at:number; location:string; seller:string; posted_by:string; seller_id:number; customer_snapshot:string;
  subtotal:number; discount:number; total:number; card_swipe_charge?:number; received:number; outstanding:number;
  expected_on:string|null; outstanding_reason:string|null;
};
type Customer = {category?:string;name:string;phone:string;location?:string;email?:string;reference:string;bargaining:string;remarks:string};
type Item = {fields?:Record<string,string>;name?:string;brand?:string;model?:string;configuration?:string;processor?:string;ram?:string;ssd?:string;serial?:string;warranty?:string;installedOn?:string;installedOnProduct?:boolean;componentChanges?:Record<string,{action:string;before:string;after:string}>};

export const saleMoney = (amount:number) =>
  new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR"}).format(amount/100);

export function saleRecord(id: number) {
  if (!Number.isSafeInteger(id) || id <= 0 || !saleTableExists("workspace_sales")) return;
  const sale = staffDb().prepare(
    `SELECT s.*,${saleSalespersonSql()} AS seller,u.name AS posted_by FROM workspace_sales s JOIN workspace_users u ON u.id=s.seller_id WHERE s.id=?`
  ).get(id) as Sale | undefined;
  if (!sale) return;
  const customer = JSON.parse(sale.customer_snapshot) as Customer;
  const rawLines=saleLines(id);
  const monitors=new Map(rawLines.some(line=>line.category==="Monitor")?quantityProducts().filter(product=>product.category==="Monitor").map(product=>[product.id,product.specifications]):[]);
  const lines = rawLines.map((line) => {
    const item = JSON.parse(line.snapshot) as Item;
    if(line.category==="Monitor"){
      const fields=monitorSpecifications(item.fields??monitors.get(line.stock_id)??{Brand:item.brand??"",Model:item.model??""},item.name??"",line.stock_id);
      return {...line,name:[fields.Brand,fields.Model].filter(Boolean).join(" "),description:monitorColumns.flatMap(label=>
        fields[label]?[label+" "+fields[label]]:[])};
    }
    const legacySpecs = (item.configuration || "").split(" / ");
    const [processor,ram,ssd] = legacySpecs.length === 3 && !item.processor && !item.ram && !item.ssd ? legacySpecs : [];
    const configuration = !item.processor && !item.ram && !item.ssd && !processor ? item.configuration : undefined;
    const description: [string,string|undefined][] = line.kind === "laptop" ? [
      ["Model",item.model],["Processor",item.processor || processor],["RAM",item.ram || ram],["SSD",item.ssd || ssd],
      ["Configuration",configuration],...Object.entries(item.componentChanges ?? {}).map(([part,change]):[string,string]=>[part+" change",[change.before || "None",change.after].join(" → ")]),["Token",line.stock_id],["Serial number",item.serial],["Warranty",item.warranty],
    ] : [["Configuration",item.configuration],
      ...Object.entries(item.componentChanges ?? {}).map(([part,change]):[string,string]=>[part+" change",[change.before || "None",change.after].join(" → ")]),
      [item.installedOnProduct?"Installed on product":"Installed on token",item.installedOn]];
    return {
      ...line,
      name:item.name || [item.brand,item.model].filter(Boolean).join(" ") || line.stock_id,
      description:description.filter(([,value]) => value).map(([label,value]) => `${label} ${value}`),
    };
  });
  const payments = salePayments(id);
  const settlements = saleReplacements(id);
  const exchange = settlements.find((entry) => entry.replacement_sale_id === id);
  const returned = settlements.filter((entry) => entry.original_sale_id === id);
  const stockReturns=saleTableExists("workspace_inventory_returns")&&staffDb().prepare(
    "SELECT 1 FROM pragma_table_info('workspace_inventory_returns') WHERE name='sale_id'"
  ).get()?staffDb().prepare(`SELECT r.id,r.token,r.occurred_on,r.location,r.reason,r.returned
    FROM workspace_inventory_returns r WHERE r.sale_id=? ORDER BY r.occurred_on DESC,r.id DESC`
  ).all(id) as {id:number;token:string;occurred_on:string;location:string;reason:string;returned:string}[]:[];
  const directReturns=stockReturns.filter(row=>!returned.some(entry=>entry.token===row.token&&entry.occurred_on===row.occurred_on))
    .map(row=>{
      const snapshot=JSON.parse(row.returned) as {before?:Record<string,string>;after?:Record<string,string>};
      return {...row,condition:snapshot.after?.Condition??"",originalToken:snapshot.before?.Token||row.token};
    });
  const refunds = settlements.filter((entry) => entry.refund_account_id && entry.credit > entry.applied);
  const refunded = refunds.reduce((sum,entry) => sum + entry.credit - entry.applied,0);
  const amountCollected = payments.reduce((sum,payment) => sum + payment.amount,0);
  return {id,sale,customer,lines,payments,exchange,returned,directReturns,refunds,refunded,amountCollected,
    imported:sale.request_id.startsWith("import-"),voided:saleVoid(id)};
}

export type SaleRecord = NonNullable<ReturnType<typeof saleRecord>>;

export function billData(record: SaleRecord, business: string) {
  const {id,sale,customer,lines,payments,exchange,returned,amountCollected} = record;
  const settings = billSettings(id) as {
    businessName:string;address:string;gstin:string;email:string;prefix:string;notes:string;terms:string;
    taxNote:string;bankDetails:string;signature:string;registration?:string;contact?:string;website?:string;logo?:string;
  };
  const store = stores.find((item) => item.stockLocation === sale.location);
  const canceled = returned.reduce((sum,entry) => sum+entry.canceled_balance,0);
  const totals: {label:string;amount:number;strong?:boolean}[] = [
    ...((sale.discount||sale.card_swipe_charge) ? [{label:"Subtotal",amount:sale.subtotal-(sale.card_swipe_charge??0)}] : []),
    ...(sale.card_swipe_charge ? [{label:"Card swipe charge",amount:sale.card_swipe_charge}] : []),
    ...(sale.discount > canceled ? [{label:"Discount",amount:canceled-sale.discount}] : []),
    ...(canceled ? [{label:"Returned item balance canceled",amount:-canceled}] : []),
    {label:"Total",amount:sale.total,strong:true},
    ...(amountCollected && (sale.outstanding > 0 || exchange?.applied) ? [{label:"Amount paid",amount:amountCollected}] : []),
    ...(exchange?.applied ? [{label:"Replacement credit",amount:exchange.applied}] : []),
  ];
  const exchangeDetails = exchange ? [
    `Original sale SALE-${exchange.original_sale_id}`,
    `Returned token ${exchange.token}`,
    `Replacement token ${exchange.replacement_token}`,
    ...(exchange.reason ? [`Reason ${exchange.reason}`] : []),
    ...(exchange.refund_account_id && exchange.credit > exchange.applied
      ? [`Refund ${saleMoney(exchange.credit-exchange.applied)}`] : []),
    ...(exchange.reference ? [`Transaction reference ${exchange.reference}`] : []),
  ] : [];
  return {
    number:`${settings.prefix || "SALE"}-${id}`, business:settings.businessName || business || "iPro Technologies",
    address:settings.address || store?.address || "", gstin:settings.gstin,email:settings.email,
    registration:settings.registration,contact:settings.contact,website:settings.website,logo:settings.logo,
    customer:customer.name,phone:customer.phone,customerLocation:customer.location?.trim() || "",date:displayDate(operationDate(sale.sold_on)).replaceAll("-","/"),
    outstanding:sale.outstanding,paid:sale.outstanding===0,quantity:lines.reduce((sum,line)=>sum+line.quantity,0),
    methods:[exchange?.applied ? "Replacement credit" : "",...new Set(payments.map(({method})=>method))].filter(Boolean).join(" + ") || "Payment due",
    lines,totals,words:amountInWords(sale.total),
    sections:[
      {title:"Replacement details",text:exchangeDetails.join("\n")},
      {title:"Notes",text:settings.notes},
      {title:"Terms & Conditions",text:settings.terms},
      {title:"",text:settings.taxNote},
      {title:"",text:settings.bankDetails ? `Bank Details:\n${settings.bankDetails}` : ""},
    ].filter(({text})=>text),
    signature:settings.signature || "Authorized Signature",
  };
}

export type BillData = ReturnType<typeof billData>;

export type SaleBill = Omit<BillData,"outstanding"|"lines"|"quantity"|"signature"|"logo"|"website"|"registration"|"contact"> & {
  outstanding:number|null;
  quantity:number|null;
  signature?:string;
  logo?:string;
  website?:string;
  registration?:string;
  contact?:string;
  lines:{line:number;name:string;description:string[];quantity:number|null;unit_price:number|null;amount?:number|null}[];
};
