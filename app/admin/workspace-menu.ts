import { b2bStates } from "@/lib/b2b/options";
import { inventorySectionLinks,tokenWiseInventoryHref } from "./inventory/section-links";
import type { StoreIcon } from "../store-icon";

export const inventory = "/admin/inventory";
export const stock = "/admin/stock/in";
export const service = "/admin/service";
export const sales = "/admin/sales";
export const transfers = "/admin/transfers";
export const toysInventory = "/admin/inventory/toys";
export const toysLinks = [
  ["Current Inventory",toysInventory],
  ["Sales History",toysInventory+"?view=sales"],
] as const;

export type MenuLink = readonly [label: string, href: string];
export type Module = {
  label: string;
  icon: Parameters<typeof StoreIcon>[0]["name"];
  href?: string;
  links?: readonly MenuLink[];
};

const inventoryLinks = [
  ["Token-wise Inventory",tokenWiseInventoryHref],
  ["Laptops Inventory", inventory],
  ...inventorySectionLinks,
] as const;

export const modules: readonly Module[] = [
  { label: "Dashboard", icon: "dashboard", href: "/admin" },
  { label: "Transaction History", icon: "history", href: "/admin/transactions" },
  { label: "Inventory", icon: "box", links: inventoryLinks },
  { label: "Toys Inventory", icon: "box", links: toysLinks },
  { label: "Stock Operations", icon: "transfer", links: [
    ["Transfer History", transfers],
    ["Stock IN", stock],
    ["Stock Move", transfers + "/new?" + new URLSearchParams({ purpose: "Stock Move" })],
    ["Service Move Others", transfers + "/new?" + new URLSearchParams({ purpose: "Service Move" })],
  ] },
  { label: "Service & QC", icon: "tools", links: [
    ["Service History", service + "?entry=1"],
    ["QC Pending & Done", service + "?qc=1"],
    ["New Internal Service", service + "?entry=1&new=1"],
    ["Existing Customer Service", service + "?" + new URLSearchParams({ receive: "1", type: "Existing Customer Service" })],
    ["External Customer Service", service + "?" + new URLSearchParams({ receive: "1", type: "External Customer Service" })],
  ] },
  { label: "Sales", icon: "cart", links: [
    ["Sales History", sales], ["New Sale", sales + "/new"], ["Payment Details", sales + "?view=payments"],
    ["Replacement and Refund", "/admin/replacements"],
  ] },
  { label: "Returns & Replacements", icon: "transfer", href: "/admin/replacements" },
  { label: "Customers", icon: "users", links: [
    ["Customer Details", "/admin/customers"],
  ] },
  { label: "Components", icon: "memory", links: [
    ["Component Inventory", "/admin/components"], ["New Movement", "/admin/components?view=new"],
    ["Transaction History", "/admin/components?view=history"],
  ] },
  { label: "Finance", icon: "wallet", links: [
    ["Finance Overview", "/admin/finance"],
    ["Payment Accounts", "/admin/administration/payments?module=finance"],
  ] },
  { label: "Storefront", icon: "globe", links: [
    ["Storefront Settings", "/admin?section=storefront"],
    ["Open Storefront", "/"], ["Buying Guide", "/buying-guide"], ["Contact Page", "/contact"],
  ] },
  { label: "Reports", icon: "chart", links: [
    ["Reports Centre", "/admin/reports"],
    ["Stock by Location", "/admin/reports?categoryId=inventory&report=location"],
    ["Stock by Condition", "/admin/reports?categoryId=inventory&report=condition"],
  ] },
  { label: "Audit", icon: "condition", href: "/admin/audit" },
  { label: "Price List", icon: "wallet", href: "/admin/price-list" },
  { label: "Prices", icon: "wallet", href: "/admin/prices" },
  { label: "B2B", icon: "users", links:b2bStates.map(([id,name])=>[name,"/admin/b2b?state="+id]) },
  { label: "Administration", icon: "settings", links: [
    ["Administration Centre", "/admin/administration"],
    ["Employees", "/admin/administration?section=employees"],
    ["Data Checks", "/admin/administration?section=data-checks"],
    ["General Settings", "/admin/administration/general"], ["Bill Settings", "/admin/administration/bill"],
    ["Payment Accounts", "/admin/administration/payments"],
  ] },
];

export const submenuGroups = modules.flatMap(({label,links})=>{
  const options=links?.filter(([,href])=>href.startsWith("/admin")).map(([name,key])=>({key,label:name}));
  return options?.length?[{label,options}]:[];
});

export function matchingSubmenus(path:string,query:URLSearchParams) {
  if(path===inventory&&query.has("stockStatus")&&!query.has("status")){
    query=new URLSearchParams(query);
    query.set("status",query.get("stockStatus")??"");
  }
  const matches=submenuGroups.flatMap(group=>group.options).flatMap(({key})=>{
    const [target,search]=key.split("?");
    if(path!==target&&(target==="/admin"||!path.startsWith(target+"/")))return [];
    const expected=new URLSearchParams(search);
    if(target===service&&key===service+"?entry=1"&&!query.has("new")&&!query.has("receive"))return [{key,score:target.length*10}];
    if([...expected].some(([name,value])=>query.get(name)!==value))return [];
    return [{key,score:target.length*10+expected.size}];
  });
  const best=Math.max(...matches.map(({score})=>score));
  return matches.filter(({score})=>score===best).map(({key})=>key);
}

export const transferSubmenu=(purpose:string)=>transfers+"/new?"+new URLSearchParams({purpose});
