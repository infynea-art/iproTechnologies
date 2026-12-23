"use server";

import { capturePriceListChanges } from "@/lib/price-list";

import { clearOperationDraft,saveOperationDraft } from "@/lib/operation-drafts";
import type { ServiceIntakeDraft,ServiceWorkDraft } from "./service-forms";
import { canUseLocation,canViewWorkspaceService,hasWorkspacePermission } from "@/lib/workspace-policy.mjs";
import { redirect,RedirectType } from "next/navigation";
import { revalidatePath } from "next/cache";
import { readAdminSession } from "../session";
import { serviceTypes, operationFields, type Operation, type ServiceType } from "@/lib/service-workflow";
import { changeService, deleteServiceJob, deviceHistory, findPartSource, internalServiceMoveRequired, lookupServiceDevices, openInventoryQC, openInventoryServiceCompletion, pendingTransferIssues, receiveService, serviceError,serviceJob,serviceOperations } from "@/lib/workspace-service";

export type ServiceResult = { error?: string; saved?: string };

export async function openInventoryQCAction(token:string,complete=false,auditId?:string):Promise<ServiceResult> {
  const actor=await readAdminSession();
  if(!actor||!canViewWorkspaceService(actor))return {error:"Workspace service access is required."};
  let job:string;
  try {
    job=complete?openInventoryServiceCompletion(actor,token):openInventoryQC(actor,token);
  } catch(error) {
    return {error:serviceError(error)};
  }
  revalidatePath("/admin/audit");
  revalidatePath("/admin/inventory");
  revalidatePath("/admin/service");
  revalidatePath("/admin/transactions");
  const query=new URLSearchParams(complete?{job,mode:"complete"}:{qc:"1",job,mode:"qc"});
  if(auditId&&/^\d+$/.test(auditId))query.set("auditId",auditId);
  redirect("/admin/service?"+query+"#update-job");
}

export async function findServiceDevices(type: ServiceType, term: string, customerName = "") {
  const actor = await readAdminSession();
  if (!actor || !canViewWorkspaceService(actor) || !hasWorkspacePermission(actor,"Service & QC","Create")) return [];
  if (!serviceTypes.includes(type) || typeof term !== "string" || term.length > 150) return [];
  if (typeof customerName !== "string" || customerName.length > 150 ||
      (type === "Existing Customer Service" && (!term.trim() || !customerName.trim()))) return [];
  return lookupServiceDevices(type,term,false,type === "Existing Customer Service" ? "model" : "any",customerName).filter((device)=>actor.role==="Owner / Super Admin"||canUseLocation(actor,device.location)).map((device) => ({
    ...device,
    history:deviceHistory(device).filter((item)=>canUseLocation(actor,item.location)),
    transferIssue:type === "Internal Service" && device.token ? pendingTransferIssues(device.token)[0] : undefined,
    requiresServiceMove:type === "Internal Service" && internalServiceMoveRequired(device),
  }));
}

export async function findServicePartSource(token: string) {
  const actor = await readAdminSession();
  if (!actor || !canViewWorkspaceService(actor) || !hasWorkspacePermission(actor,"Service & QC","Create") || typeof token !== "string" || token.length > 100) return null;
  const part=findPartSource(token.trim());
  return part&&canUseLocation(actor,part.location)?part:null;
}

function refresh(id: string) {
  revalidatePath("/admin");
  revalidatePath("/admin/transactions");
  revalidatePath("/admin/service");
  revalidatePath("/admin/reports");
  revalidatePath("/admin/finance");
  revalidatePath("/admin/administration/payments");
  revalidatePath("/admin/administration/payments/[account]","page");
  capturePriceListChanges();
  revalidatePath("/admin/price-list");
  revalidatePath("/admin/audit");
  revalidatePath("/admin/inventory");
  revalidatePath("/admin/inventory/quantity");
  revalidatePath("/admin/sales/new");
  return { saved:id };
}

