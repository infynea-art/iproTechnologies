import { matchesServiceQueue,serviceQueue,type dashboardAccess,type dashboardData } from "./data";

export const queueKeys=["inspection","service","approval","parts","qc","outside","collection"] as const;
export function dashboardTasks(
  data:ReturnType<typeof dashboardData>,access:ReturnType<typeof dashboardAccess>,
  drill:(name:string)=>string,serviceLink:(queue:string)=>string,transitHref:string,
) {
  const inspections=access.stock?data.units.filter((unit)=>unit.status==="Inspection Pending"&&!data.jobs.some((job)=>job.device.token===unit.token&&matchesServiceQueue(job,"inspection"))):[];
  const taskRows=queueKeys.map((key)=>({
    name:serviceQueue[key].label,count:data.jobs.filter((job)=>matchesServiceQueue(job,key)).length+(key==="inspection"?inspections.length:0),
    href:key==="inspection"&&inspections.length?drill("inspection"):serviceLink(key),warn:data.jobs.some((job)=>matchesServiceQueue(job,key)&&matchesServiceQueue(job,"overdue")),
  }));
  const transit=data.units.filter((unit)=>unit.status==="In Transit").length;
  const tasks=[...taskRows.slice(0,5),{
    name:"Pending Transfers",count:data.pendingTransfers.length,href:drill("transfers"),warn:data.pendingTransfers.some((row)=>row.status==="Discrepancy"),
  },{name:"In Transit",count:transit,href:transitHref,warn:false},...taskRows.slice(5),{
    name:"Customer Outstanding Payments",count:data.dueCount,href:drill("outstanding"),warn:data.lateDue>0,
  },{
    name:"Low RAM & SSD Stock",count:access.components||access.owner?data.lowComponents.length:0,href:drill("low"),warn:true,
  },{
    name:"Missing Serial Numbers",count:access.stock?data.missingSerial.length:0,href:drill("serial"),warn:false,
  },{
    name:"Reconciliation Issues",count:data.reconciliation.length,href:drill("reconciliation"),warn:true,
  }].filter((row)=>row.count>0);
  return {tasks,inspections,transit};
}
