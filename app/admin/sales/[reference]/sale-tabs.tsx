import Link from "next/link";

const tabs = [
  ["overview","Overview"],["receipt","Receipt / Bill of Supply"],["payments","Payments"],
  ["returns","Returns & Replacements"],["activity","Activity History"],
] as const;

export function saleTab(value:unknown) {
  return tabs.find(([key]) => key === value)?.[0] ?? "overview";
}

export function SaleTabs({source,tab}:{source:string;tab:ReturnType<typeof saleTab>}) {
  return <nav className="sale-workspace-tabs" aria-label="Sale sections">
        {tabs.map(([key,label]) => <Link key={key} href={key === "overview" ? source : `${source}?tab=${key}`}
          scroll={false} aria-current={key===tab ? "page" : undefined}>{label}</Link>)}
      </nav>;
}
