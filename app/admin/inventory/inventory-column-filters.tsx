"use client";

import { Fragment, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useTableColumns } from "../use-table-columns";
import { useRouter } from "next/navigation";

type Column = { field: string; label: string };
type SortableColumn = Column & { ascendingHref: string; descendingHref: string };
type Row = { key: string; values: Record<string, string>; content: ReactNode };
type Draft = { column: Column; direction: string; excluded: string[] };

const compare = new Intl.Collator("en", { numeric: true, sensitivity: "base" }).compare;

function positionColumnMenu(menu: HTMLDialogElement, button: HTMLButtonElement) {
  const anchor = button.getBoundingClientRect();
  const padding = 8;
  const gap = 4;
  const below = window.innerHeight - anchor.bottom - gap - padding;
  const above = anchor.top - gap - padding;
  const openBelow = below >= 360 || below >= above;
  const width = menu.offsetWidth;
  menu.style.left = `${Math.max(padding, Math.min(anchor.left, window.innerWidth - width - padding))}px`;
  menu.style.top = openBelow ? `${Math.max(padding, anchor.bottom + gap)}px` : "auto";
  menu.style.bottom = openBelow ? "auto" : `${Math.max(padding, window.innerHeight - anchor.top + gap)}px`;
  menu.style.maxHeight = `${Math.max(0, openBelow ? below : above)}px`;
}

export function useColumnFilters(values: Record<string, string>[], sort: string | undefined,
  onSort: (field: string, direction: string) => void, {enabled=true,onApply}: {enabled?:boolean;onApply?:()=>void}={}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [excluded, setExcluded] = useState<Record<string, string[]>>({});
  const [draft, setDraft] = useState<Draft>();
  const [valueSearch,setValueSearch]=useState("");
  useEffect(() => {
    if(!enabled)return;
    function reposition() {
      if (dialog.current?.open && trigger.current) positionColumnMenu(dialog.current, trigger.current);
    }
    window.addEventListener("resize", reposition);
    window.addEventListener("scroll", reposition, true);
    return () => {
      window.removeEventListener("resize", reposition);
      window.removeEventListener("scroll", reposition, true);
    };
  }, [enabled]);
  const active = Object.values(excluded).some((items) => items.length);
  const currentDirection = (field: string) => sort === field + "-asc" ? "asc" : sort === field + "-desc" ? "desc" : "";
  const options = draft ? [...new Set(values.map((row) => row[draft.column.field]))].sort(compare) : [];
  const matches = (row: Record<string, string>) =>
    Object.entries(excluded).every(([field, items]) => !items.includes(row[field]));
  function button(column: Column) {
    const direction = currentDirection(column.field);
    const filtered = Boolean(excluded[column.field]?.length);
    return <button type="button" className="inventory-column-sort" aria-haspopup="dialog"
      data-filtered={filtered || undefined}
      aria-label={`${column.label} options${direction ? direction === "asc" ? ", sorted ascending" : ", sorted descending" : ""}${filtered ? ", filtered" : ""}`}
      onClick={(event) => {
        const menu = dialog.current;
        if (!menu) return;
        trigger.current = event.currentTarget;
        setValueSearch("");
        setDraft({ column, direction, excluded: excluded[column.field] ?? [] });
        menu.showModal();
        positionColumnMenu(menu, event.currentTarget);
      }}>
      <span>{column.label}</span><span aria-hidden="true">{direction === "asc" ? "↑" : direction === "desc" ? "↓" : "▾"}</span>
    </button>;
  }

  return { active, matches, button, clear: () => setExcluded({}), menu:
    <dialog ref={dialog} className="inventory-column-dialog" aria-label={draft ? `${draft.column.label} options` : "Column options"}
      onClick={(event) => {
        if (event.target !== event.currentTarget) return;
        const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect();
        if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) {
          event.currentTarget.close();
        }
      }}>
      {draft && <form onSubmit={(event) => {
        event.preventDefault();
        setExcluded((previous) => ({ ...previous, [draft.column.field]: draft.excluded }));
        dialog.current?.close();
        onApply?.();
        if (draft.direction && draft.direction !== currentDirection(draft.column.field)) onSort(draft.column.field, draft.direction);
      }}>
        <h2>{draft.column.label}</h2>
        <label className="admin-field">Sort order
          <select value={draft.direction} onChange={(event) => setDraft({ ...draft, direction: event.target.value })}>
            <option value="">Keep current order</option>
            <option value="asc">Low to high</option>
            <option value="desc">High to low</option>
          </select>
        </label>
        <fieldset>
          <legend>Show values</legend>
          <label className="admin-field">Find values<input value={valueSearch} onChange={(event)=>setValueSearch(event.target.value)}/></label>
          <div className="inventory-column-selection">
            <button type="button" onClick={() => setDraft({ ...draft, excluded: [] })}>Select all</button>
            <button type="button" onClick={() => setDraft({ ...draft, excluded: options })}>Deselect all</button>
          </div>
          <div className="inventory-column-values">
            {options.filter((value)=>value.toLowerCase().includes(valueSearch.trim().toLowerCase())).map((value) => <label key={value}>
              <input type="checkbox" checked={!draft.excluded.includes(value)} onChange={(event) => setDraft({
                ...draft,
                excluded: event.target.checked ? draft.excluded.filter((item) => item !== value) : [...draft.excluded, value],
              })}/>
              <span>{value}</span>
            </label>)}
          </div>
        </fieldset>
        <div className="inventory-actions">
          <button className="admin-primary" type="submit">Apply</button>
          <button type="button" onClick={() => dialog.current?.close()}>Cancel</button>
        </div>
      </form>}
    </dialog>
  };
}

