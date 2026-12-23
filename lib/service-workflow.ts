import { chennaiOriginNote } from "./laptop-remarks.mjs";
export const serviceTypes = ["Internal Service", "Existing Customer Service", "External Customer Service"] as const;
export type ServiceType = typeof serviceTypes[number];

export const serviceDescriptions: Record<ServiceType,string> = {
  "Internal Service": "Company-owned inventory",
  "Existing Customer Service": "Purchased from iPro Technologies",
  "External Customer Service": "Purchased elsewhere",
};

export const serviceLocations = ["Warehouse", "Bangalore store", "Chennai store"] as const;
export const locationLabel = (location: string) => ({ "Bangalore store": "BLR Store", "Chennai store": "Chennai Store" })[location] ?? location;

export type Field = { name: string; label: string; kind?: "date" | "long" | "money" | "choice"; options?: readonly string[]; required?: boolean };
const field = (name: string, label: string, kind?: Field["kind"], required = false, options?: readonly string[]): Field => ({ name, label, kind, required, options });
const date = (name: string, label: string) => field(name, label, "date", true);
const required = (name: string, label: string, kind?: Field["kind"]) => field(name, label, kind, true);
const remarks = field("remarks", "Remarks", "long");

export const intakeFields = [
  date("date", "Receiving date"), field("location", "Receiving location", "choice", true, serviceLocations),
  required("receiver", "Received by"), required("sender", "Received from / sent through"), required("technician", "Assigned technician"),
  required("problem", "Reported problem", "long"), remarks,
];
export const internalIntakeFields = intakeFields.filter(({name}) => name === "problem" || name === "remarks");
export const externalFields = [
  required("customer", "Customer name"), required("phone", "Contact number"), field("customerLocation", "Customer location"),
  required("brand", "Brand"), field("series", "Series"), required("model", "Model"),
  required("specifications", "Specifications", "long"),
];
export const custodyFields = [field("accessories", "Accessories received", "long"), field("damage", "Existing physical damage", "long")];

export const operationFields = {
  queue: [remarks],
  inspect: [date("date", "Inspection date"), required("inspector", "Inspected by"), field("charge", "Estimated service charges", "money"), field("expected", "Expected completion date", "date"), remarks],
  approve: [date("date", "Approval date"), field("decision", "Approval", "choice", true, ["Awaiting Approval", "Approved", "Partially Approved", "Rejected"]), field("amount", "Approved amount", "money"), required("method", "Communication method"), remarks],
  start: [remarks],
  wait: [required("reason", "Parts needed / reason", "long"), remarks],
  work: [date("date", "Work date"), required("technician", "Technician"), required("work", "Work performed", "long"), field("repaired", "Parts repaired", "long"), field("cost", "Service cost", "money"), required("reason", "Reason"), remarks],
  send: [date("date", "Sent date"), required("provider", "Service provider"), required("custodian", "Custodian"), field("cost", "Outside service cost", "money"), remarks],
  return: [date("date", "Return date"), required("custodian", "Received from / custodian"), remarks],
  complete: [date("date", "Completion date"), required("completedBy", "Completed by"), required("resolved", "Issues resolved", "long"), required("work", "Work completed", "long"), field("specifications", "Updated specifications", "long"), field("remaining", "Remaining issues", "long"), remarks],
  qc: [date("date", "QC date"), required("inspector", "QC checked by"), field("result", "QC done?", "choice", true, ["Pass", "Fail"]), remarks],
  ready: [remarks],
  bill: [field("parts", "Parts charges", "money"), field("labour", "Labour charges", "money"), field("discount", "Discount", "money"), field("coverage", "Warranty coverage amount", "money"), remarks],
  pay: [date("date", "Payment date"), remarks],
  deliver: [date("date", "Delivery date"), required("deliveredBy", "Delivered by"), required("collectedBy", "Collected by"), field("accessories", "Accessories / components returned", "long"), required("acknowledgement", "Customer acknowledgement", "long"), remarks],
} satisfies Record<string, Field[]>;

