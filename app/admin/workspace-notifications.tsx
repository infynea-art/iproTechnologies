"use client";

import Link from "next/link";
import { useEffect,useState } from "react";
import { taskIcon } from "./dashboard/task-icon";
import { StoreIcon } from "@/app/store-icon";
import type { dashboardTasks } from "@/lib/dashboard/tasks";

type Tasks=ReturnType<typeof dashboardTasks>["tasks"];

export function WorkspaceNotifications() {
  const [open,setOpen]=useState(false);
  const [tasks,setTasks]=useState<Tasks>();
  const [error,setError]=useState(false);
  useEffect(()=>{
    if(!open)return;
    const request=new AbortController();
    fetch("/admin/notifications",{signal:request.signal}).then((response)=>{
      if(!response.ok)throw Error();
      return response.json() as Promise<Tasks>;
    }).then(setTasks).catch(()=>{if(!request.signal.aborted)setError(true);});
    return ()=>request.abort();
  },[open]);
  return <details className="admin-notifications" open={open} onToggle={(event)=>{
    const expanded=event.currentTarget.open;
    if(expanded&&!open){setError(false);setTasks(undefined);}
    setOpen(expanded);
  }}>
    <summary aria-label="Notifications" title="Notifications"><StoreIcon name="bell"/>
      {tasks?.some((row)=>row.warn)&&<i className="admin-notification-dot" aria-hidden="true"/>}
    </summary>
    <div className="admin-notification-panel">
      <h2>Notifications</h2>
      {error?<p role="status">Notifications could not be loaded.</p>:!tasks?<p role="status">Loading notifications…</p>:
        tasks.length?<ul>{tasks.map(({name,count,href,warn})=><li key={name}>
          <Link href={href} onClick={()=>setOpen(false)}><StoreIcon name={taskIcon(name)}/><span>{name}</span><strong data-warning={warn}>{count.toLocaleString("en-IN")}</strong><span aria-hidden="true">›</span></Link>
        </li>)}</ul>:<p>No pending actions.</p>}
    </div>
  </details>;
}
