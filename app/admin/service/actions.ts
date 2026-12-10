"use server";

import { canUseLocation,canViewWorkspaceService,hasWorkspacePermission } from "@/lib/workspace-policy.mjs";
import { revalidatePath } from "next/cache";
import { readAdminSession } from "../session";
import { serviceTypes, operationFields, type Operation, type ServiceType } from "@/lib/service-workflow";
import { changeService, deleteServiceJob, deviceHistory, findPartSource, internalServiceMoveRequired, lookupServiceDevices, pendingTransferIssues, receiveService, serviceError } from "@/lib/workspace-service";

export type ServiceResult = { error?: string; saved?: string };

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
  revalidatePath("/admin/service");
  revalidatePath("/admin/reports");
  revalidatePath("/admin/finance");
  revalidatePath("/admin/administration/payments");
  revalidatePath("/admin/administration/payments/[account]","page");
  revalidatePath("/admin/inventory");
  revalidatePath("/admin/inventory/quantity");
  revalidatePath("/admin/sales/new");
  return { saved:id };
}

export async function receiveServiceAction(_: ServiceResult, form: FormData): Promise<ServiceResult> {
  const actor = await readAdminSession();
  const type = form.get("type") as ServiceType;
  if (!actor || !canViewWorkspaceService(actor)) return { error:"Workspace service access is required." };
  if (!serviceTypes.includes(type)) return { error:"Select a service type." };
  try {
    return refresh(receiveService(actor,type,form));
  } catch (error) {
    return { error:serviceError(error) };
  }
}

export async function changeServiceAction(job: string, operation: Operation | "correct", _: ServiceResult, form: FormData): Promise<ServiceResult> {
  const actor = await readAdminSession();
  if (!actor || !canViewWorkspaceService(actor)) return { error:"Workspace service access is required." };
  if (operation !== "correct" && !Object.hasOwn(operationFields,operation)) return { error:"Choose a service action." };
  try {
    changeService(actor,job,operation,form);
    return refresh(job);
  } catch (error) {
    return { error:serviceError(error) };
  }
}

export async function deleteServiceAction(job:string, _:ServiceResult, form:FormData): Promise<ServiceResult> {
  if (form.get("confirmPermanentDelete") !== "confirmed") return {error:"Confirm permanent deletion to continue."};
  const actor = await readAdminSession();
  if (!actor) return {error:"Workspace service access is required."};
  try {
    deleteServiceJob(actor,job,form);
    return refresh(job);
  } catch (error) {
    return {error:serviceError(error)};
  }
}