export const internalSpecFields = ["Processor Brand", "Processor", "Variant", "RAM", "SSD", "Graphics", "Display", "Keyboard"].map((label) => field(label, label));

export function serviceIssueTextError(value:string) {
  if(!value.trim())return "Enter a description.";
  if(chennaiOriginNote.test(value.trim()))return "Enter a service issue description.";
  if(value.trim().length>150)return "Use 150 characters or fewer.";
  if(/[|·\r\n]/.test(value))return "Use one description per row, without a vertical bar or middle dot.";
  return "";
}

export const stockInServiceTask = "QC Pending";
export const internalQcFields = [
  field("condition", "Condition after passing QC", "choice", false, ["Excellent", "Good", "Fair"]),
  ...internalSpecFields, field("serial", "Serial number"),
];

export function serviceQcFields(job:Job) {
  return job.intake.stockReceipt
    ? internalQcFields.map(field=>field.name==="condition" ? {...field,options:["Excellent","Good"]} : field)
    : internalQcFields;
}

export type Operation = keyof typeof operationFields;
export const operationLabels: Record<Operation | "issues-edit" | "qc-reversed", string> = {
  "issues-edit": "Service issues corrected",
  "qc-reversed": "QC Completion Reversed",
  queue: "Queue inspection", inspect: "Save inspection / estimate", approve: "Record customer approval",
  start: "Start / resume service", wait: "Wait for parts", work: "Record work and parts", send: "Send to outside service",
  return: "Receive from outside service", complete: "Service Done · send to QC", qc: "Record QC result",
  ready: "Mark ready for collection", bill: "Save service bill", pay: "Record payments", deliver: "Record customer handover",
};

export function allowedOperations(type: ServiceType, status: string): Operation[] {
  const customer = type !== "Internal Service";
  switch (status) {
    case "Received": return customer ? ["queue", "inspect"] : ["work", "complete", "inspect", "queue"];
    case "Inspection Pending": return customer ? ["inspect"] : ["work", "complete", "inspect"];
    case "Awaiting Approval": return ["approve", "inspect"];
    case "Approved": return ["start", "inspect", "bill", "pay"];
    case "Under Service": return ["work", "wait", "send", "complete", ...(customer ? ["inspect", "bill", "pay"] as const : [])];
    case "Waiting for Parts": return ["start", "work", "send", ...(customer ? ["inspect", "bill", "pay"] as const : [])];
    case "Outside Service": return ["return"];
    case "QC Pending": return customer ? ["qc","inspect"] : ["qc"];
    case "Service Done": return customer ? ["ready", "bill", "pay", "inspect"] : [];
    case "Ready for Collection": return ["bill", "pay", "deliver", "inspect"];
    case "Rejected": return ["deliver", "inspect", "pay"];
    case "Delivered": return ["pay"];
    default: return [];
  }
}

export function stageFields(operation: Operation, customer: boolean): Field[] {
  const fields: Field[] = operationFields[operation];
  if (customer || (operation !== "work" && operation !== "complete")) return fields;
  const person = operation === "work" ? "technician" : "completedBy";
  return [date("date","Date"),required(person,"Service done by"),field("secondPerson","Second person"),
    field("work","Work performed","long"),...(operation === "work" ? [field("cost","Cost","money")] : []),remarks];
}

export const laptopPartTypes = ["RAM","SSD","Display","Keyboard","Other"] as const;
export const laptopPartActions = ["Added","Replaced","Removed","Swapped"] as const;
export const issueOutcomes = ["Pending","Partially done","Done"] as const;
export type ServiceIssue = { id:string; problem:string; outcome:typeof issueOutcomes[number]; notes?:string; workedBy?:string };

export function serviceIssueSummary({problem,outcome,notes,workedBy}:ServiceIssue) {
  if(outcome!=="Done")return [problem,outcome,notes,workedBy].filter(Boolean).join(" · ");
  const work=notes?.trim().replace(/\bqc\b/gi,"QC")||"Resolved";
  const person=workedBy?.trim();
  return `${problem} - ${work}${person?` by ${person}`:""}`;
}

