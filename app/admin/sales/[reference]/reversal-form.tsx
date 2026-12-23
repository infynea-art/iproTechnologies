"use client";

import { useActionState } from "react";
import { ConfirmForm } from "@/app/admin/confirm-form";
import { reverseSale } from "./actions";

export function ReversalForm({id,mode,version,refundNeeded,installedParts}: {
  id:number;mode:"draft"|"deleted";version:string;refundNeeded:boolean;installedParts:boolean;
}) {
  const [result,submit,pending] = useActionState(reverseSale,{});
  const deleting = mode === "deleted" && !refundNeeded;
  return <ConfirmForm action={submit} className="sale-reversal-form" confirmation={
    mode === "draft" ? "move this sale to draft and restore its stock" : deleting ? "delete this sale and restore its stock" : "reverse this sale and record the confirmed refunds"
  }>
    <input type="hidden" name="sale" value={id}/>
    <input type="hidden" name="mode" value={mode}/>
    <input type="hidden" name="version" value={version}/>
    {refundNeeded && <>
      <label className="admin-field">Refund reference<input name="refundReference" maxLength={150}/></label>
      <label className="admin-check"><input type="checkbox" name="refundsPaid" value="yes" required/> I confirm these refunds have been paid from the accounts shown.</label>
    </>}
    {installedParts&&<label className="admin-check"><input type="checkbox" name="partsRemoved" value="yes" required/> The devices were restored to their original RAM and SSD configurations, and newly installed parts were returned to stock.</label>}
    <label className="admin-field">Reason<textarea name="reason" maxLength={500} required/></label>
    {result.error && <p role="alert">{result.error}</p>}
    <button className="admin-primary" disabled={pending}>{pending ? "Processing…" : mode === "draft" ? "Confirm move to draft" : deleting ? "Delete sale" : "Reverse sale"}</button>
  </ConfirmForm>;
}
