import { AmountInput } from "@/app/components/amount-input";
import { DataChecks } from "./data-checks/section";
import { openingPreview } from "@/lib/workspace-openings";
import { salePaymentAccounts } from "@/lib/workspace-sales.mjs";
import { authenticatorStatus,pendingAuthenticator } from "@/lib/workspace-totp.mjs";
import { Suspense, type ReactNode } from "react";
import Form from "next/form";
import Link from "next/link";
import { notFound,redirect } from "next/navigation";
import { StoreIcon } from "@/app/store-icon";
import { WorkspaceTable } from "@/app/admin/workspace-table";
import { readAdminSession } from "@/app/admin/session";
import { displayTimestamp } from "@/lib/date-format";
import { workspaceLoginActivity } from "@/lib/admin-workspace.mjs";
import { adminSettings,approvalKinds,hasWorkspacePermission,locationCapabilities,locationSettings,masterGroups,masterRows,
  canViewWorkspaceService,employeePolicy,permissionActions,permissionKey,permissionModules,rolePolicy,sensitivePermissions } from "@/lib/workspace-policy.mjs";
import { approvalRequests,approvalRules,backups,canManageEmployee,employees,qcChecks,roles,settingsDefaults,settingsFields } from "@/lib/workspace-administration";
import { adminAuditRows } from "@/lib/workspace-admin-read";
import { AccountDialog } from "./payments/account-controls";
import { configureAuthenticator,importAccountOpenings,saveAdministration,stageAdministrationWorkbook } from "./actions";
import { employeeSubmenus } from "@/lib/employee-navigation";
import { paymentAccountScope } from "@/lib/workspace-policy.mjs";
import { submenuGroups } from "../workspace-menu";
import { AccessPicker } from "./access-picker";
import "./administration.css";
import "./payments/accounts.css";

const path="/admin/administration";
const url=(section:string)=>path+"?section="+encodeURIComponent(section);
const categories=[
  ["employees","Employees","Team accounts, location access and login activity","users"],
  ["locations","Locations","Stores, warehouse and outside service providers","pin"],
  ["master","Master Data","Product specifications and business options","box"],
  ["payments","Payment Accounts","Receiving accounts and individual ledgers","wallet"],
  ["business","Business Settings","Workspace identity and contact details","profile"],
  ["policies","Warranty & Policies","Coverage and business policy terms","condition"],
  ["qc","Service & QC Settings","Service options and device checklists","tools"],
  ["numbering","Transaction Numbering","Document reference series","history"],
  ["approvals","Approval Centre","Approval rules, requests and decisions","condition"],
  ["imports","Import & Export","Workbook staging and workspace exports","transfer"],
  ["audit","Audit History","Recorded activity and corrections","history"],
  ["data-checks","Data Checks","Missing details and discrepancies to verify","condition"],
  ["security","Security & Backups","Account sessions and database copies","warranty"],
] as const;

const dateTime=(seconds:number|null|undefined)=>seconds?displayTimestamp(seconds*1000):"—";
const cash=(paise:number)=>new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR"}).format(paise/100);
const input=(label:string,name:string,value?:string,attributes?:{required?:boolean;maxLength?:number;type?:string})=>
  <label className="admin-field">{label}<input name={name} defaultValue={value} {...attributes}/></label>;
const actionName=(state:string)=>({signed_in:"Signed in",signed_out:"Signed out",signed_out_all:"Signed out on all devices",owner_created:"Owner created"})[state]??state;

function AdminForm({section,operation,id,label,children}:{section:string;operation?:string;id?:string|number;label?:string;children:ReactNode}) {
  return <form action={saveAdministration} className="administration-form">
    <input name="section" value={section} type="hidden"/>{operation&&<input type="hidden" name="operation" value={operation}/>}
    {id!==undefined&&<input type="hidden" name="id" value={id}/>}
    {children}
    <button className="admin-primary">{label??"Save Changes"}</button>
  </form>;
}

function Grid({columns,rows,keys}:{columns:string[];rows:ReactNode[][];keys:string[]}) {
  return rows.length?<div className="admin-stock-table"><WorkspaceTable columnFilters>
    <thead><tr>{columns.map((column)=><th key={column} scope="col">{column}</th>)}</tr></thead>
    <tbody>{rows.map((row,index)=><tr key={keys[index]}>{row.map((value,column)=><td key={column}>{value??"—"}</td>)}</tr>)}</tbody>
  </WorkspaceTable></div>:<p>No records found.</p>;
}

