"use client";

import { WorkspaceNotifications } from "./workspace-notifications";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import Form from "next/form";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { inventorySectionLinks } from "./inventory/section-links";
import { StoreIcon } from "../store-icon";

const inventory = "/admin/inventory";
const stock = "/admin/stock/in";
const service = "/admin/service";
const sales = "/admin/sales";
const transfers = "/admin/transfers";

type MenuLink = readonly [label: string, href: string];
type Module = {
  label: string;
  icon: Parameters<typeof StoreIcon>[0]["name"];
  href?: string;
  links?: readonly MenuLink[];
};

const inventoryLinks = [
  ["Laptops Inventory", inventory],
  ...inventorySectionLinks,
  ["Transaction History", inventory + "?view=transactions"],
] as const;

const modules: readonly Module[] = [
  { label: "Dashboard", icon: "dashboard", href: "/admin" },
  { label: "Inventory", icon: "box", links: inventoryLinks },
  { label: "Stock Operations", icon: "transfer", links: [
    ["Transfer History", transfers],
    ["Stock IN", stock],
    ["Stock Move", transfers + "/new?" + new URLSearchParams({ purpose: "Stock Move" })],
    ["Service Stock Move", transfers + "/new?" + new URLSearchParams({ purpose: "Service Stock Move" })],
    ["Service Move Others", transfers + "/new?" + new URLSearchParams({ purpose: "Service Move" })],
  ] },
  { label: "Service & QC", icon: "tools", links: [
    ["Service History", service + "?entry=1"],
    ["New Internal Service", service + "?entry=1&new=1"],
    ["Existing Customer Service", service + "?" + new URLSearchParams({ receive: "1", type: "Existing Customer Service" })],
    ["External Customer Service", service + "?" + new URLSearchParams({ receive: "1", type: "External Customer Service" })],
  ] },
  { label: "Sales", icon: "cart", links: [
    ["Sales History", sales], ["New Sale", sales + "/new"], ["Payment Details", sales + "?view=payments"],
    ["Replacement and Refund", "/admin/replacements"],
  ] },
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
  { label: "Administration", icon: "settings", links: [
    ["Administration Centre", "/admin/administration"],
    ["Employees", "/admin/administration?section=employees"],
    ["Data Checks", "/admin/administration?section=data-checks"],
    ["General Settings", "/admin/administration/general"], ["Bill Settings", "/admin/administration/bill"],
    ["Payment Accounts", "/admin/administration/payments"],
  ] },
];

function activeModule(path: string, query: ReturnType<typeof useSearchParams>, owner: boolean) {
  if(path==="/admin/price-list")return "Price List";
  if(path==="/admin/audit")return "Audit";
  if (path === "/admin") {
    if (query.get("section") === "reports") return "Reports";
    if (query.get("section") === "storefront") return "Storefront";
    return "Dashboard";
  }
  const context = owner ? query.get("module") : null;
  if (path.startsWith("/admin/reports")) return "Reports";
  if (path === "/admin/customers") return "Customers";
  if (context === "finance" && (path === sales || path.startsWith("/admin/administration/payments"))) return "Finance";
  if (path === "/admin/finance" || (context === "finance" && path === "/admin/replacements")) return "Finance";
  if (path === "/admin/components" || path.startsWith(inventory + "/quantity") || path === inventory && context === "components") return "Components";
  if (path.startsWith(transfers) || path.startsWith(stock) || path.startsWith(inventory + "/import")) return "Stock Operations";
  if (path.startsWith(inventory)) return "Inventory";
  if (path.startsWith(service)) return "Service & QC";
  if (path.startsWith(sales) || path === "/admin/replacements") return "Sales";
  if (path.startsWith("/admin/administration")) return "Administration";
  return "";
}

