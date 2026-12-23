"use client";


import { confirmDiscardEntry,useUnsavedEntryNavigation } from "./unsaved-entry";
import { WorkspaceNotifications } from "./workspace-notifications";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import Form from "next/form";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { StoreIcon } from "../store-icon";

import {inventory,stock,service,sales,transfers,toysInventory,modules,type MenuLink,type Module} from "./workspace-menu";

function activeModule(path: string, query: ReturnType<typeof useSearchParams>, owner: boolean) {
  if(path==="/admin/transactions")return "Transaction History";
  if(path.startsWith("/admin/b2b"))return "B2B";
  if(path===toysInventory)return "Toys Inventory";
  if(path==="/admin/price-list")return "Price List";
  if(path.startsWith("/admin/storefront/"))return "Storefront";
  if(path==="/admin/prices")return "Prices";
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

function currentLink(href: string, path: string, query: ReturnType<typeof useSearchParams>, defaultB2BState?: string) {
  const [target, search] = href.split("#")[0].split("?");
  if (path !== target || href.includes("#")) return false;
  if (path === "/admin/b2b") {
    const state = query.get("state") ?? defaultB2BState;
    return state !== undefined && state === new URLSearchParams(search).get("state");
  }
  if (path === "/admin/reports") {
    const expected=new URLSearchParams(search);
    return ["categoryId","report"].every((key)=>query.get(key)===expected.get(key));
  }
  if (path === "/admin/customers") return true;
  if(path===toysInventory)return (query.get("view")||"")===(new URLSearchParams(search).get("view")||"");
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

function CollapsibleModuleMenu({label,icon,links,active,expanded,onToggle,path,query}:{
  label:string; icon:Module["icon"]; links:readonly MenuLink[];
  active:boolean; expanded:boolean; onToggle:()=>void; path:string; query:ReturnType<typeof useSearchParams>;
}) {
  const submenuId=useId();
  const defaultB2BState = label === "B2B" && !query.has("contact") && !query.has("broadcast")
    ? new URLSearchParams(links[0]?.[1].split("?")[1]).get("state") ?? undefined
    : undefined;
  const currentHref=active&&expanded?links.find(([,href])=>currentLink(href,path,query,defaultB2BState))?.[1]:undefined;
  return <div className="admin-module-menu">
    <button className="admin-module-link admin-module-toggle" type="button" data-active={active&&!currentHref||undefined}
      aria-expanded={expanded} aria-controls={submenuId} onClick={onToggle}>
      <StoreIcon name={icon}/>{label} <span className="admin-module-chevron" aria-hidden="true">›</span>
    </button>
    <ul id={submenuId} className="admin-submenu" aria-label={label+" sections"} hidden={!expanded}>
      {links.map(([label,href])=><li key={href}>
        <Link href={href} aria-current={href===currentHref?"page":undefined}>{label}</Link>
      </li>)}
    </ul>
  </div>;
}

export function WorkspaceNavigation({children,owner,canService,canEnterService,canAdministration,canStorefront,canLedgers,canAudit,b2bStateIds,visibleModules,submenus,canTransactions,canMoveStock,canCreateSales,canCreateComponents}: {
  children:ReactNode; owner:boolean; canService:boolean; canEnterService:boolean; canAdministration:boolean; canStorefront:boolean; canLedgers:boolean; canAudit:boolean; b2bStateIds:string[]; visibleModules:string[]; submenus:string[]|undefined; canTransactions:boolean; canMoveStock:boolean; canCreateSales:boolean; canCreateComponents:boolean;
}) {
  useUnsavedEntryNavigation();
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
  const allowed = new Set(visibleModules);
  const ledgerHref="/admin/administration/payments?module=finance";
  const standaloneLedger=canLedgers&&!allowed.has("Finance")&&(!submenus||submenus.includes(ledgerHref));
  const standaloneLedgerActive=standaloneLedger&&pathname.startsWith("/admin/administration/payments")&&
    (query.get("module")==="finance"||!canAdministration);
  const active = standaloneLedgerActive?"Payment Accounts":
    pathname==="/admin/replacements"&&!owner&&!allowed.has("Sales")?"Returns & Replacements":
    pathname.startsWith("/admin/administration/payments")&&query.get("module")==="finance"&&!owner&&allowed.has("Finance")?"Finance":
    activeModule(pathname, query, owner);
  const [menu,setMenu]=useState({active,expanded:active});
  const expanded=menu.active===active?menu.expanded:active;
  if(menu.active!==active)setMenu({active,expanded:active});
  if (pathname === "/admin/login" || pathname === "/admin/setup") return children;
  const closeSubmenu=()=>setMenu({active,expanded:""});
  const navigation = (
        <nav aria-label="Workspace modules">
          {modules.filter(({label}) => {
            if(label==="Returns & Replacements")return !owner&&!allowed.has("Sales")&&allowed.has(label);
            if(label==="B2B")return b2bStateIds.length>0;
            if(label==="Transaction History")return canTransactions;
            if(label==="Price List"||label==="Toys Inventory")return owner||allowed.has("Inventory");
            if(label==="Service & QC")return canService;
            if(label==="Administration")return canAdministration;
            if(label==="Storefront")return canStorefront;
            if(label==="Audit")return canAudit;
            return owner||label==="Dashboard"||allowed.has(label);
          }).map(({label, icon, href, links}) => {
              const selected = label === active;
              const visibleLinks=links?.filter(([name,url])=>{
                if(submenus&&url.startsWith("/admin")&&!submenus.includes(url))return false;
                if(label==="B2B")return b2bStateIds.includes(url.split("=")[1]);
                if(owner)return true;
                if(label==="Administration")return url==="/admin/administration"||url.endsWith("section=employees")||name==="Payment Accounts"&&canLedgers;
                if(label==="Service & QC")return canEnterService||name==="Service History"||name==="QC Pending & Done";
                if(label==="Stock Operations")return canMoveStock||name==="Transfer History"||name==="Stock IN";
                if(label==="Toys Inventory"&&name==="Sales History")return allowed.has("Sales");
                if(label==="Sales")return (name!=="New Sale"||canCreateSales)&&(name!=="Replacement and Refund"||allowed.has("Returns & Replacements"));
                if(label==="Components")return name!=="New Movement"||canCreateComponents;
                if(label==="Finance")return name!=="Payment Accounts"||canLedgers;
                return true;
              });
              if(visibleLinks?.length)return <CollapsibleModuleMenu key={label}
                label={label} icon={icon} links={visibleLinks}
                active={selected} expanded={expanded===label}
                onToggle={()=>setMenu({active,expanded:expanded===label?"":label})} path={pathname} query={query}/>;
              if(links)return null;
              return <div className="admin-module-menu" key={label}>
                {href ? <Link className="admin-module-link" href={href} onNavigate={closeSubmenu} data-active={selected || undefined}
                  aria-current={selected && currentLink(href, pathname, query) ? "page" : undefined}>
                  <StoreIcon name={icon} />{label}
                </Link> : <span className="admin-module-link" aria-disabled="true"><StoreIcon name={icon} />{label}</span>}
              </div>;
            })}
          {standaloneLedger&&<div className="admin-module-menu"><Link className="admin-module-link" href={ledgerHref} onNavigate={closeSubmenu}
            aria-current={standaloneLedgerActive?"page":undefined}><StoreIcon name="wallet"/>Payment Accounts</Link></div>}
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
          <button type="button" onClick={() => {if(confirmDiscardEntry())router.back();}}><span aria-hidden="true">← </span>Back</button>
          <button type="button" onClick={() => {if(confirmDiscardEntry())router.forward();}}>Forward<span aria-hidden="true"> →</span></button>
        </nav>}
        {children}
      </div>
    </div>
  </div>;
}
