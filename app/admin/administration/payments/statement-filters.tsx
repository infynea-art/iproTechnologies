import Form from "next/form";
import { DateInput } from "@/app/components/date-input";
import { statementPeriod } from "@/lib/workspace-finance";

export function readStatementPeriod(get:(key:string)=>unknown) {
  const read=(key:string)=>typeof get(key)==="string"?String(get(key)):"";
  return statementPeriod(read("month"),read("year"),read("from"),read("to"));
}

export function StatementFilters({path,query,search,sort}:{path:string;query:Record<string,string|string[]|undefined>;search?:string;sort?:boolean}) {
  const period=readStatementPeriod((key)=>query[key]);
  return <Form key={JSON.stringify(query)} action={path} className="account-filters account-print-hide">
    {query.status==="inactive"&&<input type="hidden" name="status" value="inactive"/>}
    {query.module==="finance"&&<input type="hidden" name="module" value="finance"/>}
    <label className="admin-field">Month<input type="month" name="month" defaultValue={period.month}/></label>
    <label className="admin-field">Full Year<input type="number" name="year" min="1900" max="9998" defaultValue={period.year}/></label>
    <DateInput className="admin-field" name="from" label="From" defaultValue={typeof query.from==="string"?query.from:""}/>
    <DateInput className="admin-field" name="to" label="To" defaultValue={typeof query.to==="string"?query.to:""}/>
    <label className="admin-field">Search<input name="q" placeholder={search} defaultValue={typeof query.q==="string"?query.q:""} maxLength={150}/></label>
    {sort&&<label className="admin-field">Sort<select name="sort" defaultValue={typeof query.sort==="string"?query.sort:"name"}>
      <option value="name">Account name</option><option value="balance">Highest balance</option><option value="in">Highest amount in</option><option value="out">Highest amount out</option>
    </select></label>}
    <button className="admin-primary">Apply</button>
  </Form>;
}
