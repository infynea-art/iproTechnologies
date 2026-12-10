"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { createWorkspaceOwner, signInWorkspace, signOutWorkspace } from "@/lib/admin-workspace.mjs";

const cookieName = "ipro_workspace";
const field = (form: FormData, key: string) => String(form.get(key) ?? "");

export async function setupOwner(form: FormData) {
  const details = {
    name: field(form, "name").trim(),
    email: field(form, "email").trim().toLowerCase(),
    mobile: field(form, "mobile").trim(),
    password: field(form, "password"),
    business: field(form, "business").trim(),
    location: field(form, "location"),
    code: field(form, "code"),
  };
  if (
    !details.name || details.name.length > 100 || !details.business || details.business.length > 120 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(details.email) || details.email.length > 254 ||
    !/^\+?[\d ()-]{10,20}$/.test(details.mobile) || details.mobile.replace(/\D/g, "").length < 10 ||
    details.password.length < 12 || details.password.length > 128 || details.code.length > 512
  ) redirect("/admin/setup?error=validation");

  if (!await createWorkspaceOwner(details)) redirect("/admin/setup?error=setup");
  redirect("/admin/login?created=1");
}

export async function login(form: FormData) {
  const email = field(form, "email").trim().toLowerCase();
  const password = field(form, "password");
  const remember = form.get("remember") === "on";
  const session = email.length <= 254 && password.length <= 128 && email && password
    ? await signInWorkspace(email, password, remember,field(form,"otp").trim().slice(0,7))
    : null;
  if (!session) redirect("/admin/login?error=credentials");

  const requestHeaders = await headers();
  const secure = process.env.NODE_ENV === "production" || requestHeaders.get("x-forwarded-proto") === "https";
  (await cookies()).set(cookieName, session.token, {
    httpOnly: true,
    secure,
    sameSite: "lax",
    path: "/admin",
    maxAge: remember ? session.maxAge : undefined,
  });
  redirect("/admin");
}

export async function logout(form: FormData) {
  const jar = await cookies();
  signOutWorkspace(jar.get(cookieName)?.value ?? "", form.get("device") === "all");
  jar.set(cookieName, "", { path: "/admin", httpOnly: true, sameSite: "lax", maxAge: 0 });
  redirect("/admin/login");
}
