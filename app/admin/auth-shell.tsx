import Image from "next/image";
import type { ReactNode } from "react";

export function AuthShell({ children }: { children: ReactNode }) {
  return (
    <main className="admin-auth">
      <aside className="admin-brand">
        <Image src="/ipro-technologies-3d-logo.webp" alt="iPro Technologies" width={600} height={249} priority />
        <div>
          <p className="admin-wordmark">iPro Workspace</p>
          <p>Manage inventory. Simplify operations. Grow your business.</p>
        </div>
      </aside>
      <section className="admin-auth-form">{children}</section>
    </main>
  );
}