function currentLink(href: string, path: string, query: ReturnType<typeof useSearchParams>) {
  const [target, search] = href.split("#")[0].split("?");
  if (path !== target || href.includes("#")) return false;
  if (path === "/admin/reports") {
    const expected=new URLSearchParams(search);
    return ["categoryId","report"].every((key)=>query.get(key)===expected.get(key));
  }
  if (path === "/admin/customers") return true;
  if (path === "/admin/components") return (query.get("view") || "") === (new URLSearchParams(search).get("view") || "");
  if (href === inventory && query.get("view") === "overview") return true;
  const expected = new URLSearchParams(search);
  if (path === sales && !query.get("module")) {
    const paymentDetails = query.get("view") === "payments" || (query.get("view")!=="history" && query.get("status") === "outstanding");
    if (expected.get("view") === "payments") return paymentDetails;
    if (expected.has("status")) return !paymentDetails && query.get("status") === expected.get("status");
    return !expected.has("module") && !paymentDetails && query.get("status") !== "voided";
  }
  if (path === transfers + "/new" && expected.has("purpose")) {
    return query.get("purpose") === expected.get("purpose");
  }
  const serviceHistory = path === service && expected.get("entry") === "1" && !expected.has("new");
  const sectionKeys = ["section", "status", "brand", "category", "module", "entry", "new", "receive", "type", "job", "token", "model", "product"]
    .filter((key) => !serviceHistory || !["status", "type", "token"].includes(key));
  const view = (params: URLSearchParams) => params.get("view") ||
    (params.has("category") ? "products" : params.has("brand") ? "laptops" : params.has("status") ? "tokens" : "");
  return sectionKeys.every((key) => (key === "status" && expected.has("category")) || (query.get(key) || null) === expected.get(key)) &&
    (path !== inventory || expected.has("status") || expected.has("brand") || view(query) === view(expected)) &&
    (path !== inventory || search !== undefined || !["q", "location", "condition"].some((key) => query.has(key)));
}

function CollapsibleModuleMenu({label,icon,links,active,path,query}:{
  label:string; icon:Module["icon"]; links:readonly MenuLink[];
  active:boolean; path:string; query:ReturnType<typeof useSearchParams>;
}) {
  const submenuId=useId();
  const [expanded,setExpanded]=useState(active);
  return <div className="admin-module-menu">
    <button className="admin-module-link admin-module-toggle" type="button" data-active={active||undefined}
      aria-expanded={expanded} aria-controls={submenuId} onClick={()=>setExpanded((open)=>!open)}>
      <StoreIcon name={icon}/>{label} <span className="admin-module-chevron" aria-hidden="true">›</span>
    </button>
    <ul id={submenuId} className="admin-submenu" aria-label={label+" sections"} hidden={!expanded}>
      {links.map(([label,href])=><li key={href}>
        <Link href={href} aria-current={currentLink(href,path,query)?"page":undefined}>{label}</Link>
      </li>)}
    </ul>
  </div>;
}

