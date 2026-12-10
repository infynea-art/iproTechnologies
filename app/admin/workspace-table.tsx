import { Children, Fragment, cloneElement, isValidElement, type ReactElement, type ReactNode } from "react";

import { WorkspaceColumnTable } from "./workspace-column-table";

type TableElement = ReactElement<{
  children?: ReactNode;
  colSpan?: number;
  className?: string;
  scope?: string;
  role?: string;
  "data-label"?: string;
  "data-spanning"?: boolean;
  "data-column-value"?: string | number;
}>;

function elements(children: ReactNode): TableElement[] {
  return Children.toArray(children).flatMap((child) => {
    if (!isValidElement<TableElement["props"]>(child)) return [];
    return child.type === Fragment ? elements(child.props.children) : [child];
  });
}

function mapElements(children: ReactNode, transform: (element: TableElement) => ReactElement): ReactNode {
  return Children.map(children, (child) => {
    if (!isValidElement<TableElement["props"]>(child)) return child;
    return child.type === Fragment
      ? cloneElement(child, undefined, mapElements(child.props.children, transform))
      : transform(child);
  });
}

function headingText(children: ReactNode): string {
  return Children.toArray(children).map((child) => {
    if (typeof child === "string" || typeof child === "number") return String(child);
    return isValidElement<TableElement["props"]>(child) ? headingText(child.props.children) : "";
  }).join("").trim();
}

export function WorkspaceTable({ children, compact = false, columnFilters = false, rowDetails }: { children: ReactNode; compact?: boolean; columnFilters?: boolean; rowDetails?: ReactNode[] }) {
  const sections = elements(children);
  const header = sections.find((section) => section.type === "thead");
  const firstRow = elements(header?.props.children)[0];
  const labels = elements(firstRow?.props.children).map((cell) => headingText(cell.props.children));

  const formatted = sections.map((section) => cloneElement(section, { role: "rowgroup" }, mapElements(section.props.children, (row) => {
      let index = 0;
      return cloneElement(row, { role: "row" }, mapElements(row.props.children, (cell) => {
        const span = cell.props.colSpan ?? 1;
        const label = labels[index];
        index += span;
        return cloneElement(cell, {
          role: cell.type === "td" ? "cell" : cell.props.scope === "row" ? "rowheader" : "columnheader",
          "data-label": section.type !== "thead" && span === 1 ? label || undefined : undefined,
          "data-spanning": span > 1 || undefined,
        });
      }));
    })));
  if (columnFilters && sections.length >= 2 && elements(header?.props.children).length === 1 &&
    sections[1]?.type === "tbody" && sections.slice(2).every((section)=>section.type==="tfoot")) {
    const headers = elements(elements(formatted[0].props.children)[0].props.children)
      .map((cell, index) => ({ field: String(index), label: labels[index], content: cell.props.children, className:cell.props.className, colSpan:cell.props.colSpan }));
    function prepare(element:TableElement,index:number) {
      let start=0;
      const cells=elements(element.props.children).map((cell)=>{
        const column=start;
        const span=cell.props.colSpan??1;
        start+=span;
        return { column,span,role:cell.props.role,className:cell.props.className,
          content:cell.props.children,value:String(cell.props["data-column-value"]??(headingText(cell.props.children)||"—")) };
      });
      return { key:element.key??String(index),className:element.props.className,cells,
        fixed:cells.some((cell)=>cell.span>1),
        values:Object.fromEntries(cells.map((cell)=>[String(cell.column),cell.value])) };
    }
    const rows=elements(formatted[1].props.children).map((element,index)=>({...prepare(element,index),details:rowDetails?.[index]}));
    const footer=formatted[2]?elements(formatted[2].props.children).map(prepare):[];
    return <WorkspaceColumnTable headers={headers} rows={rows} footer={footer} compact={compact} />;
  }
  return <table className="admin-fit-table" role="table" data-compact={compact || undefined}>{formatted}</table>;
}
