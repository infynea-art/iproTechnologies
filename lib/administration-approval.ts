import { approvalGate } from "./workspace-policy.mjs";

type Actor={id:number;role:string;roleId?:string};
export function requireWorkspaceApproval(actor:Actor,kind:string,impact:number,form:FormData,reference:string,reason?:string) {
  const fields=[...form.entries()].filter((entry):entry is [string,string]=>typeof entry[1]==="string"&&!entry[0].startsWith("$ACTION_"));
  return approvalGate(actor,kind,Number.isFinite(impact)?impact:0,reference.slice(0,160),
    (reason||String(form.get("reason")??"").trim()||kind).slice(0,500),fields);
}

export function purchaseImpact(value:unknown) {
  const digits=String(value??"").replace(/[₹,\s]/g,"");
  return /^\d{1,8}(?:\.\d{1,2})?$/.test(digits)?Math.round(Number(digits)*100):0;
}
