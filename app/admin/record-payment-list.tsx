import type { DisplayPayment } from "@/lib/record-display";

export function RecordPaymentList({payments}:{payments:DisplayPayment[]}) {
  if(!payments.length)return null;
  return <div>
    <h3>Payments</h3>
    <table>
      <thead><tr><th scope="col">Payment Account</th><th scope="col">Amount</th></tr></thead>
      <tbody>{payments.map(({account,amount},index)=><tr key={index}><td>{account}</td><td>{amount}</td></tr>)}</tbody>
    </table>
  </div>;
}
