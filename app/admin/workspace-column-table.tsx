"use client";

import { Fragment, useId, useState, type ReactNode } from "react";
import { parseDisplayDate } from "@/lib/date-format";
import { useTableColumns } from "./use-table-columns";
import { useColumnFilters } from "./inventory/inventory-column-filters";

type Header = { field: string; label: string; content: ReactNode; className?: string; colSpan?: number };
type Cell = {column:number;span:number;role?:string;className?:string;content:ReactNode};
type Row = {key:string;values:Record<string,string>;cells:Cell[];className?:string;fixed?:boolean;details?:ReactNode};

const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

function compareValues(a: string, b: string) {
  const dateA = parseDisplayDate(a);
  const dateB = parseDisplayDate(b);
  if (dateA && dateB) return dateA.localeCompare(dateB);
  const numeric = /^\s*₹?\s*-?[\d,]+(?:\.\d+)?\s*$/;
  if (numeric.test(a) && numeric.test(b)) {
    return Number(a.replace(/[₹,]/g, "")) - Number(b.replace(/[₹,]/g, ""));
  }
  return collator.compare(a, b);
}

export function WorkspaceColumnTable({ headers, rows, footer, compact }: {
  headers: Header[]; rows: Row[]; footer:Row[]; compact: boolean;
}) {
  const [expanded,setExpanded]=useState<string>();
  const [order,setOrder]=useState<{field:string;direction:string}>();
  const [query,setQuery]=useState("");
  const detailsId=useId();
  const [hidden,showColumns]=useTableColumns(headers.map(({label})=>label).join("|"));
  const dataHeaders=headers.filter(({label})=>label&&!["Actions","Details"].includes(label));
  const selected=headers.filter(({field,label})=>["Actions","Details"].includes(label)||!hidden.includes(field));
  const fields=new Set(selected.map(({field})=>Number(field)));
  const filters=useColumnFilters(rows.filter((row)=>!row.fixed).map(({values})=>values),
    order&&`${order.field}-${order.direction}`,(field,direction)=>setOrder({field,direction}));
  const terms=query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const visible=rows.filter(({fixed,values})=>!fixed&&filters.matches(values)&&terms.every((term)=>
    dataHeaders.some(({field})=>fields.has(Number(field))&&values[field]?.toLowerCase().includes(term))));
  if(order)visible.sort((a,b)=>compareValues(a.values[order.field]??"",b.values[order.field]??"")*(order.direction==="desc"?-1:1));
  const displayRows=[...rows.filter(({fixed})=>fixed),...visible];

  function renderCells(row:Row) {
    return row.cells.map(({column,span,role,className,content})=>{
      const shown=selected.filter(({field})=>Number(field)>=column&&Number(field)<column+span);
      if(!shown.length)return null;
      const Tag=role==="rowheader"?"th":"td";
      return <Tag key={column} role={role} scope={role==="rowheader"?"row":undefined} className={className}
        colSpan={shown.length>1?shown.length:undefined} data-spanning={span>1||undefined}
        data-label={span===1?shown[0].label:undefined}>{content}</Tag>;
    });
  }

  return <>
    <div className="workspace-table-tools">
      <label className="admin-field">Search table<input value={query} onChange={(event)=>setQuery(event.target.value)} placeholder="Search visible columns"/></label>
      <details><summary>Columns</summary><fieldset>
        <legend>Visible columns</legend>
        {dataHeaders.map(({field,label})=><label key={field}><input type="checkbox" checked={!hidden.includes(field)}
          disabled={!hidden.includes(field)&&dataHeaders.filter((column)=>!hidden.includes(column.field)).length===1}
          onChange={(event)=>showColumns(event.target.checked?hidden.filter((item)=>item!==field):[...hidden,field])}/>{label}</label>)}
        <button type="button" onClick={()=>showColumns([])}>Show all columns</button>
      </fieldset></details>
      {(filters.active||terms.length>0)&&<><span role="status">{visible.length} rows shown</span>
        <button type="button" onClick={()=>{filters.clear();setQuery("");}}>Clear table filters</button></>}
    </div>
    <table className="admin-fit-table" role="table" data-compact={compact||undefined} data-column-filters>
      <thead role="rowgroup"><tr role="row">
        {selected.map(({field,label,content,className,colSpan})=><th key={field} scope="col" role="columnheader" className={className} colSpan={colSpan}>
          {label&&!["Actions","Details"].includes(label)?filters.button({field,label}):content}
        </th>)}
      </tr></thead>
      <tbody role="rowgroup">{displayRows.map((row)=>{
        if(!row.details)return <tr role="row" key={row.key} className={row.className}>{renderCells(row)}</tr>;
        const open=expanded===row.key;
        const id=`${detailsId}-${row.key}`;
        return <Fragment key={row.key}>
          <tr role="row" className={row.className}>
            {renderCells({...row,cells:row.cells.slice(0,-1)})}
            <td role="cell" data-label={headers.at(-1)?.label}>
              <button type="button" aria-expanded={open} aria-controls={open?id:undefined}
                onClick={()=>setExpanded(open?undefined:row.key)}>{open?"Hide details":"View details"}</button>
            </td>
          </tr>
          {open&&<tr role="row" className="workspace-table-detail-row"><td role="cell" colSpan={selected.length} data-spanning><div id={id}>{row.details}</div></td></tr>}
        </Fragment>;
      })}</tbody>
      {footer.length>0&&<tfoot role="rowgroup">{footer.map((row)=><tr role="row" key={row.key} className={row.className}>{renderCells(row)}</tr>)}</tfoot>}
    </table>
    {!visible.length&&rows.length>0&&<p role="status">No rows match these table filters.</p>}
    {filters.menu}
  </>;
}
