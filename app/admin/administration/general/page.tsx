import { Suspense } from "react";
import Link from "next/link";
import { readAdminSession } from "@/app/admin/session";
import { notFound, redirect } from "next/navigation";
import { receiptSpecificationFields } from "@/lib/laptop-receipts.mjs";
import { quantityFields } from "@/lib/quantity-receipts.mjs";
import { customStockCategories, stockFieldLayouts } from "@/lib/stock-categories.mjs";
import { CategoryDrawer } from "./category-drawer";

export default function GeneralSettingsPage() {
  return <Suspense fallback={<p className="admin-inventory" role="status">Loading workspace…</p>}>
    <GeneralSettingsPageContent />
  </Suspense>;
}

async function GeneralSettingsPageContent() {
  const user = await readAdminSession();
  if (!user) redirect("/admin/login");
  if (user.role !== "Owner / Super Admin") notFound();
  const custom = customStockCategories();
  const layouts = stockFieldLayouts();
  const laptop = Object.entries(receiptSpecificationFields).map(([key, label]) => ({
    label, required: ["brand", "model", "variant"].includes(key),
  }));
  const categories = [
    { name: "Laptop", standard: laptop },
    ...Object.entries(quantityFields).map(([name, fields]) => ({
      name,
      standard: fields.map((label) => ({
        label,
        required: (name === "RAM" ? ["Capacity", "RAM Type", "Form Factor"]
          : name === "SSD" ? ["Capacity", "SSD Type", "Form Factor"] : ["Brand", "Model"]).includes(label),
      })),
    })),
    ...custom.map(({ name }) => ({ name, standard: [] })),
  ];

  return <main className="admin-inventory admin-general-settings">
    <p className="admin-settings-path">Administration</p>
    <h1>General Settings</h1>
    <nav className="admin-pagination" aria-label="General settings">
      <Link href="/admin/administration/payments">Payment Accounts</Link>
      <Link href="/admin/administration/bill">Bill of Supply Settings</Link>
    </nav>
    <section className="admin-card">
      <div className="admin-settings-heading">
        <h2>Stock IN categories and fields</h2>
        <CategoryDrawer />
      </div>
      <ul className="admin-settings-list">
        {categories.map(({ name, standard }) => {
          const definition = custom.find((item) => item.name === name);
          const layout = definition ? { fields: definition.fields, hidden: [] } : layouts[name];
          const fieldCount = standard.length - (layout?.hidden.length ?? 0) + (layout?.fields.length ?? 0);
          return <li key={name}>
            <div><strong>{name}</strong><p>{fieldCount} specification {fieldCount === 1 ? "field" : "fields"}</p></div>
            <CategoryDrawer key={JSON.stringify(layout ?? null)} category={name} layout={layout} standard={standard} />
          </li>;
        })}
      </ul>
    </section>
  </main>;
}