export default function AdministrationPage(props:PageProps<"/admin/administration">) {
  return <Suspense fallback={<p className="admin-inventory" role="status">Loading administration…</p>}><AdministrationContent {...props}/></Suspense>;
}

async function AdministrationContent({searchParams}:PageProps<"/admin/administration">) {
  const actor=await readAdminSession();
  if(!actor)redirect("/admin/login");
  if(!hasWorkspacePermission(actor,"Administration","View"))notFound();
  const owner=actor.role==="Owner / Super Admin";
  const query=await searchParams;
  if(query.section==="roles")redirect(url("employees"));
  if(query.section==="reconciliation")redirect(url("data-checks"));
  const section=typeof query.section==="string"?query.section:"";
  const visible=categories.filter(([id])=>owner||id==="employees");
  const selected=visible.find(([id])=>id===section);
  if(section&&!selected)notFound();
  if(section==="payments")redirect(path+"/payments");
  return <main className="admin-inventory administration-centre">
    <header className="administration-heading">
      <div><p>{selected?<Link href={path}>Administration Centre</Link>:"iPro Workspace / Administration"}</p>
        <h1>{selected?.[1]??"Administration Centre"}</h1></div>
      <StoreIcon name={selected?.[3]??"settings"}/>
    </header>
    {query.result==="saved"&&<p role="status">Changes saved.</p>}
    {query.result==="invalid"&&section!=="data-checks"&&<p role="alert">Check the submitted details, unique names, and account permissions.</p>}
    {!selected&&<div className="administration-grid"><Link href="/admin/b2b#employee-report"><StoreIcon name="users"/><strong>B2B Management</strong><span>State assignments and territory coverage.</span></Link>{visible.map(([id,label,description,icon])=><Link href={id==="payments"?path+"/payments":url(id)} key={id}>
      <StoreIcon name={icon}/><strong>{label}</strong><span>{description}</span>
    </Link>)}</div>}
    {section==="employees"&&<Employees actor={actor}/>}
    {section==="locations"&&<Locations/>}
    {section==="master"&&<Master group={typeof query.group==="string"?query.group:""}/>}
    {(section==="business"||section==="policies"||section==="numbering")&&<Settings section={section} business={actor.business}/>}
    {section==="qc"&&<QC/>}
    {section==="approvals"&&<Approvals/>}
    {section==="imports"&&<Imports user={actor.id} batch={typeof query.batch==="string"?query.batch:""}/>}
    {section==="audit"&&<Audit/>}
    {section==="data-checks"&&<DataChecks query={query}/>}
    {section==="security"&&<Security user={actor.id}/>}
  </main>;
}

