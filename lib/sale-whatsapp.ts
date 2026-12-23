import type { RecordedSale } from "./recorded-sales";
import { quantityProducts } from "./quantity-receipts.mjs";
import { staffDb } from "./staff-db.mjs";
import { saleLines } from "./workspace-sales.mjs";
import type { TransferItem } from "./transfer-items";

export function saleShareItems(lines:ReturnType<typeof saleLines>):TransferItem[] {
  const db=staffDb();
  const laptop=db.prepare("SELECT source_fields FROM inventory_units WHERE token=? COLLATE NOCASE");
  const products=new Map(lines.some(line=>line.category==="CPU")?quantityProducts().map(product=>[product.id,product.specifications]):[]);
  return lines.map(line=>{
    const item=JSON.parse(line.snapshot);
    const token=line.kind==="laptop";
    const current=token?JSON.parse(String(laptop.get(line.stock_id)?.source_fields??"{}")):products.get(line.stock_id)??{};
    const [processor,ram,ssd]=String(item.configuration??"").split(" / ");
    const fields=token?{
      Processor:item.processor||processor||current.Variant||current.Processor,
      RAM:item.ram||ram||current.RAM,
      SSD:item.ssd||ssd||current.SSD,
      Touch:item.touch??current["Touch / NOn Touch"]??current["Touch / Non Touch"]??current.Touch,
      Graphics:item.graphics??current.Graphics,
      Condition:item.condition??current.Condition,
    }:item.fields??current;
    return {kind:line.kind,reference:line.stock_id,quantity:line.quantity,category:line.category,
      fields,name:item.name||[item.brand,item.model].filter(Boolean).join(" ")||line.stock_id};
  });
}

export function recordedSaleShareItems(sale:RecordedSale):TransferItem[] {
  return sale.lines.map(line=>({kind:line.laptop?"laptop":"quantity",reference:line.stockId,quantity:line.quantity,
    category:line.category,name:line.name,fields:line.fields}));
}
