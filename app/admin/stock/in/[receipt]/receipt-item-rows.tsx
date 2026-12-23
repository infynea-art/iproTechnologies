"use client";

import { useId, useState, type ReactNode } from "react";

export function ReceiptItemRows({identifiers,item,category,quantity,actions,details}:{
  identifiers:ReactNode;item:ReactNode;category:string;quantity:number|null;actions:ReactNode;
  details:ReactNode;
}) {
  const [open,setOpen]=useState(false);
  const id=useId();
  return <>
    <tr role="row">
      <td role="cell" data-label="Token / Product ID">{identifiers}</td>
      <td role="cell" data-label="Item & specifications">
        {item}
        {details&&<button type="button" className="receipt-item-toggle" aria-expanded={open} aria-controls={id} onClick={()=>setOpen(!open)}>
          {open ? "Hide item details" : "More item details"}
        </button>}
      </td>
      <td role="cell" data-label="Category">{category}</td>
      <td role="cell" data-label="Quantity">{quantity}</td>
      <td role="cell" data-label="Actions">{actions}</td>
    </tr>
    {details&&<tr role="row" className="receipt-expanded-row" hidden={!open}>
      <td role="cell" colSpan={5} data-spanning>
        <div id={id} className="stock-operation-item-details">{details}</div>
      </td>
    </tr>}
  </>;
}