export function WorkspaceNavigation({children,owner,canService,canEnterService,canAdministration,canStorefront,canLedgers,canAudit}: {
  children:ReactNode; owner:boolean; canService:boolean; canEnterService:boolean; canAdministration:boolean; canStorefront:boolean; canLedgers:boolean; canAudit:boolean;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const query = useSearchParams();
  const mobileMenu=useRef<HTMLDialogElement>(null);
  const mobileMenuId=useId();
  useEffect(()=>{
    const desktop=window.matchMedia("(min-width: 52.001rem)");
    const close=(event:MediaQueryListEvent)=>{ if(event.matches) mobileMenu.current?.close(); };
    desktop.addEventListener("change",close);
    return ()=>desktop.removeEventListener("change",close);
  },[]);
  if (pathname === "/admin/login" || pathname === "/admin/setup") return children;
  const active = activeModule(pathname, query, owner);
  const navigation = (
        <nav aria-label="Workspace modules">
          {modules.filter(({label}) => owner || label === "Dashboard" || (label === "Service & QC" && canService) || (label==="Administration"&&canAdministration) || (label==="Storefront"&&canStorefront) || (label==="Audit"&&canAudit))
            .map(({label, icon, href, links}) => {
              const selected = label === active;
              const visibleLinks = label === "Administration" && !owner
                ? links?.filter(([,url])=>url==="/admin/administration"||url.endsWith("section=employees"))
                : label === "Service & QC" && !canEnterService
                  ? links?.filter(([,url])=>url.includes("History")||url.includes("entry=1")&&!url.includes("new=1"))
                  : links;
              if(visibleLinks?.length)return <CollapsibleModuleMenu key={`${label}:${selected}`}
                label={label} icon={icon} links={visibleLinks}
                active={selected} path={pathname} query={query}/>;
              return <div className="admin-module-menu" key={label}>
                {href ? <Link className="admin-module-link" href={href} data-active={selected || undefined}
                  aria-current={selected && currentLink(href, pathname, query) ? "page" : undefined}>
                  <StoreIcon name={icon} />{label}
                </Link> : <span className="admin-module-link" aria-disabled="true"><StoreIcon name={icon} />{label}</span>}
              </div>;
            })}
          {canLedgers&&<div className="admin-module-menu"><Link className="admin-module-link" href="/admin/administration/payments?module=finance"
            data-active={pathname.startsWith("/admin/administration/payments")||undefined}><StoreIcon name="wallet"/>Payment Accounts</Link></div>}
        </nav>
  );

  return <div className="admin-dashboard">
    <header className="admin-topbar">
      <button className="admin-mobile-menu-button" type="button" aria-haspopup="dialog" aria-controls={mobileMenuId}
        onClick={()=>mobileMenu.current?.showModal()}>Menu</button>
      <Link href="/admin" className="admin-topbar-brand">
        <span className="admin-topbar-mark"><StoreIcon name="dashboard" /></span>
        iPro Workspace
      </Link>
      <div className="admin-topbar-actions">
        {owner && <>
          <details className="admin-topbar-search" key={JSON.stringify([pathname,query.get("q")])}>
            <summary aria-label="Search inventory"><StoreIcon name="search" /></summary>
            <Form action="/admin/inventory" role="search">
              <label className="admin-field">Find a laptop<input name="q" maxLength={120} placeholder="Token, serial, brand or model" /></label>
              <button className="admin-primary">Search</button>
            </Form>
          </details>
        </>}
        <WorkspaceNotifications key={pathname}/>
        <Link href="/admin/profile" aria-label="My Profile"><StoreIcon name="profile" /></Link>
      </div>
    </header>
    <dialog ref={mobileMenu} id={mobileMenuId} className="admin-mobile-menu admin-sidebar" aria-label="Workspace menu"
      onClick={event=>{
        if(event.target instanceof Element && event.target.closest("a[href]") && !event.metaKey && !event.ctrlKey &&
          !event.altKey && !event.shiftKey) event.currentTarget.close();
        if(event.target===event.currentTarget) {
          const bounds=event.currentTarget.getBoundingClientRect();
          if(event.clientX<bounds.left || event.clientX>bounds.right || event.clientY<bounds.top || event.clientY>bounds.bottom) event.currentTarget.close();
        }
      }}>
      <div className="admin-mobile-menu-heading"><strong>Workspace</strong>
        <button type="button" onClick={()=>mobileMenu.current?.close()}>Close</button>
      </div>
      {navigation}
    </dialog>
    <div className="admin-dashboard-layout">
      <aside className="admin-sidebar">
        {navigation}
      </aside>
      <div className="admin-module-content">
        {pathname !== "/admin" && <nav className="admin-history-controls" aria-label="Page history">
          <button type="button" onClick={() => router.back()}><span aria-hidden="true">← </span>Back</button>
          <button type="button" onClick={() => router.forward()}>Forward<span aria-hidden="true"> →</span></button>
        </nav>}
        {children}
      </div>
    </div>
  </div>;
}
