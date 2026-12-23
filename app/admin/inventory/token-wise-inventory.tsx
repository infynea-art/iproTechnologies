import { displayDate } from "@/lib/date-format";
import { locationLabel } from "@/lib/service-workflow";
import { inventoryStatuses,inventoryUrl,isAvailable,isService,type Unit } from "@/lib/workspace-inventory";
import { PrintInventory,TokenGrid } from "./inventory-controls";

const number=new Intl.NumberFormat("en-IN");
const fields=["Stock Status","Location","Condition","Brand","Model","Processor","RAM","SSD"];

export function TokenWiseInventory({units,saleDates}:{
  units:Unit[];saleDates?:Map<string,string>;
}) {
  const rows=units.map(unit=>{
    const stock=unit.status==="Sold"?"sold" as const:isService(unit)?"service" as const:undefined;
    const saleDate=stock==="sold"?saleDates?.get(unit.token.toLowerCase()):undefined;
    const soldDate=displayDate(saleDate).replaceAll("-","/");
    const status=stock==="sold"?"Sold":inventoryStatuses.faulty[1](unit)?"Faulty":unit.status==="Pending QC"?"QC Pending":
      isAvailable(unit)?"Available for Sale":unit.status||"Unverified";
    const model=[unit.series,unit.model].filter(Boolean).join(" ");
    const values=[locationLabel(unit.site),unit.condition,unit.brand,model,unit.processor,unit.fields.RAM||"",unit.fields.SSD||""];
    return {
      token:unit.token,stock,href:inventoryUrl({token:unit.token}),
      cells:[soldDate?`Sold (${soldDate})`:status,...values],
      sortCells:[saleDate?`Sold ${saleDate}`:status,...values],
    };
  });
  return <main className="admin-inventory inventory-workspace">
    <header className="inventory-panel-title">
      <div><h1>Token-wise Inventory</h1><p><strong>{number.format(units.length)}</strong> tokens</p></div>
      <PrintInventory/>
    </header>
    {rows.length?<TokenGrid rows={rows} fields={fields} pageSize={50} wide/>:<p role="status">No tokens recorded.</p>}
  </main>;
}