function Employees({actor}:{actor:NonNullable<Awaited<ReturnType<typeof readAdminSession>>>}) {
  const directory=employees();
  const roleOptions=roles().filter(({id})=>canManageEmployee(actor,id));
  const locations=locationSettings();
  type Employee=typeof directory[number];
  const form=(row?:Employee)=><AdminForm section="employees" id={row?.id} label={row?"Save Employee":"Add Employee"}>
    <div className="administration-form-grid">
      {input("Name","name",row?.name,{required:true,maxLength:100})}
      {input("Contact Number","mobile",row?.mobile,{maxLength:25,type:"tel"})}
      {input("Email","email",row?.email,{required:true,maxLength:254,type:"email"})}
      <label className="admin-field">Role<select name="role" defaultValue={row?.role_id??""} required>
        <option value="">Select role</option>{roleOptions.map((role)=><option key={role.id} value={role.id}>{role.name}</option>)}
      </select></label>
      <label className="admin-field">Primary Location<select name="location" defaultValue={row?.location_id??""} required>
        <option value="">Select location</option>{locations.filter((site)=>site.active).map((site)=><option key={site.id} value={site.id}>{site.name}</option>)}
      </select></label>
      {!row&&<label className="admin-field">Initial Password<input name="password" type="password" minLength={12} maxLength={128} autoComplete="new-password" required/></label>}
    </div>
    <fieldset className="administration-fieldset"><legend>Authorized Locations</legend>
      {locations.filter((site)=>site.active).map((site)=><label className="admin-check" key={site.id}>
        <input type="checkbox" name="assigned" value={site.id} defaultChecked={row?.locations.includes(site.id)}/>{site.name}
      </label>)}
    </fieldset>
  </AdminForm>;
  return <section className="admin-card">
    <div className="administration-section-heading"><h2>Employee Directory</h2><div className="administration-options">
      {actor.role==="Owner / Super Admin"&&<Link href={path+"/download?type=employees"}>Export</Link>}
      {hasWorkspacePermission(actor,"Administration","Create")&&<AccountDialog label="Add Employee">{form()}</AccountDialog>}
    </div></div>
    <Grid columns={["Employee ID","Name","Contact Number","Email","Role","Assigned Location","Workspace Access","Account Status","Last Login","Actions"]}
      keys={directory.map(({id})=>String(id))} rows={directory.map((row)=>[
        row.id,row.name,row.mobile,row.email,row.role,row.locations.map((id)=>locations.find((site)=>site.id===id)?.name||id).join(" · "),
        row.role_id==="owner"?"Full access":employeePolicy(row.id)?"Employee permissions":"Role defaults",row.enabled?"Active":"Inactive",dateTime(row.last_login),
        <AccountDialog key="actions" label={`Actions for ${row.name}`} dialogClassName="employee-actions-dialog"><div className="employee-actions-grid">
          <AccountDialog label="View Activity"><EmployeeActivity id={row.id}/></AccountDialog>
          {actor.role==="Owner / Super Admin"&&row.role_id!=="owner"&&<>
            <AccountDialog label="Configure Access"><EmployeeAccess row={row}/></AccountDialog>
            <AccountDialog label="Submenu Access"><EmployeeSubmenuAccess row={row}/></AccountDialog>
            <AccountDialog label="Payment Account Access"><EmployeeLedgerAccess id={row.id}/></AccountDialog>
          </>}
          {canManageEmployee(actor,row.role_id,row.id)&&<>
            <AccountDialog label="Edit Employee">{form(row)}</AccountDialog>
            <AccountDialog label="Reset Password"><AdminForm section="employees" id={row.id} operation="password" label="Reset and Revoke Sessions">
              <label className="admin-field">New Password<input name="password" type="password" minLength={12} maxLength={128} autoComplete="new-password" required/></label>
            </AdminForm></AccountDialog>
            {row.id!==actor.id&&<>
              <AccountDialog label={row.enabled?"Deactivate Employee":"Activate Employee"}>
                <AdminForm section="employees" id={row.id} operation={row.enabled?"deactivate":"activate"} label={row.enabled?"Deactivate and Revoke Sessions":"Activate"}>
                  {input("Reason","reason","",{required:true,maxLength:500})}
                </AdminForm>
              </AccountDialog>
              <AccountDialog label="Revoke Sessions"><AdminForm section="employees" id={row.id} operation="sessions" label="Revoke All Sessions">
                {input("Reason","reason","",{required:true,maxLength:500})}
              </AdminForm></AccountDialog>
            </>}
          </>}
        </div></AccountDialog>,
      ])}/>
  </section>;
}

function EmployeeActivity({id}:{id:number}) {
  const activity=workspaceLoginActivity(id);
  return activity.length?<ul>{activity.map((item)=><li key={item.id}>{dateTime(item.occurred_at)} · {actionName(item.action)}</li>)}</ul>:<p>No login activity recorded.</p>;
}

function EmployeeSubmenuAccess({row}:{row:ReturnType<typeof employees>[number]}) {
  const configured=employeeSubmenus(row);
  const initial=configured??submenuGroups.flatMap(group=>group.options.map(({key})=>key));
  return <>
    <p>Choose which pages this employee can open within their assigned modules.</p>
    <AdminForm section="employees" operation="submenus" id={row.id} label="Save Submenu Access">
      <input type="hidden" name="submenuMode" value="custom"/>
      <AccessPicker key={JSON.stringify(initial)} groups={submenuGroups} initial={initial} inputName="submenu" selectionLabel="Submenus"/>
    </AdminForm>
    {configured&&<AdminForm section="employees" operation="submenus" id={row.id} label="Use Module Defaults">
      <input type="hidden" name="submenuMode" value="defaults"/>
    </AdminForm>}
  </>;
}

