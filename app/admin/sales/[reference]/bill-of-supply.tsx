import Image from "next/image";
import { saleMoney, type SaleBill } from "./sale-record";

const itemAmount = new Intl.NumberFormat("en-IN",{minimumFractionDigits:2,maximumFractionDigits:2});

export function BillOfSupply({bill, operation}: {bill:SaleBill;operation?:{title:string;fields:[string,string][]}}) {
  const showPrices = !operation || bill.lines.some(line => line.unit_price !== null || line.amount != null);
  return <article className="sale-bill" aria-labelledby="sale-bill-title">
    {bill.paid && <div className="sale-bill-paid">Paid</div>}
    <header className="sale-bill-heading">
      <div>
        {bill.logo&&<Image src={bill.logo} unoptimized alt="" width={90} height={44} className="sale-bill-logo"/>}
        <strong>{bill.business}</strong>
        {bill.gstin && <p>GSTIN {bill.gstin}</p>}
        {bill.address && <p className="sale-bill-address">{bill.address}</p>}
        {bill.email && <p>{bill.email}</p>}
        {bill.contact&&<p>{bill.contact}</p>}
        {bill.website&&<p>{bill.website}</p>}
        {bill.registration&&<p>{bill.registration}</p>}
      </div>
      <div className="sale-bill-reference">
        <h2 id="sale-bill-title">{operation ? "Receipt / Bill of Supply" : "Bill Of Supply"}</h2>
        {operation && <p>{operation.title}</p>}
        <p># {bill.number}</p>
        {bill.outstanding !== null && <div className="sale-bill-balance"><span>Balance Due</span><strong>{saleMoney(bill.outstanding)}</strong></div>}
      </div>
    </header>
    <div className="sale-bill-parties">
      <div>
        {!operation && <h3>Bill To</h3>}
        <strong>{[bill.customer,bill.phone].filter(Boolean).join(" ")}</strong>
        {bill.customerLocation && <p className="sale-bill-address">{bill.customerLocation}</p>}
      </div>
      <dl>
        {(!operation || bill.date) && <div><dt>{operation ? "Date" : "Bill Date"}</dt><dd>{bill.date}</dd></div>}
        {operation ? operation.fields.filter(([,value])=>value).map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>) :
          <div><dt>Terms</dt><dd>{bill.methods}</dd></div>}
      </dl>
    </div>
    <div className="sale-bill-table">
      <table>
        <colgroup><col className="sale-bill-sequence"/><col/><col className="sale-bill-quantity"/>{showPrices && <><col className="sale-bill-rate"/><col className="sale-bill-amount"/></>}</colgroup>
        <thead><tr>{["#","Item & Description","Qty",...(showPrices ? ["Rate","Amount"] : [])].map((label) => <th key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody>{bill.lines.map((line,index) => <tr key={line.line}>
          <td>{index+1}</td>
          <td><strong>{line.name}</strong>
            {line.description.length > 0 && <p className="sale-bill-item-detail">{line.description.join(" | ")}</p>}
          </td>
          <td>{line.quantity !== null && <>{itemAmount.format(line.quantity)}<small>pcs</small></>}</td>
          {showPrices && <><td>{line.unit_price === null ? "" : itemAmount.format(line.unit_price/100)}</td>
          <td>{line.amount !== undefined
            ? line.amount === null ? "" : itemAmount.format(line.amount/100)
            : line.unit_price !== null && line.quantity !== null ? itemAmount.format(line.unit_price*line.quantity/100) : ""}</td></>}
        </tr>)}</tbody>
      </table>
    </div>
    <div className="sale-bill-summary">
      <p>{bill.quantity !== null && <>Items in Total {itemAmount.format(bill.quantity)}</>}</p>
      <div>
        <dl className="sale-bill-totals">
          {bill.totals.map(({label,amount,strong}) => <div key={label} data-emphasis={strong || undefined}><dt>{label}</dt><dd>{saleMoney(amount)}</dd></div>)}
        </dl>
        {bill.words && <p className="sale-bill-words"><span>Total In Words:</span> <strong>{bill.words}</strong></p>}
      </div>
    </div>
    <footer className="sale-bill-footer">
      {bill.sections.map(({title,text},index) => <section key={index}>{title && <h3>{title}</h3>}<p>{text}</p></section>)}
      {bill.signature && <p className="sale-bill-signature">{bill.signature}<span/></p>}
    </footer>
  </article>;
}
