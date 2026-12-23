import Link from "next/link";
import {Suspense} from "react";
import {notFound,redirect} from "next/navigation";
import {readAdminSession} from "../session";
import {dateToday,locationLabel} from "@/lib/service-workflow";
import {staffDb} from "@/lib/staff-db.mjs";
import {b2bAccess,contacts,fold,ownsB2B,scopedGeography,scopeFor} from "@/lib/b2b/store";
import {displayDate} from "@/lib/date-format";
import {canViewSaleDocument,saleTableExists} from "@/lib/workspace-sales.mjs";
import {hasWorkspacePermission} from "@/lib/workspace-policy.mjs";
import {gridWorkspace,type GridDistrict} from "@/lib/b2b/grid";
import {audienceNumber,b2bStates,categories,gridStatuses,type Audience,type GridArea,type GridRow} from "@/lib/b2b/options";
import {assignEmployee,changeArea} from "./actions";
import {AreaTable,ContactSelection,DeleteAreaButton,InlineForm,type Eligible} from "./grid-controls";
import "./b2b.css";

type Query = Record<string,string|string[]|undefined>;
const path="/admin/b2b";
const href=(state:string,district?:string,area?:string,contact?:number)=>path+"?"+new URLSearchParams({
  state,...(district?{district}:{}),...(area?{area}:{}),...(contact?{contact:String(contact)}:{})
});
const exportHref=(state:string,district?:string)=>path+"/export?"+new URLSearchParams({state,...(district?{district}:{})});

export default function B2BPage({searchParams}:{searchParams:Promise<Query>}){
  return <Suspense fallback={<main className="admin-inventory" role="status">Loading B2B…</main>}><Workspace searchParams={searchParams}/></Suspense>;
}
async function Workspace({searchParams}:{searchParams:Promise<Query>}){
  const actor=await readAdminSession();
  if(!actor)redirect("/admin/login");
  if(!b2bAccess(actor))notFound();
  const params=await searchParams;
  const query=(key:string)=>typeof params[key]==="string"?params[key].slice(0,250):"";
  const visible=scopedGeography(actor);
  const state=query("state")||b2bStates.find(([id])=>visible.some(place=>place.id===id))?.[0];
  if(!state)notFound();
  const workspace=gridWorkspace(actor,state);
  if(!workspace)notFound();
  const districtId=query("district"), district=workspace.districts.find(row=>row.id===districtId);
  const areaId=query("area"),area=district?.areas.find(row=>row.id===areaId);
  const contactId=query("contact"),contact=area?.rows.find(row=>String(row.id)===contactId);
  if(districtId&&!district||areaId&&!area||contactId&&!contact)notFound();
  const admin=ownsB2B(actor);
  const scope=scopeFor(actor);
  const editable=(id:string)=>scope===null||scope.some(territory=>id===territory||id.startsWith(territory+"/"));
  return <main className="admin-inventory b2b-sheet">
    {contact&&area&&district?<ContactDetails key={contact.id} actor={actor} state={state} district={district} area={area} row={contact} editable={editable(area.id)}/>:
      area&&district?<Area key={area.id} state={state} district={district} area={area} editable={editable(area.id)} query={query}/>:
      district?<District state={state} label={workspace.label} district={district} editable={editable(district.id)}/>:
      <Dashboard workspace={workspace} admin={admin} search={query("q")}/>}
  </main>;
}