function EmployeeLedgerAccess({id}:{id:number}) {
  const accounts=salePaymentAccounts();
  const initial=accounts.filter(account=>paymentAccountScope(account.id).ledgerEmployees.includes(id)).map(account=>String(account.id));
  const groups=[{label:"Active Payment Accounts",options:accounts.map(account=>({key:String(account.id),label:account.name}))}];
  return <AdminForm section="employees" operation="ledger-access" id={id} label="Save Payment Account Access">
    <p>Employees can view assigned account ledgers for their assigned locations.</p>
    {accounts.length?<AccessPicker key={JSON.stringify(initial)} groups={groups} initial={initial} inputName="account" selectionLabel="Accounts"/>:
      <p>No active payment accounts.</p>}
  </AdminForm>;
}

function EmployeeAccess({row}:{row:ReturnType<typeof employees>[number]}) {
  const assigned=employeePolicy(row.id);
  const employee={id:row.id,role:row.role,roleId:row.role_id};
  const legacyService=!assigned&&!rolePolicy(row.role_id)&&canViewWorkspaceService(employee);
  const allows=(module:string,action:string)=>hasWorkspacePermission(employee,module,action)||
    legacyService&&module==="Sensitive"&&["Customer Information","Finance & Account Balances"].includes(action);
  const groups=[
    ...permissionModules.map(module=>({label:module,sensitive:false,options:permissionActions.map(action=>({key:permissionKey(module,action),label:action}))})),
    {label:"Sensitive Permissions",sensitive:true,options:sensitivePermissions.map(action=>({key:permissionKey("Sensitive",action),label:action}))},
  ];
  const initial=groups.flatMap(group=>group.options.filter(({label})=>allows(group.sensitive?"Sensitive":group.label,label)).map(({key})=>key));
  return <div>
    <h3>{row.name}</h3>
    <p>Use View to show a module, Create to open its entry form, and Confirm to post transactions. Assigned locations and sensitive permissions control which records and fields the employee can open.</p>
    <AdminForm section="employees" operation="access" id={row.id} label="Save Employee Access">
      <input type="hidden" name="accessMode" value="employee"/>
      <AccessPicker key={initial.join("|")} groups={groups} initial={initial}/>
    </AdminForm>
    {assigned&&<AdminForm section="employees" operation="access" id={row.id} label="Use Role Defaults">
      <input type="hidden" name="accessMode" value="defaults"/>
    </AdminForm>}
  </div>;
}

function Locations() {
  const locations=locationSettings();
  const directory=employees();
  const form=(site?:typeof locations[number])=><AdminForm section="locations" id={site?.id} label={site?"Save Location":"Add Location"}>
    <div className="administration-form-grid">
      {input("Location Name","name",site?.name,{required:true,maxLength:100})}
      <label className="admin-field">Location Type<select name="type" defaultValue={site?.details.type??"Store"}>
        {["Warehouse","Store","External Service","Collection Point","Other"].map((type)=><option key={type}>{type}</option>)}
      </select></label>
      {input("Address","address",site?.details.address,{maxLength:500})}
      {input("Contact Number","phone",site?.details.phone,{maxLength:25,type:"tel"})}
      <label className="admin-field">Responsible Employee<select name="employee" defaultValue={site?.details.employee??""}>
        <option value="">Unassigned</option>{directory.map((row)=><option key={row.id} value={row.id}>{row.name}</option>)}
      </select></label>
    </div>
    <fieldset className="administration-fieldset"><legend>Supported Operations</legend>
      {locationCapabilities.map((capability)=><label className="admin-check" key={capability}>
        <input type="checkbox" name="capability" value={capability} defaultChecked={site?.details.capabilities.includes(capability)??true}/>{capability[0].toUpperCase()+capability.slice(1)}
      </label>)}
    </fieldset>
    <label className="admin-check"><input type="checkbox" name="active" defaultChecked={site?.active??true}/>Active</label>
  </AdminForm>;
  return <section className="admin-card">
    <div className="administration-section-heading"><h2>Workspace Locations</h2><AccountDialog label="Add Location">{form()}</AccountDialog></div>
    <Grid columns={["Location","Type","Address","Contact","Responsible Employee","Status","Actions"]}
      keys={locations.map(({id})=>id)} rows={locations.map((site)=>[site.name,site.details.type,site.details.address||"—",site.details.phone||"—",
        directory.find(({id})=>String(id)===site.details.employee)?.name||"—",site.active?"Active":"Inactive",
        <AccountDialog key="actions" label="Edit Location">{form(site)}</AccountDialog>,
      ])}/>
  </section>;
}

