import { ConfirmForm } from "@/app/admin/confirm-form";
import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { readAdminSession } from "@/app/admin/session";
import { billFields, billSettings } from "@/lib/bill-settings.mjs";
import { updateBillSettings } from "./actions";

const multiline = new Set(["address","notes","terms","taxNote","bankDetails"]);

export default function BillSettingsPage(props: PageProps<"/admin/administration/bill">) {
  return <Suspense fallback={<p className="admin-inventory" role="status">Loading workspace…</p>}>
    <SettingsContent {...props} />
  </Suspense>;
}

async function SettingsContent({ searchParams }: PageProps<"/admin/administration/bill">) {
  const owner = await readAdminSession();
  if (!owner) redirect("/admin/login");
  if (owner.role !== "Owner / Super Admin") notFound();
  const { result } = await searchParams;
  const settings = billSettings() as Record<string,string>;

  return <main className="admin-inventory">
    <h1>Bill of Supply Settings</h1>
    {result === "saved" && <p role="status">Bill settings saved.</p>}
    {result === "invalid" && <p role="alert">Check the email, document prefix, and field lengths.</p>}
    <ConfirmForm action={updateBillSettings} className="admin-card admin-stock-fields admin-bill-settings" confirmation="save these bill settings">
      {billFields.map(([field,label,maxLength]) => {
        const name = String(field);
        return <label className="admin-field" key={name}>{label}
          {multiline.has(name) ? <textarea name={name} defaultValue={settings[name]} maxLength={Number(maxLength)} rows={name === "terms" ? 5 : 3} />
            : <input name={name} type={name === "email" ? "email" : "text"} defaultValue={settings[name]} maxLength={Number(maxLength)}
              placeholder={name === "businessName" ? owner.business : undefined} />}
        </label>;
      })}
      <div className="admin-receipt-wide"><button className="admin-primary">Save bill settings</button></div>
    </ConfirmForm>
  </main>;
}