export function InventoryColumnFilters({ columns, rows, sort, laptops = false }: {
  columns: SortableColumn[]; rows: Row[]; sort?: string; laptops?: boolean;
}) {
  const router = useRouter();
  const filters = useColumnFilters(rows.map(({ values }) => values), sort, (field, direction) => {
    const column = columns.find((item) => item.field === field);
    if (column) router.push(direction === "asc" ? column.ascendingHref : column.descendingHref, { scroll: false });
  });
  const [columnPreferences,setHidden]=useTableColumns("inventory:"+columns.map(({field})=>field).join("|"));
  const [search,setSearch]=useState("");
  const hidden=laptops?[]:columnPreferences;
  const shown=columns.filter((column)=>!hidden.includes(column.field));
  const query=laptops?"":search.trim().toLowerCase();
  const visibleRows=rows.filter(({values})=>filters.matches(values)&&(!query||shown.some(({field})=>values[field]?.toLowerCase().includes(query))));
  const attributes=Object.fromEntries(columns.flatMap(({field},index)=>hidden.includes(field)?[[`data-hide-column-${index+1}`,true]]:[]));

  return <>
    {(!laptops||filters.active) && <div className="workspace-table-tools">
      {!laptops && <>
      <label className="admin-field">Search table<input value={search} onChange={(event)=>setSearch(event.target.value)} placeholder="Search visible columns"/></label>
      <details><summary>Columns</summary><fieldset>
        <legend>Visible columns</legend>
        {columns.map(({field,label})=><label key={field}><input type="checkbox" checked={!hidden.includes(field)}
          disabled={shown.length===1&&!hidden.includes(field)} onChange={(event)=>setHidden(event.target.checked?hidden.filter((item)=>item!==field):[...hidden,field])}/>{label}</label>)}
        <button type="button" onClick={()=>setHidden([])}>Show all columns</button>
      </fieldset></details>
      </>}
      {(filters.active||query)&&<><span role="status">{visibleRows.length} rows shown</span>
        <button type="button" onClick={()=>{filters.clear();setSearch("");}}>Clear table filters</button></>}
    </div>}
    <div className={laptops ? "inventory-available-groups inventory-laptop-groups" : "inventory-available-groups inventory-product-groups"}
      {...attributes} style={hidden.length?{"--visible-stock-columns":shown.length} as CSSProperties:undefined}>
      <div className={laptops ? "inventory-group-columns" : "inventory-group-columns inventory-product-columns"}>
        {columns.map((column) => <Fragment key={column.field}>{filters.button(column)}</Fragment>)}
      </div>
      {visibleRows.map(({ key, content }) => <Fragment key={key}>{content}</Fragment>)}
      {!visibleRows.length && <p>No rows match these column filters.</p>}
    </div>
    {filters.menu}
  </>;
}
