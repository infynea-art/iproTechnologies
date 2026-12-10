import Link from "next/link";
import { StoreIcon } from "@/app/store-icon";
import { locationLabel } from "@/lib/service-workflow";
import {
  filterProducts,filterUnits,inventoryStatuses,inventoryUrl,isAvailable,isService,memoryStorageCategory,
  productStockBalances,productStockTotal,stockCounts,stockSites,type ProductStock,type Unit,
} from "@/lib/workspace-inventory";
import { primaryInventoryBrands } from "./section-links";
import "./inventory.css";

const qty=(value:number)=>new Intl.NumberFormat("en-IN").format(value);

type Icon=Parameters<typeof StoreIcon>[0]["name"];
type Metric={label:string;icon:Icon;href:string;count:number;status?:string;active?:boolean};

function InventoryMetricGrid({metrics,label}:{metrics:Metric[];label:string}) {
  return <ul aria-label={label} className="inventory-overview-metrics">
    {metrics.map(({label,icon,status,count,href,active})=><li key={href}>
      <Link href={href} className="inventory-metric" data-status={status} scroll={active===undefined?undefined:false} aria-current={active?"true":undefined}>
        <span className="inventory-metric-icon"><StoreIcon name={icon}/></span>
        <strong>{qty(count)}</strong>
        <span>{label}</span>
        <span aria-hidden="true" className="inventory-metric-arrow">↗</span>
      </Link>
    </li>)}
  </ul>;
}

export function InventoryOverview({units,products}:{units:Unit[];products:ProductStock[]}) {
  const counts=stockCounts(units);
  const balances=productStockBalances(products);
  const statusCard=(status:keyof typeof inventoryStatuses,icon:Icon,title?:string):Metric=>{
    const [label,filter]=inventoryStatuses[status];
    return {label:title||label,icon,status,count:units.filter(filter).length,href:inventoryUrl({view:"tokens",status})};
  };
  const metrics:Metric[]=[
    {label:"Total Laptops",icon:"laptop",status:"physical",count:counts.total,href:inventoryUrl()},
    statusCard("on-hand","cart"),
    statusCard("service","tools"),
    statusCard("sold","history","Sold Stock"),
    ...primaryInventoryBrands.map((brand)=>({
      label:brand,icon:"laptop" as const,count:filterUnits(units,{brand}).length,href:inventoryUrl({brand}),
    })),
    {label:"RAM and SSD",icon:"memory",count:productStockTotal(filterProducts(products,{category:memoryStorageCategory}),balances),
      href:inventoryUrl({category:memoryStorageCategory})},
  ];

  return <div className="inventory-overview">
    <InventoryMetricGrid metrics={metrics} label="Inventory stock summary"/>
    <section id="stock-location" className="admin-card inventory-locations" aria-labelledby="inventory-location-heading">
      <h2 id="inventory-location-heading">Laptops by Location</h2>
      <p>Share of total physical stock</p>
      <ul className="inventory-location-grid">
        {stockSites.map((site)=>{
          const count=counts.sites[site];
          const share=counts.total?count/counts.total:0;
          return <li key={site}>
            <Link className="inventory-location" href={inventoryUrl({view:"tokens",location:site,status:"physical"})}>
              <span className="inventory-location-icon"><StoreIcon name="pin"/></span>
              <span className="inventory-location-name">{locationLabel(site)}</span>
              <strong>{qty(count)}</strong>
              <span className="inventory-location-track" aria-hidden="true"><span style={{width:`${share*100}%`}}/></span>
              <LocationStockLabels units={units.filter((unit)=>unit.site===site)}/>
            </Link>
          </li>;
        })}
      </ul>
    </section>
  </div>;
}

export function LocationStockLabels({units}:{units:Unit[]}) {
  const available=units.filter(isAvailable).length;
  const service=units.filter(isService).length;
  return <span className="inventory-location-stock">
    <span>Available for Sale <strong>{qty(available)}</strong></span>
    <span>Service Stock <strong>{qty(service)}</strong></span>
  </span>;
}
