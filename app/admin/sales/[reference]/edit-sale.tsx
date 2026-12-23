"use client";

import { useUnsavedEntry } from "@/app/admin/unsaved-entry";

import { WorkspaceTable } from "@/app/admin/workspace-table";
import { DateInput } from "@/app/components/date-input";
import { displayDate } from "@/lib/date-format";
import { ConfirmForm } from "@/app/admin/confirm-form";
import { useActionState, useState } from "react";
import { editConfirmedSale } from "./actions";
import { ReasonSelect } from "./reason-select";

export const saleEditLabels = {
  date: "Sale date", salesperson: "Salesperson", name: "Customer name", phone: "Contact number", location: "Customer location",
  email: "Email", reference: "Customer reference", bargaining: "Bargaining category", remarks: "Overall remarks",
  expectedDate: "Payment date", outstandingReason: "Delay reason",
};

type SaleDetails = Record<keyof typeof saleEditLabels, string>;

export function EditSale({ id, version, original, categories, references, hasOutstanding }: {
  id: number; version: number; original: SaleDetails; categories: string[]; references: string[]; hasOutstanding: boolean;
}) {
  const [draft, setDraft] = useState(original);
  const markUnsaved=useUnsavedEntry();
  const [result, save, pending] = useActionState(editConfirmedSale,{});
  const fields = (Object.keys(saleEditLabels) as (keyof SaleDetails)[])
    .filter((key) => key !== "email" && (hasOutstanding || (key !== "expectedDate" && key !== "outstandingReason")));
  const needsDelayReason = Boolean(draft.expectedDate && draft.expectedDate !== draft.date);
  const visibleFields = fields.filter((key) => key !== "outstandingReason" || needsDelayReason);
  const changes = visibleFields.filter((key) => draft[key].trim() !== original[key]);
  const formatField = (key: keyof SaleDetails, value: string) => (key === "date" || key === "expectedDate" ? displayDate(value) : value) || "—";
  const setField = (key: keyof SaleDetails, value: string) => {
    markUnsaved();
    setDraft((current) => ({ ...current, [key]: value }));
  };

  return <ConfirmForm onChange={markUnsaved} id="edit-sale-form" action={save} confirmation="save these changes to the sale">
      <input type="hidden" name="sale" value={id} />
      <input type="hidden" name="version" value={version} />
      <div className="admin-stock-fields">
        {visibleFields.map((key) => key === "date" || key === "expectedDate"
          ? <DateInput key={key} className="admin-field" label={saleEditLabels[key]} name={key} value={draft[key]} required
              min={key === "expectedDate" ? draft.date : undefined} onDateChange={(date) => setField(key,date)} />
          : <label className="admin-field" key={key}>{saleEditLabels[key]}
          {key === "bargaining" ? <select name={key} value={draft[key]} onChange={(event) => setField(key,event.target.value)}>
            <option value="">None</option>{categories.map((category) => <option key={category}>{category}</option>)}
          </select> : key === "remarks" ? <textarea name={key} maxLength={2000} value={draft[key]} onChange={(event) => setField(key,event.target.value)} />
            : <input name={key} type={key === "phone" ? "tel" : "text"}
              value={draft[key]} required={key === "name" || key === "salesperson" || (key === "outstandingReason" && (draft.expectedDate !== original.expectedDate || draft.date !== original.date))} list={key === "reference" ? "edit-sale-references" : undefined}
              pattern={key === "phone" && draft.phone !== original.phone ? "[0-9]{10}" : undefined} inputMode={key === "phone" ? "numeric" : undefined}
              maxLength={key === "phone" ? 10 : key === "reference" ? 100 : key === "outstandingReason" ? 500 : 150}
              onChange={(event) => setField(key,event.target.value)} />}
        </label>)}
        <datalist id="edit-sale-references">{references.map((reference) => <option key={reference} value={reference} />)}</datalist>
      </div>
      {changes.length > 0 && <div className="admin-stock-table">
        <WorkspaceTable>
          <thead><tr><th scope="col">Field</th><th scope="col">Previous value</th><th scope="col">Corrected value</th></tr></thead>
          <tbody>{changes.map((key) => <tr key={key}><td>{saleEditLabels[key]}</td><td>{formatField(key,original[key])}</td><td>{formatField(key,draft[key])}</td></tr>)}</tbody>
        </WorkspaceTable>
      </div>}
      <ReasonSelect action="saleEdit" />
      {result.error && <p role="alert">{result.error}</p>}
      <div className="admin-pagination">
        <button type="button" className="admin-sale-secondary" disabled={pending} onClick={() => setDraft(original)}>Reset changes</button>
        <button className="admin-primary" disabled={pending || !changes.length}>{pending ? "Saving…" : "Save correction"}</button>
      </div>
  </ConfirmForm>;
}
