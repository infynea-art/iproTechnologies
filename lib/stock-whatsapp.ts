import { stockItemsWhatsAppMessage } from "./transfer-whatsapp";
import { quantityProducts } from "./quantity-receipts.mjs";
import { staffDb } from "./staff-db.mjs";
import { stockPurchasePayment } from "./stock-purchase-payments.mjs";
import { salePaymentAccounts } from "./workspace-sales.mjs";

type ReceiptRow = {
  received_on:string;location:string;quantity:number;remarks:string;first_token?:number;last_token?:number;
  specifications?:string;supplier?:string;purchase_reference?:string;product_id?:string;
};

export function stockWhatsAppMessage(id:string,number?:string) {
  const db=staffDb();
  const exists=db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?");
  const laptop=exists.get("workspace_laptop_receipts") ?
    db.prepare("SELECT * FROM workspace_laptop_receipts WHERE id=?").get(id) as ReceiptRow|undefined : undefined;
  const receipt=laptop ?? (exists.get("workspace_quantity_receipts") ?
    db.prepare("SELECT * FROM workspace_quantity_receipts WHERE id=?").get(id) as ReceiptRow|undefined : undefined);
  if (!receipt) return "";
  const specs=JSON.parse(receipt.specifications ?? "{}") as Record<string,string>;
  const product=receipt.product_id ? quantityProducts().find(item=>item.id===receipt.product_id) : undefined;
  const payment=stockPurchasePayment(id);
  const account=payment && !payment.reversed_on ? salePaymentAccounts(true).find(account=>account.id===Number(payment.account)) : undefined;
  const amount=payment && !payment.reversed_on ?
    new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR"}).format(Number(payment.amount)/100) : "";
  const tokens=laptop&&(exists.get("workspace_laptop_receipt_units"))?
    (db.prepare("SELECT token FROM workspace_laptop_receipt_units WHERE receipt_id=? ORDER BY CAST(token AS INTEGER)")
      .all(id) as {token:string}[]).map(row=>row.token):[];
  const name=laptop?[specs.Brand,specs.Model].filter(Boolean).join(" "):product?.name ?? "";
  return stockItemsWhatsAppMessage(["Stock IN",number].filter(Boolean).join(" · "),receipt.received_on,[
    ["Receiving location",receipt.location],["Supplier",receipt.supplier],
    ["Purchase reference",receipt.purchase_reference],["Payment details",[amount,account?.name].filter(Boolean).join(" ")],
  ],[{kind:laptop?"laptop":"quantity",reference:laptop?tokens.join(", "):receipt.product_id??"",
    category:laptop?"Laptop":product?.category,name,fields:laptop?specs:product?.specifications,quantity:receipt.quantity}],"Items received");
}