function Master({group}:{group:string}) {
  const selected=masterGroups.includes(group)?group:"Customer References";
  const values=masterRows(selected);
  const form=(row?:typeof values[number])=><AdminForm section="master" label={row?"Save Value":"Add Value"}>
    <input name="group" type="hidden" value={selected}/>{row&&<input name="original" type="hidden" value={String(row.original)}/>}
    {input("Value","value",row?String(row.value):"",{required:true,maxLength:140})}
    <label className="admin-field">Display Order<input name="position" type="number" min="0" max="100000" defaultValue={Number(row?.position??(values.length*10))} required/></label>
    <label className="admin-check"><input type="checkbox" name="active" defaultChecked={row?Boolean(row.active):true}/>Active</label>
  </AdminForm>;
  return <section className="admin-card">
    <div className="administration-section-heading"><h2>{selected}</h2><AccountDialog label="Add Value">{form()}</AccountDialog></div>
    <Form action={path} className="administration-options">
      <input type="hidden" name="section" value="master"/>
      <label className="admin-field">Master List<select name="group" defaultValue={selected}>{masterGroups.map((label)=><option key={label}>{label}</option>)}</select></label>
      <button>Open</button><Link href={path+"/general"}>Stock IN Categories and Fields</Link>
    </Form>
    <Grid columns={["Value","Display Order","Status","Actions"]} keys={values.map((row)=>String(row.original))}
      rows={values.map((row)=>[String(row.value),Number(row.position),row.active?"Active":"Inactive",
        <AccountDialog key="actions" label="Edit Value">{form(row)}</AccountDialog>])}/>
  </section>;
}

function Settings({section,business}:{section:keyof typeof settingsFields;business:string}) {
  const settings=adminSettings(section,settingsDefaults[section]) as Record<string,string>;
  return <section className="admin-card">
    <div className="administration-section-heading"><h2>{categories.find(([id])=>id===section)?.[1]}</h2>
      {section!=="numbering"&&<Link href={path+"/bill"}>Bill of Supply Settings</Link>}
    </div>
    {section==="business"&&<p>INR · Asia/Kolkata · DD/MM/YYYY · Indian numbering</p>}
    {section==="numbering"&&<p>Reference prefixes apply to new records in the connected workflows. Laptop tokens continue from the highest recorded token.</p>}
    <AdminForm section={section}>
      <div className="administration-form-grid">
        {settingsFields[section].map(([key,label,limit])=>limit>=500&&!["logo","website"].includes(key)?
          <label className="admin-field" key={key}>{label}<textarea name={key} defaultValue={settings[key]} maxLength={limit}/></label>:
          <label className="admin-field" key={key}>{label}<input name={key} defaultValue={settings[key]??(key==="name"?business:"")} maxLength={limit}
            required={section==="numbering"||key==="name"||key.endsWith("Months")}/></label>)}
      </div>
    </AdminForm>
  </section>;
}

function QC() {
  const items=qcChecks().sort((a,b)=>a.device.localeCompare(b.device)||a.position-b.position);
  const form=(row?:typeof items[number])=><AdminForm section="qc" id={row?.id}>
    <label className="admin-field">Device Type<select name="device" defaultValue={row?.device??"Laptop"}>
      {["Laptop","Monitor","CPU"].map((type)=><option key={type}>{type}</option>)}
    </select></label>
    {input("Check","label",row?.label,{required:true,maxLength:140})}
    <label className="admin-field">Display Order<input name="position" type="number" min="0" max="100000" defaultValue={row?.position??items.length*10}/></label>
    <label className="admin-check"><input type="checkbox" name="required" defaultChecked={row?.required??true}/>Mandatory</label>
    <label className="admin-check"><input type="checkbox" name="active" defaultChecked={row?.active??true}/>Active</label>
  </AdminForm>;
  return <section className="admin-card">
    <div className="administration-section-heading"><h2>Device QC Checklists</h2><AccountDialog label="Add Check">{form()}</AccountDialog></div>
    <div className="administration-options">{["Technicians","External Service Providers","Service Issue Categories","Service Types","Service Charges","Spare Part Categories"]
      .map((group)=><Link key={group} href={url("master")+"&group="+encodeURIComponent(group)}>{group}</Link>)}</div>
    <Grid columns={["Device Type","Check","Order","Requirement","Status","Actions"]} keys={items.map(({id})=>id)}
      rows={items.map((row)=>[row.device,row.label,row.position,row.required?"Mandatory":"Optional",row.active?"Active":"Inactive",
        <AccountDialog key="actions" label="Edit Check">{form(row)}</AccountDialog>])}/>
  </section>;
}

