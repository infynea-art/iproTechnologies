import Link from "next/link";
import type { ReactNode } from "react";
import { billSettings } from "@/lib/bill-settings.mjs";
import { displayDate, operationDate } from "@/lib/date-format";
import { BillOfSupply } from "../sales/[reference]/bill-of-supply";
import { PrintSale } from "../sales/[reference]/print-sale";
import type { SaleBill } from "../sales/[reference]/sale-record";
import "../sales/[reference]/sale-workspace.css";
import "../sales/[reference]/bill-layout.css";
import "../sales/[reference]/bill-print.css";
import "./stock-operation-receipt.css";

export function StockOperationReceipt({title,number,date,business,href,tab,fields,items,history,actions,children}:{
  title:string;number:string;date:string;business:string;href:string;tab:unknown;
  fields:[string,string][];items:SaleBill["lines"];history:{href:string;label:string};actions?:ReactNode;children:ReactNode;
}) {
  const settings = billSettings() as {businessName:string;address:string;gstin:string;email:string;logo?:string;contact?:string;website?:string;registration?:string};
  const preview = tab === "receipt";
  const quantity = items.length && items.every(item=>item.quantity!==null) ? items.reduce((sum,item)=>sum+(item.quantity??0),0) : null;
  const total = items.length && items.every(item=>item.quantity!==null && item.unit_price!==null)
    ? items.reduce((sum,item)=>sum+(item.quantity??0)*(item.unit_price??0),0) : null;
  return <>
    <div className="sale-workspace-private">
      <div className="sale-workspace stock-operation-menu">
        <header className="sale-workspace-heading"><div>
          <Link className="sale-workspace-breadcrumb" href={history.href}>{history.label}</Link>
          <h1>{number}</h1>
          <p className="sale-workspace-customer">{title}</p>
        </div></header>
        <nav className="sale-workspace-toolbar" aria-label="Stock operation actions">
          {actions}
          <PrintSale/>
        </nav>
        <nav className="sale-workspace-tabs" aria-label="Stock operation sections">
          <Link href={href} scroll={false} aria-current={!preview?"page":undefined}>Overview</Link>
          <Link href={href+(href.includes("?")?"&":"?")+"tab=receipt"} scroll={false} aria-current={preview?"page":undefined}>Receipt / Bill of Supply</Link>
        </nav>
      </div>
      {!preview && children}
    </div>
    <div className="sale-workspace-receipt stock-operation-bill" data-screen-visible={preview}>
      <BillOfSupply operation={{title,fields}} bill={{
        business:settings.businessName || business,address:settings.address,gstin:settings.gstin,email:settings.email,
        logo:settings.logo,contact:settings.contact,website:settings.website,registration:settings.registration,
        number,date:displayDate(operationDate(date)),customer:"",phone:"",customerLocation:"",methods:"",paid:false,
        outstanding:null,lines:items,quantity,totals:total===null?[]:[{label:"Total purchase cost",amount:total,strong:true}],words:"",sections:[],signature:"Authorized Signature",
      }}/>
    </div>
  </>;
}
