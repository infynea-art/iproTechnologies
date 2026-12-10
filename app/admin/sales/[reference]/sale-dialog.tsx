"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";

export function SaleDialog({label,title,children,danger=false,initiallyOpen=false}: {
  label:string;title:string;children:ReactNode;danger?:boolean;initiallyOpen?:boolean;
}) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    if (initiallyOpen && !dialog.current?.open) dialog.current?.showModal();
  },[initiallyOpen]);
  return <>
    <button type="button" data-danger={danger || undefined} onClick={() => dialog.current?.showModal()}>{label}</button>
    <dialog className="sale-workspace-dialog" ref={dialog} aria-labelledby={id}>
      <header>
        <h2 id={id}>{title}</h2>
        <button type="button" onClick={() => dialog.current?.close()}>Close</button>
      </header>
      {children}
    </dialog>
  </>;
}