function Approvals() {
  const rules=approvalRules(),requests=approvalRequests(),assignedRoles=roles();
  const form=(rule?:typeof rules[number])=><AdminForm section="approvals">
    <label className="admin-field">Approval Type<select name="kind" defaultValue={rule?.kind??""} required>
      <option value="">Select approval type</option>{approvalKinds.map((kind)=><option key={kind}>{kind}</option>)}
    </select></label>
    <label className="admin-field">Role<select name="role" defaultValue={rule?.role_id??"*"}><option value="*">All roles</option>
      {assignedRoles.map((role)=><option key={role.id} value={role.id}>{role.name}</option>)}
    </select></label>
    <label className="admin-field">Threshold (INR)<AmountInput name="threshold" min="0" defaultValue={(rule?.threshold??0)/100} required/></label>
    <p>Use a zero threshold for stock or component actions without a monetary amount.</p>
    <label className="admin-check"><input type="checkbox" name="enabled" defaultChecked={rule?Boolean(rule.enabled):true}/>Require approval</label>
  </AdminForm>;
  return <>
    <section className="admin-card">
      <div className="administration-section-heading"><h2>Approval Rules</h2><AccountDialog label="Add Rule">{form()}</AccountDialog></div>
      <Grid columns={["Transaction","Role","Threshold","Status","Actions"]} keys={rules.map((row)=>row.kind+row.role_id)}
        rows={rules.map((row)=>[row.kind,assignedRoles.find(({id})=>id===row.role_id)?.name??"All roles",cash(row.threshold),
          row.enabled?"Required":"Off",<AccountDialog key="actions" label="Edit Rule">{form(row)}</AccountDialog>])}/>
    </section>
    <section className="admin-card">
      <h2>Approval Requests</h2>
      <Grid columns={["Request","Transaction","Employee","Reference","Reason","Impact","Status","Actions"]} keys={requests.map(({id})=>String(id))}
        rows={requests.map((row)=>[row.id,row.kind,row.employee,row.reference,row.reason,cash(row.impact),row.status,row.status==="pending"?
          <AccountDialog key="actions" label="Review Request"><AdminForm section="approvals" id={row.id} operation="decision" label="Record Decision">
            <p>{row.kind} · {row.reference} · {cash(row.impact)}</p>
            <label className="admin-field">Decision<select name="decision"><option value="approved">Approve</option><option value="rejected">Reject</option></select></label>
            {input("Decision Reason","reason","",{required:true,maxLength:500})}
          </AdminForm></AccountDialog>:row.decision])}/>
    </section>
  </>;
}