function eligible(rows:GridRow[]):Eligible[]{
  return rows.flatMap(row=>(["dealers","companies","ready"] as Audience[]).flatMap(audience=>{
    const number=audienceNumber(row,audience);
    return number?[{id:row.id,number,audience,label:row.business||row.person||number}]:[];
  }));
}
const quantities=(rows:GridRow[],today:string)=>({
  dealers:rows.filter(row=>row.category===categories[0]).length,
  companies:rows.filter(row=>row.category===categories[1]).length,
  interested:rows.filter(row=>row.status==="Interested").length,
  notInterested:rows.filter(row=>row.status==="Not Interested").length,
  notContacted:rows.filter(row=>row.status==="Not Contacted").length,
  due:rows.filter(row=>row.due&&row.due<=today).length,
  overdue:rows.filter(row=>row.due&&row.due<today).length,
  pending:rows.filter(row=>row.due).length,
});
function Dashboard({workspace,admin,search}:{workspace:NonNullable<ReturnType<typeof gridWorkspace>>;admin:boolean;search:string}){
  const {state,label,districts,primary}=workspace;
  const today=dateToday(),rows=districts.flatMap(district=>district.rows),summary=quantities(rows,today);
  const listed=districts.filter(district=>fold(district.name).includes(fold(search)));
  const areas=districts.reduce((sum,district)=>sum+district.areas.length,0);
  const employees=admin?(staffDb().prepare("SELECT id,name FROM workspace_users WHERE enabled=1 ORDER BY name").all() as {id:number;name:string}[]):[];
  const metrics=[
    ["Total Districts",districts.length],["Districts Covered",districts.filter(row=>row.covered).length],["Areas Added",areas],
    ["Total Contacts",rows.length],["B2B Dealers",summary.dealers],["B2B Companies",summary.companies],
    ["Interested",summary.interested],["Not Interested",summary.notInterested],["Follow-ups Due",summary.due],
  ] as const;
  return <>
    <header className="b2b-page-heading" id="employee-report">
      <div><h1>{label} — B2B</h1><p>Assigned Employee · {primary?.employeeName??"Unassigned"}</p></div>
      <div className="b2b-inline">
        {admin&&<InlineForm label="Assign Employee" action={assignEmployee.bind(null,state)}>
          <label className="admin-field">Employee<select name="employee" required defaultValue={primary?.employee??""}>
            <option value="">Select employee</option>{employees.map(row=><option key={row.id} value={row.id}>{row.name}</option>)}
          </select></label>
        </InlineForm>}
        <ContactSelection options={eligible(rows)}/><a className="admin-primary" href={exportHref(state)}>Export Excel</a>
      </div>
    </header>
    <dl className="admin-card b2b-stat-grid">{metrics.map(([name,value])=><div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
    <section className="admin-card b2b-sheet-panel">
      <form method="get" action={path} className="b2b-inline">
        <input name="state" type="hidden" value={state}/>
        <label className="admin-field">Search District<input name="q" type="search" placeholder="Search district…" defaultValue={search}/></label>
        <button>Search</button>{search&&<Link href={href(state)}>Clear</Link>}
      </form>
      <div className="b2b-grid-scroll"><table className="b2b-district-table">
        <thead><tr><th>District</th><th>Areas</th><th>Dealers</th><th>Companies</th><th>Interested</th><th>Coverage</th></tr></thead>
        <tbody>{listed.map(district=>{
          const count=quantities(district.rows,today);
          return <tr key={district.id}><td><Link href={href(state,district.id)}>{district.name}</Link></td><td>{district.areas.length}</td>
            <td>{count.dealers}</td><td>{count.companies}</td><td>{count.interested}</td>
            <td><span className="b2b-coverage" data-covered={district.covered}>{district.covered?"Covered":district.rows.length?"Contacts Collected":"Not Covered"}</span></td></tr>;
        })}
        {!listed.length&&<tr><td colSpan={6}>No districts match the search.</td></tr>}</tbody>
        <tfoot><tr><th>Grand Total</th><td>{areas}</td><td>{summary.dealers}</td><td>{summary.companies}</td><td>{summary.interested}</td><td>{districts.filter(row=>row.covered).length} covered</td></tr></tfoot>
      </table></div>
      <p className="b2b-secondary-totals">{districts.filter(row=>row.rows.length).length} districts with contacts · {summary.notContacted} not contacted · {summary.pending} pending follow-ups · {summary.overdue} overdue</p>
    </section>
  </>;
}

function AddArea({id,label}:{id:string;label:string}){
  return <InlineForm label={label} action={changeArea.bind(null,id,"add")} submit="Add">
    <label className="admin-field">Area Name<input name="name" required placeholder="Enter area name"/></label>
    <label className="admin-field">Neighbouring areas to cover
      <textarea name="neighbours" rows={3} maxLength={1000} placeholder="Enter neighbouring areas, separated by commas"/>
    </label>
  </InlineForm>;
}
const responseCount=(rows:GridRow[])=>rows.filter(row=>["Interested","Not Interested","Existing Buyer","Ready to Purchase"].includes(row.status)).length;

function District({state,label,district,editable}:{state:string;label:string;district:GridDistrict;editable:boolean}){
  return <>
    <Link className="b2b-back" href={href(state)}>← Back to {label} Dashboard</Link>
    <header className="b2b-page-heading"><div><h1>{district.name}</h1><p>{district.rows.length} contacts collected across {district.areas.length} areas</p></div>
      <div className="b2b-inline">
        {editable&&<AddArea id={district.id} label="+ Add Area"/>}
        <ContactSelection options={eligible(district.rows)}/>
        <a className="admin-primary" href={exportHref(state,district.id)}>Export Excel</a>
      </div>
    </header>
    <section className="admin-card b2b-sheet-panel" aria-label="District areas">
      <table className="b2b-district-table b2b-area-list b2b-coverage-plan">
        <thead><tr><th scope="col">Sl. No.</th><th scope="col">Main Area</th><th scope="col">Neighbouring areas to cover</th>
          <th scope="col">Contacts collected</th><th scope="col">Responses received</th></tr></thead>
        <tbody>{district.areas.map((area,index)=><tr key={area.id}>
          <td>{index+1}</td><td><Link href={href(state,district.id,area.id)}>{area.name}</Link></td>
          <td>{area.plan?.neighbours||"—"}</td><td>{area.rows.length}</td><td>{responseCount(area.rows)}</td>
        </tr>)}
        {!district.areas.length&&<tr><td colSpan={5}>No areas have been added to this district.</td></tr>}</tbody>
        <tfoot><tr><th scope="row" colSpan={3}>Total</th><td>{district.rows.length}</td><td>{responseCount(district.rows)}</td></tr></tfoot>
      </table>
    </section>
  </>;
}

function Area({state,district,area,editable,query}:{state:string;district:GridDistrict;area:GridArea;editable:boolean;query:(key:string)=>string}){
  const today=dateToday(),category=query("category"),status=query("status"),date=query("date"),followup=query("followup");
  const rows=area.rows.filter(row=>(!category||row.category===category)&&(!status||row.status===status)&&(!date||row.due===date)&&
    (!followup||(followup==="none"?!row.due:!!row.due&&(followup==="overdue"?row.due<today:followup==="today"?row.due===today:row.due>today))));
  return <>
    <Link className="b2b-back" href={href(state,district.id)}>← Back to {district.name}</Link>
    <header className="b2b-centered-heading"><h1>{area.name}</h1><p>{area.rows.length} contacts collected</p></header>
    <form method="get" action={path} className="admin-card b2b-sheet-panel b2b-inline b2b-filters">
      <input type="hidden" name="state" value={state}/><input type="hidden" name="district" value={district.id}/>
      <input type="hidden" name="area" value={area.id}/>
      <label className="admin-field">Category<select name="category" defaultValue={category}><option value="">All categories</option>
        {categories.map(value=><option key={value}>{value}</option>)}</select></label>
      <label className="admin-field">Interest<select name="status" defaultValue={status}><option value="">All statuses</option>
        {gridStatuses.map(value=><option key={value}>{value}</option>)}</select></label>
      <label className="admin-field">Follow-up<select name="followup" defaultValue={followup}><option value="">All dates</option>
        {[["overdue","Overdue"],["today","Due Today"],["upcoming","Upcoming"],["none","Unscheduled"]].map(([value,name])=><option key={value} value={value}>{name}</option>)}
      </select></label>
      <label className="admin-field">Follow-up Date<input type="date" name="date" defaultValue={date}/></label>
      <button>Apply</button>{(category||status||date||followup)&&<Link href={href(state,district.id,area.id)}>Clear</Link>}
    </form>
    <AreaTable areaId={area.id} covered={area.covered} rows={rows} today={today} editable={editable}
      contactBase={href(state,district.id,area.id)} tools={<>
        <ContactSelection options={eligible(rows)}/>
        {editable&&<>
          <InlineForm label="Rename Area" action={changeArea.bind(null,area.id,"rename")}>
            <label className="admin-field">Area Name<input name="name" defaultValue={area.name} required/></label>
          </InlineForm>
          <InlineForm label={area.covered?"Reopen Coverage":"Mark Covered"} action={changeArea.bind(null,area.id,"cover")} submit={area.covered?"Reopen":"Mark Covered"}>
            <input type="hidden" name="covered" value={area.covered?"no":"yes"}/>
          </InlineForm>
          <DeleteAreaButton id={area.id} name={area.name} districtHref={href(state,district.id)}
            hasContacts={district.areas.some(item=>(item.id===area.id||item.id.startsWith(area.id+"/"))&&item.rows.length>0)}/>
        </>}
      </>}/>
  </>;
}

function ContactDetails({actor,state,district,area,row,editable}:{
  actor:NonNullable<Awaited<ReturnType<typeof readAdminSession>>>;state:string;district:GridDistrict;area:GridArea;row:GridRow;editable:boolean;
}){
  const contact=contacts(actor).find(item=>item.id===row.id&&(item.area??item.city)===area.id);
  if(!contact)notFound();
  const areaHref=href(state,district.id,area.id);
  const sales=saleTableExists("workspace_sales")&&hasWorkspacePermission(actor,"Sales","View")?staffDb().prepare(`
    SELECT s.id,s.seller_id,s.sold_on,s.location,s.total
    FROM workspace_b2b_sales b JOIN workspace_sales s ON s.id=b.sale
    WHERE b.contact=? ${saleTableExists("workspace_sale_voids")?"AND NOT EXISTS (SELECT 1 FROM workspace_sale_voids v WHERE v.sale_id=s.id)":""}
    ORDER BY s.sold_on DESC,s.id DESC
  `).all(contact.id) as {id:number;seller_id:number;sold_on:string;location:string;total:number}[]:[];
  const visible=sales.filter(sale=>canViewSaleDocument(actor,sale));
  const showAmount=hasWorkspacePermission(actor,"Sensitive","Finance & Account Balances");
  const money=new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR"});
  const fields=[
    ["Name",contact.person],["Shop / Company",contact.name],["Category",contact.category],
    ["Mobile",contact.mobile],["WhatsApp",contact.whatsapp],["Alternate phone",contact.alternate],
    ["Email",contact.email],["Address",contact.address],["Website",contact.website],["GSTIN",contact.gst],
    ["Business type",contact.businessType],["Source",contact.source],["Assigned employee",contact.nameOfEmployee],
    ["Remarks",contact.remarks],
  ];
  return <>
    <Link className="b2b-back" href={areaHref}>← Back to {area.name}</Link>
    <header className="b2b-centered-heading"><h1>{contact.name||contact.person||"Contact details"}</h1><p>{area.name}</p></header>
    <section className="admin-card b2b-sheet-panel">
      <h2>Contact Details</h2>
      <dl className="b2b-contact-details">{fields.filter(([,value])=>value).map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      <AreaTable areaId={area.id} rows={[row]} today={dateToday()} editable={editable} contactBase={areaHref} detail/>
    </section>
    <section className="admin-card b2b-sheet-panel">
      <h2>Transactions</h2>
      {visible.length?<table className="b2b-district-table b2b-area-list">
        <thead><tr><th scope="col">Reference</th><th scope="col">Date</th><th scope="col">Location</th>{showAmount&&<th scope="col">Total</th>}</tr></thead>
        <tbody>{visible.map(sale=><tr key={sale.id}>
          <td><Link href={`/admin/sales/${sale.id}`}>SALE - {sale.id}</Link></td><td>{displayDate(sale.sold_on)}</td><td>{locationLabel(sale.location)}</td>
          {showAmount&&<td>{money.format(sale.total/100)}</td>}
        </tr>)}</tbody>
      </table>:<p>No linked sales are available to view.</p>}
    </section>
  </>;
}
