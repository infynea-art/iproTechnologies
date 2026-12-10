"use client";

import { useActionState, useRef, useState } from "react";
import { StoreIcon } from "../../../store-icon";
import { confirmAdminAction } from "@/app/admin/confirm-form";
import { saveCategory } from "./actions";

const types = [
  ["text", "Text"], ["number", "Number"], ["select", "Dropdown"], ["boolean", "Yes / No"], ["multiple", "Multiple selection"],
];

export type FieldDefinition = { label: string; type: string; required: boolean; options: string[] };
export type FieldLayout = { hidden: string[]; fields: FieldDefinition[] };
type StandardField = { label: string; required: boolean };

export function CategoryDrawer({ category, layout, standard = [] }: {
  category?: string; layout?: FieldLayout; standard?: StandardField[];
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [fields, setFields] = useState(() => (layout?.fields ?? []).map((field, index) => ({ ...field, id: index })));
  const [hidden, setHidden] = useState(layout?.hidden ?? []);
  const nextId = useRef(fields.length);
  const [result, save, pending] = useActionState(saveCategory, {});
  function updateField(id: number, change: Partial<FieldDefinition>) {
    setFields((current) => current.map((field) => field.id === id ? { ...field, ...change } : field));
  }

  const title = category ? `Edit ${category} fields` : "New category";

  return <>
    <button type="button" className="admin-settings-action" aria-label={category ? `Edit ${category} fields` : undefined} onClick={() => dialog.current?.showModal()}>
      <StoreIcon name={category ? "settings" : "box"} />{category ? "Edit Fields" : "New Category"}
    </button>
    <dialog ref={dialog} className="admin-category-drawer" aria-label={title}>
      <div className="admin-category-heading">
        <h2>{title}</h2>
        <button type="button" onClick={() => dialog.current?.close()}>Close</button>
      </div>
      <form action={save} onSubmit={(event) => {
        if (category && !confirmAdminAction(`save changes to the ${category} fields`)) event.preventDefault();
      }}>
        {category ? <input type="hidden" name="editCategory" value={category} /> : <>
          <label className="admin-field">Category name<input name="name" maxLength={50} required /></label>
          <label className="admin-field">Description<textarea name="description" maxLength={300} /></label>
          <label className="admin-field">Icon<select name="icon"><option value="box">Box</option><option value="monitor">Monitor</option><option value="memory">Memory</option><option value="specs">Processor</option></select></label>
          <p>Product ID and quantity tracking</p>
          <label className="admin-field">Available conditions<input name="conditions" placeholder="Good, Fair, Service" required /></label>
        </>}
        {standard.length > 0 && <fieldset>
          <legend>Standard fields</legend>
          <ul>{standard.map(({ label, required }) => {
            const removed = hidden.includes(label);
            return <li key={label} className="admin-standard-field">
              <span>{label}</span>
              {required ? <small>Required</small> : <button type="button" aria-label={`${removed ? "Restore" : "Remove"} ${label}`} onClick={() => {
                setHidden((current) => removed ? current.filter((value) => value !== label) : [...current, label]);
              }}>{removed ? "Restore" : "Remove"}</button>}
              {removed && <input type="hidden" name="hiddenField" value={label} />}
            </li>;
          })}</ul>
        </fieldset>}
        <fieldset>
          <legend>{standard.length ? "Additional fields" : "Specification fields"}</legend>
          {fields.map((field, index) => <div key={field.id} className="admin-category-spec">
            <label className="admin-field">Field name<input name="fieldName" value={field.label} onChange={(event) => updateField(field.id, { label: event.target.value })} maxLength={50} required /></label>
            <label className="admin-field">Input type<select name="fieldType" value={field.type} onChange={(event) => updateField(field.id, { type: event.target.value })}>{types.map(([value, name]) => <option key={value} value={value}>{name}</option>)}</select></label>
            <label className="admin-field">Dropdown choices<input name="fieldOptions" defaultValue={field.options.join(", ")} placeholder="Separate choices with commas" /></label>
            <label className="admin-check"><input type="checkbox" name="fieldRequired" value={index} checked={field.required} onChange={(event) => updateField(field.id, { required: event.target.checked })} />Required</label>
            <button type="button" onClick={() => setFields((current) => current.filter(({ id }) => id !== field.id))}>Remove field</button>
          </div>)}
          {fields.length < 12 && <button type="button" onClick={() => {
            const id = nextId.current++;
            setFields((current) => [...current, { id, label: "", type: "text", required: false, options: [] }]);
          }}>+ Add field</button>}
        </fieldset>
        {result.error && <p role="alert">{result.error}</p>}
        {(result.created || result.updated) && <p role="status">{result.created ? `${result.created} is now available in Stock IN.` : `${result.updated} fields saved.`}</p>}
        <button className="admin-primary" disabled={pending}>{pending ? "Saving…" : category ? "Save fields" : "Save category"}</button>
      </form>
    </dialog>
  </>;
}
