import { canViewFullWorkspace } from "@/lib/workspace-policy.mjs";
import { EmployeeModule } from "@/app/admin/employee-module";
import { documentReferences } from "@/lib/workspace-policy.mjs";
import { Fragment, Suspense } from "react";
import Form from "next/form";
import Link from "next/link";
import { redirect } from "next/navigation";
import { WorkspaceTable } from "../workspace-table";
import { StoreIcon } from "@/app/store-icon";
import { locationLabel } from "@/lib/service-workflow";
import { customerDirectory, customerLocation } from "@/lib/customer-details";
import { readAdminSession } from "../session";
import "./customers.css";
import { CustomerProfileRecord } from "./customer-profile";

const route = "/admin/customers";
const missing = "Not recorded";

export default function CustomersPage(props: PageProps<"/admin/customers">) {
  return <Suspense fallback={<p className="admin-inventory" role="status">Loading customers…</p>}>
    <CustomersContent {...props}/>
  </Suspense>;
}

async function CustomersContent({ searchParams }: PageProps<"/admin/customers">) {
  const user = await readAdminSession();
  if (!user) redirect("/admin/login");
  if(!canViewFullWorkspace(user))return <EmployeeModule actor={user} module="Customers" path="/admin/customers" query={await searchParams}/>;
  const params = await searchParams;
  const queryValue = (key: string) => {
    const value = params[key];
    return typeof value === "string" ? value.trim().slice(0,150) : "";
  };
  const search = queryValue("q").slice(0,120);
  const query = search.toLowerCase();
  const all = customerDirectory();
  const customerNumbers=documentReferences("customer");
  const products = all.flatMap(({purchases}) => purchases.flatMap((purchase) => purchase.products));
  const options = (values: string[]) => [...new Set(values.filter(Boolean))].sort((a,b) => a.localeCompare(b, "en-IN", {numeric:true}));
  const models = options(products.map(({model}) => model));
  const brands = options(products.map(({brand}) => brand));
  const stores = ["Bangalore store", "Chennai store"];
  const categories = ["Monitor", "Laptop", "CPU"];
  const model = models.includes(queryValue("model")) ? queryValue("model") : "";
  const brand = brands.includes(queryValue("brand")) ? queryValue("brand") : "";
  const store = stores.includes(queryValue("store")) ? queryValue("store") : "";
  const category = categories.includes(queryValue("category")) ? queryValue("category") : "";
  const table=params.view==="table";
  const filters = { q:search, model, brand, store, category,view:table?"table":"" };
  const productFilter = Boolean(model || brand || category);
  const equals = (value: string, filter: string) => !filter || value.toLowerCase() === filter.toLowerCase();
  const matching = all.filter((customer) => {
    if ((store || productFilter) && !customer.purchases.some((purchase) =>
      (!store || purchase.store === store) && (!productFilter || purchase.products.some((item) =>
        equals(item.model,model) && equals(item.brand,brand) && equals(item.category,category))))) return false;
    return !query || [customer.name,customer.phone,customer.email,customerLocation(customer),customerNumbers.get(customer.key.replace(/^customer-/,""))||"",
      ...customer.purchases.flatMap(({reference,search,fields}) => [reference,search,fields.name || "",fields.phone || "",fields.email || ""])]
      .some((value) => value.toLowerCase().includes(query));
  });
  const size = 18;
  const pages = Math.max(1,Math.ceil(matching.length / size));
  const selectedIndex = matching.findIndex((customer) => customer.key === params.customer);
  const requestedPage = Math.min(pages,Math.max(1,Number.parseInt(String(params.page ?? "1"),10) || 1));
  const page = selectedIndex < 0 ? requestedPage : Math.floor(selectedIndex / size) + 1;
  const visible = matching.slice((page - 1) * size,page * size);
  const selected = selectedIndex < 0 ? undefined : matching[selectedIndex];
  function href(target: number, customer?: string, view=filters.view) {
    const query = new URLSearchParams(Object.entries({...filters,view}).filter(([,value]) => value));
    if (target > 1) query.set("page",String(target));
    if (customer) query.set("customer",customer);
    return query.size ? `${route}?${query}` : route;
  }
  if (selected) return <main className="admin-inventory customer-workspace">
    <header className="customer-page-heading"><StoreIcon name="users"/><h1>Customer Details</h1></header>
    <CustomerProfileRecord customer={selected}/>
  </main>;

  return <main className="admin-inventory customer-workspace">
    <header className="customer-page-heading"><StoreIcon name="users"/><h1>Search Customers</h1><Link href="/admin/b2b?view=contacts">B2B Contacts</Link></header>
    <section className="customer-directory" aria-label="Customer directory">
      <Fragment key={JSON.stringify(filters)}><Form action={route} className="customer-search">
        {table&&<input type="hidden" name="view" value="table"/>}
        <label className="admin-field">Search by name, phone, sale or product
          <input type="search" name="q" defaultValue={search} maxLength={120} placeholder="Name, phone, sale or product"/>
        </label>
        <div className="customer-filter-grid">
          <label className="admin-field">Model<select name="model" defaultValue={model}>
            <option value="">All models</option>
            {models.map((value) => <option key={value}>{value}</option>)}
          </select></label>
          <label className="admin-field">Brand<select name="brand" defaultValue={brand}>
            <option value="">All brands</option>
            {brands.map((value) => <option key={value}>{value}</option>)}
          </select></label>
          <label className="admin-field">Store<select name="store" defaultValue={store}>
            <option value="">All stores</option>
            {stores.map((value) => <option key={value} value={value}>{locationLabel(value)}</option>)}
          </select></label>
          <label className="admin-field">Product category<select name="category" defaultValue={category}>
            <option value="">All product categories</option>
            {categories.map((value) => <option key={value}>{value}</option>)}
          </select></label>
        </div>
        <div className="customer-search-actions">
          <button className="admin-primary" type="submit">Search</button>
          <Link href={href(1,undefined,table?"":"table")}>{table?"Card view":"Table view"}</Link>
          {Object.values(filters).some(Boolean) && <Link href={route}>Clear filters</Link>}
        </div>
      </Form></Fragment>
      <p className="customer-directory-count">{matching.length} {matching.length === 1 ? "customer" : "customers"}</p>
      {visible.length > 0 ? table?<div className="admin-stock-table"><WorkspaceTable columnFilters>
        <thead><tr>{["Customer ID","Customer","Phone","Email","Location","Purchases"].map((label)=><th scope="col" key={label}>{label}</th>)}</tr></thead>
        <tbody>{visible.map((customer)=><tr key={customer.key}>
          <td>{customerNumbers.get(customer.key.replace(/^customer-/,""))||missing}</td>
          <th scope="row"><Link href={href(page,customer.key)}>{customer.name||"Unnamed customer"}</Link></th>
          <td>{customer.phone||missing}</td><td>{customer.email||missing}</td><td>{customerLocation(customer)||missing}</td><td>{customer.purchases.length}</td>
        </tr>)}</tbody>
      </WorkspaceTable></div>:<ul className="customer-index">
        {visible.map((customer) => <li key={customer.key}>
          <Link href={href(page,customer.key)}>
            <span><strong>{customer.name || "Unnamed customer"}</strong><small>{customer.phone || customer.email || customer.location || missing}</small></span>
            <span className="customer-purchase-count">{customer.purchases.length}</span>
          </Link>
        </li>)}
      </ul> : <p>No customers match these filters.</p>}
      {pages > 1 && <nav className="customer-pages" aria-label="Customer pages">
        {page > 1 && <Link href={href(page - 1)}>Previous</Link>}
        <span>{page} / {pages}</span>
        {page < pages && <Link href={href(page + 1)}>Next</Link>}
      </nav>}
    </section>
  </main>;
}