function Imports({user,batch}:{user:number;batch:string}) {
  const preview=batch?openingPreview(user,batch):undefined;
  const accounts=new Map(salePaymentAccounts(true).map((row)=>[row.id,row.name]));
  return <>
    <section className="admin-card"><h2>Opening Account Balances</h2>
      <p>Use the CSV columns Account ID, Opening Date, Balance and optional Notes. The opening date starts the verified balance for that account.</p>
      <div className="administration-options"><Link href={path+"/payments"}>Payment Accounts</Link></div>
      <form className="administration-form" action={importAccountOpenings}>
        <label className="admin-field">Opening Balances CSV<input name="openingCSV" type="file" accept=".csv" required/></label>
        <button className="admin-primary">Preview CSV</button>
      </form>
      {preview&&<>
        {preview.errors.length>0&&<ul role="alert">{preview.errors.map((error)=><li key={error}>{error}</li>)}</ul>}
        <Grid columns={["Account ID","Account","Opening Date","Verified Balance","Notes"]} keys={preview.rows.map((row)=>String(row.account))}
          rows={preview.rows.map((row)=>[row.account,accounts.get(row.account),row.date,cash(row.balance),row.notes])}/>
        {preview.applied?<p role="status">Opening balances imported.</p>:preview.rows.length>0&&!preview.errors.length&&<form action={importAccountOpenings}>
          <input type="hidden" name="batch" value={batch}/><button className="admin-primary">Confirm Opening Balances</button>
        </form>}
      </>}
    </section>
    <section className="admin-card"><h2>Inventory Workbook</h2>
      <form className="administration-form" action={stageAdministrationWorkbook}>
        <label className="admin-field">iPro Excel Workbook<input type="file" name="workbook" accept=".xlsx" required/></label>
        <button className="admin-primary">Stage for Review</button>
      </form>
      <p>Review stock counts and duplicates before confirming.</p>
    </section>
    <section className="admin-card"><h2>Imports and Exports</h2><div className="administration-options">
      <Link href="/admin/inventory/import">Inventory Import Review</Link><Link href="/admin/inventory/import/records">Transaction Records</Link>
      <Link href="/admin/reports">Module Reports and Exports</Link><Link href={url("security")}>Complete Database Backup</Link>
    </div></section>
  </>;
}

function Audit() {
  const rows=adminAuditRows();
  const detail=(value:string|null)=><details><summary>{!value||value==="null"?"—":"View"}</summary><pre className="administration-cell-details">{value}</pre></details>;
  return <section className="admin-card">
    <div className="administration-section-heading"><h2>Recorded Workspace Activity</h2><Link href={path+"/download?type=audit"}>Export Audit History</Link></div>
    <Grid columns={["Date & Time","Employee","Module","Action","Reference","Previous Value","Updated Value","Reason"]} keys={rows.map(({id})=>id)}
      rows={rows.map((row)=>[dateTime(row.time),row.employee,row.module,actionName(row.action),row.reference,detail(row.previous),detail(row.updated),row.reason])}/>
  </section>;
}

function Security({user}:{user:number}) {
  const rows=backups();
  const auth=authenticatorStatus(user);
  const secret=auth.pending?pendingAuthenticator(user):"";
  return <>
    <section className="admin-card">
      <div className="administration-section-heading"><h2>Two-Factor Authentication</h2><span>{auth.enabled?"Enabled":auth.pending?"Setup pending":"Disabled"}</span></div>
      <AccountDialog label={auth.enabled?"Disable Authenticator":auth.pending?"Verify Setup":"Set Up Authenticator"}>
        <form className="administration-form" action={configureAuthenticator}>
          <input type="hidden" name="operation" value={auth.enabled?"disable":auth.pending?"confirm":"setup"}/>
          {secret&&<p>In your authenticator app, add an iPro Workspace account using this setup key <code>{secret}</code>.</p>}
          <label className="admin-field">Current Password<input type="password" autoComplete="current-password" name="password" maxLength={128} required/></label>
          {(auth.pending||auth.enabled)&&<label className="admin-field">Current Authenticator Code<input name="code" inputMode="numeric" pattern="[0-9]{6}" required/></label>}
          <button className="admin-primary">{auth.enabled?"Disable":auth.pending?"Verify and Enable":"Generate Setup Key"}</button>
        </form>
      </AccountDialog>
    </section>
    <section className="admin-card">
    <div className="administration-section-heading"><h2>Database Backup History</h2><AccountDialog label="Create Backup">
      <AdminForm section="security" operation="backup" label="Create Verified Backup">
        <p>Create a consistent private copy of the workspace database and verify its integrity.</p>
      </AdminForm>
    </AccountDialog></div>
    <div className="administration-options"><Link href={url("employees")}>Employee Passwords and Sessions</Link><Link href={url("audit")}>Login History</Link></div>
    <Grid columns={["Created","Employee","Size","Actions"]} keys={rows.map(({id})=>id)}
      rows={rows.map((row)=>[dateTime(row.created_at),row.employee,`${(row.size/1024).toLocaleString("en-IN",{maximumFractionDigits:1})} KB`,
        <Link key="backup" href={path+"/download?backup="+encodeURIComponent(row.id)}>Download Backup</Link>])}/>
  </section></>;
}
