"use client";

import { useActionState } from "react";
import Link from "next/link";
import { AmountInput } from "@/app/components/amount-input";
import { saveModelPrice } from "./actions";

export function ModelPriceEditor({item,filters,cancelHref}:{
  item:{key:string;name:string;configuration:string;assigned:{offer:string|null;final:string|null}};
  filters:Record<string,string>;cancelHref:string;
}) {
  const [error,action,pending]=useActionState(saveModelPrice,"");
  return <section className="admin-card" id="edit-price" aria-labelledby="model-price-editor">
    <h2 id="model-price-editor">{item.name}</h2>
    {item.configuration&&<p>{item.configuration}</p>}
    <form action={action}>
      <input type="hidden" name="key" value={item.key}/>
      <input type="hidden" name="version" value={JSON.stringify(item.assigned)}/>
      {Object.entries(filters).map(([name,value])=><input key={name} type="hidden" name={name} value={value}/>)}
      <div className="admin-stock-fields">
        <label className="admin-field">Offer Price
          <AmountInput name="offer" min={0} max={99999999.99} defaultValue={item.assigned.offer===""?"NONE":item.assigned.offer??""} allowNone placeholder="Keep current price"/>
        </label>
        <label className="admin-field">Final Price
          <AmountInput name="final" min={0} max={99999999.99} defaultValue={item.assigned.final===""?"NONE":item.assigned.final??""} allowNone placeholder="Keep current price"/>
        </label>
      </div>
      <p>Enter NONE to clear a price.</p>
      {error&&<p role="alert">{error}</p>}
      <div className="admin-pagination">
        <button className="admin-primary" disabled={pending}>{pending?"Saving…":"Save prices"}</button>
        <Link href={cancelHref}>Cancel</Link>
      </div>
    </form>
  </section>;
}
