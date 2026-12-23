import { staffTokenFromAdminEnvelope } from "@/lib/session";
import { revokeStaffSession } from "@/lib/staff-session";
import {NextRequest,NextResponse} from "next/server";
export async function POST(request:NextRequest){await revokeStaffSession(staffTokenFromAdminEnvelope(request.cookies.get("anu_session")?.value));const response=NextResponse.json({ok:true});response.cookies.set("anu_session","",{path:"/",maxAge:0,httpOnly:true,secure:process.env.NODE_ENV==="production",sameSite:"strict"});return response;}
