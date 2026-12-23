import { NextResponse,type NextRequest } from "next/server";
import { matchingSubmenus } from "@/app/admin/workspace-menu";
import { workspaceSession } from "@/lib/admin-workspace.mjs";
import { employeeSubmenus } from "@/lib/employee-navigation";

export function proxy(request:NextRequest) {
  const {pathname,searchParams}=request.nextUrl;
  const matches=matchingSubmenus(pathname,searchParams);
  if(!matches.length)return NextResponse.next();
  const token=request.cookies.get("ipro_workspace")?.value;
  const actor=token?workspaceSession(token):undefined;
  const permitted=actor?employeeSubmenus(actor):undefined;
  if(!permitted||matches.some(href=>permitted.includes(href)))return NextResponse.next();
  if(request.method!=="GET"&&request.method!=="HEAD")return new NextResponse("Submenu access is required.",{status:403});
  return NextResponse.redirect(new URL("/admin",request.url));
}

export const config={matcher:"/admin/:path*"};
