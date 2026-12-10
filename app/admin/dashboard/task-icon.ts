import type { StoreIcon } from "@/app/store-icon";

type Icon=Parameters<typeof StoreIcon>[0]["name"];

export function taskIcon(type:string):Icon {
  if(/expense|refund|amount out/i.test(type))return "paymentOut";
  if(/payment|receipt|amount in/i.test(type))return "paymentIn";
  if(/component|RAM|SSD/i.test(type))return "memory";
  if(/transfer|transit/i.test(type))return "transfer";
  if(/qc|inspection|reconciliation/i.test(type))return "condition";
  if(/service|parts/i.test(type))return "tools";
  if(/replacement|return/i.test(type))return "history";
  if(/sale/i.test(type))return "cart";
  return "box";
}
