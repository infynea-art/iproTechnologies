import { readAdminSession } from "../session";
import { dashboardAccess,dashboardData,getDashboardPeriod } from "@/lib/dashboard/data";
import { dashboardTasks } from "@/lib/dashboard/tasks";

export async function GET() {
  const actor=await readAdminSession();
  if(!actor)return new Response(null,{status:401});
  const access=dashboardAccess(actor);
  const data=dashboardData(actor,access,"",getDashboardPeriod("today","",""),"day");
  const drill=(detail:string)=>"/admin?"+new URLSearchParams({location:"",detail})+"#dashboard-records";
  const serviceLink=(queue:string)=>"/admin/service?"+new URLSearchParams({entry:"1",queue});
  const {tasks}=dashboardTasks(data,access,drill,serviceLink,access.owner?"/admin/inventory?status=transit":"/admin?location=&detail=inventory&status=transit#dashboard-records");
  return Response.json(tasks,{headers:{"Cache-Control":"private, no-store"}});
}
