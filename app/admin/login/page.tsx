import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { workspaceReady } from "@/lib/admin-workspace.mjs";
import { login } from "../actions";
import { AuthShell } from "../auth-shell";
import { PasswordField } from "../password-field";

export default function LoginPage(props: PageProps<"/admin/login">) {
  return <AuthShell><Suspense fallback={<p role="status">Loading workspace…</p>}>
    <LoginContent {...props} />
  </Suspense></AuthShell>;
}

async function LoginContent({ searchParams }: PageProps<"/admin/login">) {
  await connection();
  const { error, created } = await searchParams;
  return (
    <>
      <h1>Welcome Back</h1>
      <p>Sign in to your workspace.</p>
      {created === "1" && <p role="status">Owner account created. Sign in to continue.</p>}
      {error === "credentials" && <p role="alert">Sign-in failed. Check your credentials and try again in a few minutes.</p>}
      <form action={login}>
        <label className="admin-field">Email address<input type="email" name="email" autoComplete="username" required maxLength={254} /></label>
        <PasswordField />
        <label className="admin-field">Authenticator code (if enabled)<input name="otp" type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={6} pattern="[0-9]{6}"/></label>
        <label className="admin-check"><input type="checkbox" name="remember" />Remember me</label>
        <button className="admin-primary">Sign in</button>
      </form>
      {!workspaceReady() && <Link href="/admin/setup">Set up the owner account</Link>}
    </>
  );
}
