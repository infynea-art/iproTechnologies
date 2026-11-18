import Link from "next/link";
import Image from "next/image";
import { connection } from "next/server";
import { Suspense } from "react";
import { canManageAdmins, currentStaff, hasPermission, permissions, type Permission } from "@/lib/staff-access";
import { inventoryCategories, listInventory, locations, type Listing } from "@/lib/inventory";
import { staffDb } from "@/lib/staff-db.mjs";
import type { Product } from "@/lib/products";
import { ActionForm, Submit } from "./action-form";
import { createListing, editMedia, saveAdmin, saveListing, signIn, signOut, updateMedia } from "./actions";

import { componentType } from "@/lib/stock-family";
import type { MasterQuery } from "./master-inventory";
import { StockPanel, StockWorkspace } from "./stock-workspace";

type Query = Promise<MasterQuery & { listing?: string; q?: string; view?: string; brand?: string; model?: string; section?: string; group?: string }>;

export function StaffWorkspace({ searchParams }: { searchParams: Query }) {
  return (
    <main className="staff-page">
      <header className="staff-header">
        <div className="content-width">
          <Link href="/"><Image src="/ipro-technologies-logo.webp" alt="iPro Technologies storefront" width={132} height={55} unoptimized /></Link>
          <Link href="/" className="button button-outline">View storefront</Link>
        </div>
      </header>
      <Suspense fallback={<p className="content-width staff-loading">Loading staff workspace…</p>}>
        <StaffContent searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function StaffContent({ searchParams }: { searchParams: Query }) {
  await connection();
  const staff = await currentStaff();
  if (!staff) {
    return (
      <section className="staff-card staff-signin">
        <h1>Admin login</h1>
        <ActionForm action={signIn}>
          <label>Email address<input name="email" type="email" autoComplete="username" maxLength={254} required /></label>
          <label>Password<input name="password" type="password" autoComplete="current-password" required maxLength={128} /></label>
          <Submit>Sign in</Submit>
        </ActionForm>
      </section>
    );
  }

  const { listing, q, view, brand, model, section, group, ...masterQuery } = await searchParams;
  const can = (permission: Permission) => hasPermission(staff, permission);
  const items = listInventory();
  const term = typeof q === "string" ? q.slice(0, 200) : "";
  const filtered = items.filter(({ product }) => `${product.brand} ${product.model} ${product.category} ${product.id}`.toLowerCase().includes(term.trim().toLowerCase()));
  const selected = items.find(({ product }) => product.id === listing);
  const managesAdmins = canManageAdmins(staff);
  const accessView = managesAdmins && view === "access";
  const stockView = can("stock") && view === "stock";
  const fullWidth = stockView && section === "all-details";

  return (
    <div className={`content-width staff-workspace${fullWidth ? " staff-workspace-full" : ""}`}>
      <div className="staff-title">
        <div><h1>Admin workspace</h1><p className="muted">{staff.email}</p></div>
        <form action={signOut}><button type="submit" className="button button-outline">Sign out</button></form>
      </div>
      <nav aria-label="Staff navigation" className="staff-actions">
        <Link className={`button ${accessView || stockView ? "button-outline" : "button-primary"}`} href="/admin">Inventory</Link>
        {can("stock") && <Link className={`button ${stockView ? "button-primary" : "button-outline"}`} href="/admin?view=stock">Stock</Link>}
        {managesAdmins && <Link className={`button ${accessView ? "button-primary" : "button-outline"}`} href="/admin?view=access">Admin access</Link>}
      </nav>
      {accessView ? <AccessPanel /> : stockView ? <StockWorkspace items={items} brand={brand} model={model} section={section} group={group} masterQuery={masterQuery} /> : (
        <>
          <div className="staff-totals">
            <div className="staff-card"><span>Listings</span><strong>{items.length}</strong></div>
            <div className="staff-card"><span>Published</span><strong>{items.filter((item) => item.published).length}</strong></div>
            <div className="staff-card"><span>Units on hand</span><strong>{items.reduce((total, item) => total + item.product.qty, 0)}</strong></div>
          </div>

          {selected ? (
            <ListingEditor key={selected.product.id} listing={selected} can={can} />
          ) : view === "new" && can("create") ? (
            <section className="staff-card">
              <h2>New draft listing</h2>
              <ActionForm action={createListing}><ListingFields /><Submit>Create draft</Submit></ActionForm>
            </section>
          ) : (
            <section className="staff-card">
              <div className="staff-title">
                <h2>Stock by location</h2>
                {can("create") && <Link href="/admin?view=new" className="button button-primary">New listing</Link>}
              </div>
              <form action="/admin" className="staff-search">
                <label>Find a listing<input type="search" name="q" defaultValue={term} placeholder="Brand, model or listing ID" /></label>
                <button type="submit" className="button button-outline">Search</button>
              </form>
              <div className="staff-table-wrap" tabIndex={0} role="region" aria-label="Inventory table">
                <table>
                  <thead><tr><th scope="col">Product</th><th scope="col">Status</th><th scope="col">Offer price</th>{locations.map((item) => <th scope="col" key={item}>{item}</th>)}<th scope="col">Total</th></tr></thead>
                  <tbody>
                    {filtered.map(({ product, published, balances }) => (
                      <tr key={product.id}>
                        <th scope="row"><Link href={`/admin?listing=${product.id}`}>{product.brand} {product.model}</Link></th>
                        <td>{published ? "Published" : "Draft"}</td><td>{product.price}</td>
                        {locations.map((item) => <td key={item}>{balances[item]}</td>)}
                        <td>{product.qty}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!filtered.length && <p>No matching listings.</p>}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}

const detailLabels = [
  "Series", "Model", "Category", "Processor brand", "Processor", "RAM", "RAM upgrade option", "SSD",
  "Screen size", "Resolution", "Touch / non touch", "Keyboard backlight", "Graphics", "Ports", "Wi-Fi",
  "Panel type", "Refresh rate", "Type-C", "Power delivery", "Brightness", "Colour", "Stand type",
];
const managedDetails = new Set(["Brand", "Condition", "Qty", "Offer price"]);

function ListingFields({ product }: { product?: Product }) {
  const component = product && componentType(product);
  const details = product?.details.filter(({ label }) => !managedDetails.has(label) && (!component || label !== "Category")) ?? [];
  const fields = Array.from(new Set([...detailLabels, ...details.map(({ label }) => label)]));
  return (
    <>
      <div className="staff-fields">
        <label>Category<select name="category" defaultValue={component?.toLowerCase() ?? product?.category ?? "laptops"}>{Object.entries(inventoryCategories).map(([id, name]) => <option key={id} value={id}>{name}</option>)}<option value="ram">RAM component</option><option value="ssd">SSD component</option></select></label>
        <label>Brand<input name="brand" defaultValue={product?.brand} maxLength={180} required /></label>
        <label>Listing model<input name="model" defaultValue={product?.model} maxLength={180} required /></label>
        <label>Condition<select name="condition" defaultValue={product?.condition ?? ""}>{["", "Excellent", "Good", "Fair", "Service", "Faulty", "For Circle"].map((condition) => <option key={condition} value={condition}>{condition || "Unspecified"}</option>)}</select></label>
      </div>
      <label>Summary<textarea name="summary" rows={2} maxLength={500} defaultValue={product?.summary} /></label>
      <fieldset>
        <legend>Specifications</legend>
        <div className="staff-fields">
          {fields.map((label) => <label key={label}>{label}<input name={`spec:${label}`} defaultValue={details.find((row) => row.label === label)?.value} maxLength={500} /></label>)}
        </div>
      </fieldset>
      <label>Additional specifications<textarea name="specifications" rows={3} maxLength={10000} placeholder="One per line, e.g. Battery health = 85%" /></label>
    </>
  );
}

function ListingEditor({ listing, can }: { listing: Listing; can: (permission: Permission) => boolean }) {
  const { product, version, published } = listing;
  const options = product.options;
  return (
    <div className="staff-editor">
      <section className="staff-card">
        <Link href="/admin">← Stock by location</Link>
        <div className="staff-title"><h2>{product.brand} {product.model}</h2><span className="staff-state">{published ? "Published" : "Draft"}</span></div>
        <p className="muted">{product.id} · {product.price} · {product.qty} units</p>
        {can("publish") && (
          <ActionForm action={saveListing.bind(null, product.id, "publish")}>
            <input type="hidden" name="version" value={version} />
            <input type="hidden" name="published" value={published ? "no" : "yes"} />
            <Submit>{published ? "Unpublish listing" : "Publish listing"}</Submit>
          </ActionForm>
        )}
      </section>
      <section className="staff-card">
        <h2>Listing details</h2>
        {can("details") ? (
          <ActionForm action={saveListing.bind(null, product.id, "details")}>
            <input type="hidden" name="version" value={version} />
            <ListingFields product={product} />
            <Submit>Save details</Submit>
          </ActionForm>
        ) : (
          <dl className="specs full-specs">{product.details.map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        )}
      </section>
      {can("prices") && (
        <section className="staff-card">
          <h2>Prices and upgrades</h2>
          <ActionForm action={saveListing.bind(null, product.id, "prices")}>
            <input type="hidden" name="version" value={version} />
            <label>Offer price (₹)<input name="offer price" type="number" min="1" max="10000000" defaultValue={product.price.replace(/\D/g, "")} required /></label>
            {(["RAM", "SSD"] as const).map((part) => (
              <label key={part}>{part} upgrades
                <textarea name={`${part} upgrades`} rows={3} maxLength={6000} placeholder="Capacity | Extra price, one per line" defaultValue={options?.upgrades?.[part === "RAM" ? "ram" : "ssd"]?.map((item) => `${item.capacity} | ${item.extraPrice}`).join("\n")} />
              </label>
            ))}
            <label>Advance checkout links
              <textarea name="checkout links" rows={3} maxLength={6000} placeholder="RAM | SSD | Advance amount | HTTPS checkout URL" defaultValue={options?.advanceCheckouts?.map((item) => `${item.ram ?? ""} | ${item.ssd ?? ""} | ${item.amount} | ${item.url}`).join("\n")} />
            </label>
            <p className="muted">Use one checkout link per line. Leave a RAM or SSD value blank for the included part.</p>
            <Submit>Save prices</Submit>
          </ActionForm>
        </section>
      )}
      {can("stock") && <StockPanel listings={[listing]} />}
      {can("media") && <MediaPanel product={product} />}
    </div>
  );
}

function MediaPanel({ product }: { product: Product }) {
  const photos = product.options?.photos ?? [];
  const video = product.options?.video;
  return (
    <section className="staff-card">
      <h2>Photos and video</h2>
      <ActionForm action={updateMedia.bind(null, product.id)}>
        <div className="staff-fields">
          <label>Media type<select name="media"><option value="photo">Product photo</option><option value="video">Product video</option></select></label>
          <label>File<input name="file" type="file" accept="image/jpeg,image/png,image/webp,video/mp4" required /></label>
          <label>Photo description<input name="photo description" maxLength={180} /></label>
        </div>
        <p className="muted">Upload up to 12 photos (JPG, PNG or WebP, 8 MB each) and one MP4 video (20 MB).</p>
        <Submit>Upload media</Submit>
      </ActionForm>
      <div className="staff-media">
        {photos.map((photo, index) => (
          <ActionForm key={photo.src} className="staff-form staff-media-item" action={editMedia.bind(null, product.id)}>
            <Image src={photo.src} alt={photo.alt} width={144} height={108} unoptimized />
            <input type="hidden" name="media source" value={photo.src} />
            {index === 0 ? <span>Main photo</span> : <button type="submit" name="media action" value="cover" className="button button-outline">Make main photo</button>}
            <button type="submit" name="media action" value="remove" className="button button-outline">Remove photo</button>
          </ActionForm>
        ))}
        {video && (
          <ActionForm className="staff-form staff-media-item" action={editMedia.bind(null, product.id)}>
            <video src={video.src} aria-label="Product video" controls preload="none" />
            <input type="hidden" name="media source" value={video.src} />
            <button type="submit" name="media action" value="remove" className="button button-outline">Remove video</button>
          </ActionForm>
        )}
      </div>
    </section>
  );
}

function AccessPanel() {
  const admins = staffDb().prepare("SELECT id, email, permissions, enabled FROM staff WHERE role = 'admin' ORDER BY email").all() as
    { id: number; email: string; permissions: string; enabled: number }[];
  return (
    <div className="staff-editor">
      <section className="staff-card">
        <h2>Create an admin account</h2>
        <ActionForm action={saveAdmin.bind(null, null)}><AdminFields /><Submit>Create admin</Submit></ActionForm>
      </section>
      {admins.map((admin) => (
        <section key={admin.id} className="staff-card">
          <h2>{admin.email}</h2>
          <ActionForm action={saveAdmin.bind(null, admin.id)}><AdminFields admin={admin} /><Submit>Save access</Submit></ActionForm>
        </section>
      ))}
    </div>
  );
}

function AdminFields({ admin }: { admin?: { email: string; permissions: string; enabled: number } }) {
  const access: string[] = admin ? JSON.parse(admin.permissions) : [];
  return (
    <>
      <div className="staff-fields">
        <label>Email address<input name="email" type="email" autoComplete="off" defaultValue={admin?.email} maxLength={254} required /></label>
        <label>{admin ? "New password (optional)" : "Password"}<input name="password" type="password" autoComplete="new-password" minLength={12} maxLength={128} required={!admin} /></label>
      </div>
      <label className="staff-check"><input type="checkbox" name="enabled" value="yes" defaultChecked={admin ? Boolean(admin.enabled) : true} /> Account enabled</label>
      <fieldset>
        <legend>Allowed actions</legend>
        {Object.entries(permissions).map(([id, label]) => <label className="staff-check" key={id}><input type="checkbox" name="permissions" value={id} defaultChecked={access.includes(id)} /> {label}</label>)}
      </fieldset>
    </>
  );
}