export async function saveServiceIntakeDraft(scope:string,draft:ServiceIntakeDraft) {
  const actor=await readAdminSession();
  const type=draft?.type;
  if(!actor||!canViewWorkspaceService(actor)||!hasWorkspacePermission(actor,"Service & QC","Create")||
    !type||!serviceTypes.includes(type)||scope&&scope!==type||typeof draft.id!=="string"||!/^SVC-[0-9A-F]{20}$/.test(draft.id)||
    !draft.fields||typeof draft.fields!=="object"||Object.values(draft.fields).some(value=>typeof value!=="string")||
    draft.fields.location&&!canUseLocation(actor,draft.fields.location)){
    return {error:"The service draft could not be saved. Check the service type and location."};
  }
  if(!saveOperationDraft(actor.id,"service-intake:"+scope,draft.id,draft))return {error:"The service draft is too large."};
  revalidatePath("/admin/service");
  return {draftSaved:true};
}

export async function receiveServiceAction(_: ServiceResult, form: FormData): Promise<ServiceResult> {
  const actor = await readAdminSession();
  const type = form.get("type") as ServiceType;
  if (!actor || !canViewWorkspaceService(actor)) return { error:"Workspace service access is required." };
  if (!serviceTypes.includes(type)) return { error:"Select a service type." };
  try {
    const id=receiveService(actor,type,form);
    clearOperationDraft(actor.id,id);
    return refresh(id);
  } catch (error) {
    return { error:serviceError(error) };
  }
}

export async function saveServiceWorkDraft(jobId:string,operation:"work"|"complete",draft:ServiceWorkDraft) {
  const actor=await readAdminSession();
  if(!actor||!canViewWorkspaceService(actor)||!["work","complete"].includes(operation)||!draft||
    typeof draft.request!=="string"||!/^[a-f0-9-]{36}$/i.test(draft.request)||!Array.isArray(draft.entries)||
    draft.entries.length>2000||draft.entries.some(entry=>!Array.isArray(entry)||entry.length!==2||entry.some(value=>typeof value!=="string"))){
    return {error:"The service draft could not be saved."};
  }
  const saved=serviceJob(jobId);
  if(!saved||!canUseLocation(actor,saved.job.intake.location)||!serviceOperations(actor,saved.job).includes(operation)||
    String(saved.job.version)!==draft.version)return {error:"The service job changed. Reload it before saving a draft."};
  if(!saveOperationDraft(actor.id,`service-work:${jobId}:${operation}`,draft.request,draft))return {error:"The service draft is too large."};
  revalidatePath("/admin/service");
  return {draftSaved:true};
}

export async function changeServiceAction(job: string, operation: Operation | "correct", _: ServiceResult, form: FormData): Promise<ServiceResult> {
  const actor = await readAdminSession();
  if (!actor || !canViewWorkspaceService(actor)) return { error:"Workspace service access is required." };
  if (operation !== "correct" && !Object.hasOwn(operationFields,operation)) return { error:"Choose a service action." };
  try {
    changeService(actor,job,operation,form);
    clearOperationDraft(actor.id,String(form.get("request")??""));
    refresh(job);
  } catch (error) {
    return { error:serviceError(error) };
  }
  if(operation==="correct"){
    const qcWorkspace=form.get("qcWorkspace")==="1";
    redirect("/admin/service?"+new URLSearchParams(qcWorkspace?{qc:"1",job,history:"1"}:{job})+
      (qcWorkspace?"#service-history":""),RedirectType.replace);
  }
  return {saved:job};
}

export async function deleteServiceAction(job:string, _:ServiceResult, form:FormData): Promise<ServiceResult> {
  if (form.get("confirmPermanentDelete") !== "confirmed") return {error:"Confirm permanent deletion to continue."};
  const actor = await readAdminSession();
  if (!actor) return {error:"Workspace service access is required."};
  let reversedQC=false;
  try {
    reversedQC=deleteServiceJob(actor,job,form)==="qc";
    refresh(job);
  } catch (error) {
    return {error:serviceError(error)};
  }
  const destination=form.get("returnTo");
  redirect(reversedQC ? "/admin/service?qc=1&status=pending&reopened=1"
    : destination==="qc" ? "/admin/service?qc=1&deleted=1"
    : destination==="customer" ? "/admin/service?receive=1"
    : "/admin/service?entry=1",RedirectType.replace);
}
