"use client";

import { useActionState, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import type { ActionState } from "./actions";

export function ActionForm({ action, children, className }: {
  action: (state: ActionState, data: FormData) => Promise<ActionState>;
  children: ReactNode;
  className?: string;
}) {
  const [state, formAction] = useActionState(action, { message: "" });
  return (
    <form action={formAction} className={className ?? "staff-form"}>
      {children}
      {state.message && <p role={state.success ? "status" : "alert"} className={state.success ? "staff-success" : "staff-error"}>{state.message}</p>}
    </form>
  );
}

export function Submit({ children }: { children: ReactNode }) {
  const { pending } = useFormStatus();
  return <button type="submit" className="button button-primary" disabled={pending}>{pending ? "Please wait…" : children}</button>;
}
