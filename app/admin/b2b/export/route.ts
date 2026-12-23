import {readAdminSession} from "../../session";
import {inventorySpreadsheet} from "@/lib/inventory-spreadsheet";
import {b2bAccess} from "@/lib/b2b/store";
import {outstandingReport} from "@/lib/b2b/reports";
import {gridWorkspace} from "@/lib/b2b/grid";
import {b2bWorkbook} from "@/lib/b2b/workbook";

const xlsx=(bytes:Uint8Array,name:string)=>new Response(new Uint8Array(bytes),{headers:{
  "Content-Type":"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "Content-Disposition":'attachment; filename="'+name+'.xlsx"',
  "Cache-Control":"private, no-store",
}});

export async function GET(request:Request){
  const actor=await readAdminSession();
  if(!actor||!b2bAccess(actor))return new Response(null,{status:404});
  const params=new URL(request.url).searchParams;
  if(params.get("report")==="Customer Outstanding"){
    const report=outstandingReport(actor);
    return xlsx(inventorySpreadsheet([report.columns,...report.rows]),"ipro-b2b-outstanding");
  }
  const state=params.get("state")??"";
  const workspace=gridWorkspace(actor,state);
  if(!workspace)return new Response(null,{status:404});
  const district=params.get("district");
  const districts=district?workspace.districts.filter(row=>row.id===district):workspace.districts;
  if(district&&!districts.length)return new Response(null,{status:404});
  return xlsx(b2bWorkbook(workspace.label,districts,!!district),"ipro-b2b-"+(district?.split("/").at(-1)??state));
}