export type LaptopPartChange = {
  part:string; action:string; before:string; after:string;
  donorToken?:string; donorModel?:string; donorBefore?:string; donorAfter?:string; donorJob?:string; scrap?:boolean; sourceReference?:string;
};

export function correctionFields(action: ServiceEvent["action"], customer: boolean): Field[] {
  const names = {
    receive: ["date","location","receiver","sender","technician","problem","accessories","damage","remarks"],
    inspect: ["inspector","expected","remarks"], approve: ["method","remarks"],
    work: ["technician","secondPerson","work","repaired","cost","reason","remarks"], send: ["provider","custodian","cost","remarks"],
    return: ["custodian","remarks"], complete: ["completedBy","secondPerson","resolved","work","specifications","remaining","remarks"],
    bill: ["parts","labour","discount","coverage","remarks"], qc: ["inspector","remarks"], deliver: ["deliveredBy","collectedBy","accessories","acknowledgement","remarks"],
  };
  if (action === "correct" || action === "delete" || action === "move" || action === "issues-edit" || action === "qc-reversed") return [];
  const source = action === "receive" ? customer ? [...intakeFields,...custodyFields] : internalIntakeFields : stageFields(action,customer);
  return source.filter(({name}) => ((names as Partial<Record<typeof action, string[]>>)[action] ?? ["remarks"]).includes(name));
}

export const componentActions = ["Installed", "Removed · faulty", "Removed · tested working", "Removed · customer return", "Removed · retention approved"] as const;
export const moneyLabel = (paise: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(paise / 100);
export const dateToday = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Kolkata" }).format(new Date());

export function isInventoryQCSetup(event:ServiceEvent) {
  return event.action==="receive"&&event.status==="QC Pending"&&
    !event.detail.stockReceipt&&!event.detail.problem&&!event.detail.remarks;
}

export type Device = {
  key: string; token?: string; serial: string; brand?: string; model: string; series?: string; specifications: string;
  condition?: string; inventoryStatus?:string; location?: string; customer?: string; phone?: string; customerLocation?: string;
  purchase?: string; warranty?: string; currentRAM?: string; currentSSD?: string;
};
export type Values = Record<string, string>;
export type Job = { id: string; kind: ServiceType; status: string; deviceId: string; device: Device; intake: Values; version: number; creator: number; latestService?:Values; expectedCompletion?:string; workDone?:string[]; partSourceTokens?:string };
export type Issue = { problem: string; repair: string; parts: string };
export type Component = { product: string; action: string; quantity: number; notes: string; name?: string };
export type Payment = { account: number; amount: number; reference: string; name?: string; method?: string };
export type ServiceEvent = {
  id: string; action: Operation | "receive" | "correct" | "delete" | "move" | "issues-edit" | "qc-reversed"; actor: string; at: number; detail: Values;
  status: string; completionId?:string; issues?: Issue[]; removedIssues?: string[]; issueUpdates?:ServiceIssue[]; components?: Component[]; laptopParts?: LaptopPartChange[]; payments?: Payment[]; target?: string; changes?: Values;
};
export type Photo = { id: string; name: string };

export const serviceAndQCLabel="Service Done & QC Done";

export function pairedServiceQC(rows:readonly {jobId:string;event:ServiceEvent}[]) {
  const previous=new Map<string,ServiceEvent>();
  const completions=new Map<string,ServiceEvent>();
  const qcIds=new Set<string>();
  for(const {jobId,event} of rows){
    const before=previous.get(jobId);
    if(event.action==="qc"&&event.detail.result==="Pass"&&event.status==="Service Done"&&before?.action==="complete"&&
      (event.completionId?event.completionId===before.id:
        before.status==="QC Pending"&&event.actor===before.actor&&event.detail.date===before.detail.date&&event.at-before.at>=0&&event.at-before.at<=1000)){
      completions.set(before.id,event);
      qcIds.add(event.id);
    }
    previous.set(jobId,event);
  }
  return {completions,qcIds};
}
