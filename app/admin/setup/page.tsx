import { Suspense } from "react";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { workspaceLocations, workspaceReady } from "@/lib/admin-workspace.mjs";
import { setupOwner } from "../actions";
import { AuthShell } from "../auth-shell";
import { PasswordField } from "../password-field";

export default function SetupPage(props: PageProps<"/admin/setup">) {
  return <AuthShell><Suspense fallback={<p role="status">Loading workspace…</p>}>
    <SetupContent {...props} />
  </Suspense></AuthShell>;
}

async function SetupContent({ searchParams }: PageProps<"/admin/setup">) {
  await connection();
  if (workspaceReady()) redirect("/admin/login");
  const { error } = await searchParams;
  const configured = (process.env.IPRO_ADMIN_SETUP_KEY?.length ?? 0) >= 32;

  return (
    <>
      <h1>Set up your workspace</h1>
      <p>Create the first owner account. The workspace uses INR, DD-MM-YYYY dates, and Asia/Kolkata time.</p>
      {error && <p role="alert">{error === "validation" ? "Check the required fields and use a password of at least 12 characters." : "Setup could not complete. Check the setup key or try again in a few minutes."}</p>}
      {configured ? (
        <form action={setupOwner}>
          <label className="admin-field">Full name<input name="name" autoComplete="name" required maxLength={100} /></label>
          <label className="admin-field">Email address<input name="email" type="email" autoComplete="email" required maxLength={254} /></label>
          <label className="admin-field">Mobile number<input name="mobile" type="tel" autoComplete="tel" required maxLength={20} /></label>
          <PasswordField setup />
          <label className="admin-field">Business name<input name="business" defaultValue="iPro Technologies" required maxLength={120} /></label>
          <label className="admin-field">Default location<select name="location">{workspaceLocations().map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</select></label>
          <label className="admin-field">Setup key<input name="code" type="password" autoComplete="off" required maxLength={512} /></label>
          <button className="admin-primary">Create owner account</button>
        </form>
      ) : <p>Set <code>IPRO_ADMIN_SETUP_KEY</code> on the server with a randomly generated value of at least 32 characters to enable setup.</p>}
    </>
  );
}
