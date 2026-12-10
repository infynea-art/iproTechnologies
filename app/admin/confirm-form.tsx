"use client";

import type { ComponentProps, FormEvent } from "react";

export function confirmAdminAction(message: string) {
  const deleting = /^delete\b/i.test(message);
  return window.confirm(deleting
    ? `This action permanently deletes the record and cannot be undone. Are you sure you want to ${message}?`
    : `Are you sure you want to ${message}?`);
}

export function ConfirmForm({ confirmation, children, ...props }: Omit<ComponentProps<"form">, "onSubmit"> & {
  confirmation: string;
}) {
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const message = submitter instanceof HTMLElement ? submitter.dataset.confirmAction ?? confirmation : confirmation;
    const confirmationField = event.currentTarget.elements.namedItem("confirmPermanentDelete");
    if (confirmationField instanceof HTMLInputElement) confirmationField.value = "";
    if (!confirmAdminAction(message)) {
      event.preventDefault();
    } else if (/^delete\b/i.test(message) && confirmationField instanceof HTMLInputElement) {
      confirmationField.value = "confirmed";
    }
  }

  return <form {...props} onSubmit={onSubmit}><input type="hidden" name="confirmPermanentDelete" />{children}</form>;
}
