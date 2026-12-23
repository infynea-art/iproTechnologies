import { isRupeeField } from "@/lib/amount-format";
import { AmountInput } from "@/app/components/amount-input";
import { recordRemarks } from "@/lib/record-display";
import Link from "next/link";
import Form from "next/form";
import { WorkspaceTable } from "@/app/admin/workspace-table";
import { dataChecksPath,dataCheckSheet,workspaceCheckAccountNames,workspaceCheckDate,workspaceCheckRecord,workspaceDataChecks } from "@/lib/data-checks";
import { correctDataCheck } from "./actions";

type Query=Record<string,string|string[]|undefined>;
const labels:Record<string,string>={"Token NO.":"Token","From Location":"From Location","To Location":"To / Receiving Location","Sold Amount":"Sale Amount (INR)","Outstanding Reference":"Outstanding (INR)"};

export function DataChecks({query}:{query:Query}) {
  const value=(key:string)=>{const raw=query[key];return typeof raw==="string"?raw:"";};
  const key={batch:value("batch"),sheet:dataCheckSheet(value("kind")||value("sheet")),row:Number(value("row"))};
  const result=value("result");
  if(key.batch||key.sheet) {
    const record=workspaceCheckRecord(key);
    return <section className="admin-card">
      <div className="administration-section-heading"><h2>{record?record.area+" Details":"Record unavailable"}</h2><Link href={dataChecksPath}>All Data Checks</Link></div>
      {record&&<form action={correctDataCheck} className="administration-form" key={record.version}>
        {Object.entries({...key,version:record.version}).map(([name,value])=><input key={name} type="hidden" name={name} value={value}/>)}
        {record.editable.map((field)=>{
          const current=record.values[field]??"";
          const isDate=field.endsWith("Date");
          const date=isDate?workspaceCheckDate(current):"";
          const accounts=field==="Receiving Account"?workspaceCheckAccountNames():null;
          return <label className="admin-field" key={field}>{record.area==="Sale"&&field==="From Location"?"Location":labels[field]??field}
            {accounts?<select name={field} defaultValue={current}><option value="">Select account</option>
              {current&&!accounts.includes(current)&&<option>{current}</option>}
              {accounts.map((account)=><option key={account}>{account}</option>)}</select>:
              field==="Remarks"?<textarea name={field} maxLength={2000} defaultValue={recordRemarks(current)}/>:
              isRupeeField(field)&&(!current||/^-?\d+(?:\.\d{1,2})?$/.test(current.replace(/[₹,\s]/g,"")))?<AmountInput name={field} defaultValue={current}/>:
              <input name={field} type={isDate&&(!current||date)?"date":"text"} maxLength={180} defaultValue={date||current}/>}
          </label>;
        })}
        {record.area==="Payment"&&record.values["Payment Date Verified"]!=="Yes"&&/separate payment date not recorded/i.test(record.values.Remarks||"")&&
          <label><input name="verifyPaymentDate" type="checkbox"/> I verified the payment date</label>}
        <label className="admin-field">Verification remarks<input name="reason" maxLength={500} required/></label>
        {result==="invalid"&&<p role="alert">Check the values and verification remarks. Reopen the record if someone else updated it.</p>}
        <div className="admin-pagination"><button className="admin-primary">Save correction</button><Link href={dataChecksPath}>Cancel</Link></div>
      </form>}
    </section>;
  }
  const issues=workspaceDataChecks();
  const areas=[...new Set(issues.map((issue)=>issue.area))].sort();
  const area=value("area");
  const search=value("q").trim().slice(0,150).toLowerCase();
  const shown=issues.filter((issue)=>(!area||issue.area===area)&&(!search||[issue.reference,issue.token,issue.message].join(" ").toLowerCase().includes(search)));
  return <section className="admin-card">
    <div className="administration-section-heading"><h2>Items to Verify</h2><span>{shown.length} {shown.length===1?"check":"checks"}</span></div>
    {result==="corrected"&&<p role="status">Correction recorded.</p>}
    <p>Find a token or transaction reference, verify the missing information, then open the record to correct it.</p>
    <Form action="/admin/administration" className="administration-options" key={search+":"+area}>
      <input name="section" type="hidden" value="data-checks"/>
      <label className="admin-field">Search<input name="q" type="search" defaultValue={search} maxLength={150} placeholder="Token, reference or missing field"/></label>
      <label className="admin-field">Area<select name="area" defaultValue={area}><option value="">All areas</option>{areas.map((area)=><option key={area}>{area}</option>)}</select></label>
      <button className="admin-primary">Apply filters</button>{(search||area)&&<Link href={dataChecksPath}>Clear filters</Link>}
    </Form>
    {shown.length?<div className="admin-stock-table"><WorkspaceTable columnFilters>
      <thead><tr>{["Area","Token / Reference","Missing Values or Error","Actions"].map((label)=><th scope="col" key={label}>{label}</th>)}</tr></thead>
      <tbody>{shown.map((issue)=><tr key={issue.key}><td>{issue.area}</td><td>{[issue.displayReference??issue.reference,issue.token&&issue.reference!=="Token "+issue.token?issue.token:""].filter(Boolean).join(" · ")}</td>
        <td>{issue.message}</td><td><Link href={issue.href}>Review record</Link></td></tr>)}</tbody>
    </WorkspaceTable></div>:<p>No checks match these filters.</p>}
  </section>;
}
