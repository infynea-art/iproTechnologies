import { displayDate } from "@/lib/date-format";
import type { RecordedSale } from "@/lib/recorded-sales";
import { amountInWords } from "./amount-in-words";
import type { SaleBill } from "./sale-record";

export function recordedBill(sale:RecordedSale,business:string,reference:string):SaleBill {
  const {date,customer,outstanding,status,total,lines,payments} = sale;
  return {
    number:reference,business,address:"",gstin:"",email:"",customer,phone:sale.phone,customerLocation:sale.customerLocation,
    date:displayDate(date).replaceAll("-","/"),outstanding,paid:status==="Paid",
    quantity:lines.length && lines.every(line=>line.quantity!==null) ? lines.reduce((sum,line)=>sum+(line.quantity??0),0) : null,
    methods:[...new Set(payments.map(payment=>payment.method).filter(Boolean))].join(" + "),
    lines:lines.map(line=>({...line,unit_price:line.rate})),
    totals:total === null ? [] : [{label:"Total",amount:total,strong:true}],
    words:total === null ? "" : amountInWords(total),
    sections:[{title:"Invoice / Bill Reference",text:sale.invoice},{title:"Warranty Terms",text:sale.warranty}].filter(({text})=>text),
  };
}
