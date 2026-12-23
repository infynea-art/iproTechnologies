import { accountAvailableTo,administrativeAudit,employeeLocations,initializePolicy,locationSettings,paymentAccountScope,transactionLocationsFor } from "./workspace-policy.mjs";
import { staffDb,transact } from "./staff-db.mjs";
import { saleLocations,salePaymentAccounts } from "./workspace-sales.mjs";

type Actor={id:number;role:string;location?:string};
type Account=ReturnType<typeof salePaymentAccounts>[number];
export const ownsWorkspace=(actor:Actor)=>actor.role==="Owner / Super Admin";

export function ledgerLocations(actor:Actor,account:Account) {
  const assigned=new Set(employeeLocations(actor.id));
  const sites=ownsWorkspace(actor)?transactionLocationsFor("sales",saleLocations):
    locationSettings().filter((site)=>assigned.has(site.id)&&site.active&&site.details.capabilities.includes("sales")).map((site)=>site.stockName);
  return sites.filter((site)=>accountAvailableTo(account,site));
}

export function canAccessLedger(actor:Actor,account:Account) {
  return ownsWorkspace(actor)||account.active&&paymentAccountScope(account.id).ledgerEmployees.includes(actor.id)&&ledgerLocations(actor,account).length>0;
}

export function ledgerDestinationAllowed(actor:Actor,source:Account,destination:Account) {
  return destination.active&&source.id!==destination.id&&(canAccessLedger(actor,destination)||
    paymentAccountScope(source.id).transferDestinations.includes(destination.id));
}

export function employeeLedgers(actor:Actor,includeInactive=false) {
  return salePaymentAccounts(includeInactive).filter((account)=>canAccessLedger(actor,account));
}

export function assignLedgerAccess(actor:Actor,account:number,form:FormData) {
  if(!ownsWorkspace(actor)||!salePaymentAccounts(true).some(({id})=>id===account))return false;
  return transact(()=>{
    const db=initializePolicy();
    const selected=[...new Set(form.getAll("ledgerEmployee").map(Number))];
    if(selected.some((id)=>!Number.isSafeInteger(id)||!staffDb().prepare("SELECT 1 FROM workspace_users WHERE id=? AND enabled=1 AND role_id<>'owner'").get(id)))return false;
    const destinations=[...new Set(form.getAll("transferDestination").map(Number))];
    const available=salePaymentAccounts();
    if(destinations.some((id)=>id===account||!available.some((item)=>item.id===id)))return false;
    const before=paymentAccountScope(account);
    const after={...before,ledgerEmployees:selected,transferDestinations:destinations};
    db.prepare(`INSERT INTO workspace_admin_settings(section,details) VALUES(?,?)
      ON CONFLICT(section) DO UPDATE SET details=excluded.details`).run("account-access:"+account,JSON.stringify(after));
    administrativeAudit(actor.id,"Payment Accounts","Set employee ledger access",String(account),before,after);
    return true;
  });
}

export function saveEmployeeLedgerAccess(actor:Actor,form:FormData) {
  const employee=Number(form.get("id"));
  const selected=new Set(form.getAll("account").map(Number));
  if(!ownsWorkspace(actor)||!Number.isSafeInteger(employee)||employee<1)return false;
  return transact(()=>{
    const db=initializePolicy();
    if(!db.prepare("SELECT 1 FROM workspace_users WHERE id=? AND role_id<>'owner'").get(employee))return false;
    const accounts=salePaymentAccounts();
    if([...selected].some(id=>!accounts.some(account=>account.id===id)))return false;
    const save=db.prepare(`INSERT INTO workspace_admin_settings(section,details) VALUES(?,?)
      ON CONFLICT(section) DO UPDATE SET details=excluded.details`);
    const previous:number[]=[];
    for(const {id} of accounts) {
      const scope=paymentAccountScope(id);
      const hadAccess=scope.ledgerEmployees.includes(employee);
      if(hadAccess)previous.push(id);
      if(hadAccess===selected.has(id))continue;
      const ledgerEmployees=selected.has(id)?[...scope.ledgerEmployees,employee]:scope.ledgerEmployees.filter(id=>id!==employee);
      save.run("account-access:"+id,JSON.stringify({...scope,ledgerEmployees}));
    }
    administrativeAudit(actor.id,"Payment Accounts","Set employee payment accounts",String(employee),previous,[...selected]);
    return true;
  });
}
