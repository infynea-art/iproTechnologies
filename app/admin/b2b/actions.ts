"use server";

import {revalidatePath} from "next/cache";
import {readAdminSession} from "../session";
import {b2bAccess,saveAssignment,text,updateTerritory} from "@/lib/b2b/store";
import {addGridArea,deleteGridArea,editablePlace,removeGridRow,renameGridArea,saveGridRows} from "@/lib/b2b/grid";
import type {GridInput} from "@/lib/b2b/options";

type Result={error?:string;saved?:boolean};
async function change(write:(actor:NonNullable<Awaited<ReturnType<typeof readAdminSession>>>)=>void):Promise<Result>{
  try {
    const actor=await readAdminSession();
    if(!actor||!b2bAccess(actor))return {error:"B2B access is required."};
    write(actor);
    revalidatePath("/admin/b2b");
    return {saved:true};
  }catch(error){return {error:error instanceof Error?error.message:"Unable to save the change."};}
}

export async function saveRows(area:string,rows:GridInput[],id?:number){
  return change(actor=>saveGridRows(actor,area,rows,id));
}
export async function deleteRow(area:string,id:number){
  return change(actor=>removeGridRow(actor,area,id));
}
export async function deleteArea(area:string){
  return change(actor=>deleteGridArea(actor,area));
}
export async function changeArea(id:string,operation:"add"|"rename"|"cover",_:Result,form:FormData){
  return change(actor=>{
    const name=text(form,"name");
    if(operation==="add"){
      addGridArea(actor,id,name,String(form.get("neighbours")??""));
    }else if(operation==="rename")renameGridArea(actor,id,name);
    else if(operation==="cover")updateTerritory(actor,id,"coverage",form.get("covered")==="yes"?"Covered":"In Progress");
  });
}
export async function assignEmployee(state:string,_:Result,form:FormData){
  return change(actor=>{
    editablePlace(actor,state,0);
    saveAssignment(actor,state,Number(text(form,"employee")),"primary");
  });
}
