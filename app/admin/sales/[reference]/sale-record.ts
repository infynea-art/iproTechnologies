import { staffDb } from "@/lib/staff-db.mjs";
import { billSettings } from "@/lib/bill-settings.mjs";
import { saleLines, salePayments, saleReplacements, saleTableExists, saleVoid } from "@/lib/workspace-sales.mjs";
import { operationDate, displayDate } from "@/lib/date-format";
import { stores } from "@/lib/store-contact";
import { amountInWords } from "./amount-in-words";

type Sale = {
  request_id:string; sold_on:string; posted_at:number; location:string; seller:string; customer_snapshot:string;
  subtotal:number; discount:number; total:number; received:number; outstanding:number;
  expected_on:string|null; outstanding_reason:string|null;
};
type Customer = {name:string;phone:string;location?:string;email?:string;reference:string;bargaining:string;remarks:string};
type Item = {name?:string;brand?:string;model?:string;configuration?:string;processor?:string;ram?:string;ssd?:string;serial?:string;warranty?:string;installedOn?:string};

export const saleMoney = (amount:number) =>
  new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR"}).format(amount/100);

export function saleRecord(id: number) {
  if (!Number.isSafeInteger(id) || id <= 0 || !saleTableExists("workspace_sales")) return;
  const sale = staffDb().prepare(
    "SELECT s.*,u.name AS seller FROM workspace_sales s JOIN workspace_users u ON u.id=s.seller_id WHERE s.id=?"
  ).get(id) as Sale | undefined;
  if (!sale) return;
  const customer = JSON.parse(sale.customer_snapshot) as Customer;
  const lines = saleLines(id).map((line) => {
    const item = JSON.parse(line.snapshot) as Item;
    const legacySpecs = (item.configuration || "").split(" / ");
    const [processor,ram,ssd] = legacySpecs.length === 3 && !item.processor && !item.ram && !item.ssd ? legacySpecs : [];
    const configuration = !item.processor && !item.ram && !item.ssd && !processor ? item.configuration : undefined;
    const description: [string,string|undefined][] = line.kind === "laptop" ? [
      ["Model",item.model],["Processor",item.processor || processor],["RAM",item.ram || ram],["SSD",item.ssd || ssd],
      ["Configuration",configuration],["Token",line.stock_id],["Serial number",item.serial],["Warranty",item.warranty],
    ] : [["Configuration",item.configuration],["Installed on token",item.installedOn]];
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
  const refunds = settlements.filter((entry) => entry.refund_account_id && entry.credit > entry.applied);
  const refunded = refunds.reduce((sum,entry) => sum + entry.credit - entry.applied,0);
  const amountCollected = payments.reduce((sum,payment) => sum + payment.amount,0);
  return {id,sale,customer,lines,payments,exchange,returned,refunds,refunded,amountCollected,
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
    ...(sale.discount ? [{label:"Subtotal",amount:sale.subtotal}] : []),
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
