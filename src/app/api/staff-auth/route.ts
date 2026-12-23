import {systemAdministratorProfile} from "@/lib/admin-profile";
import {signStaffAdminEnvelope} from "@/lib/session";
import {NextRequest,NextResponse} from "next/server";
import {prisma} from "@/lib/prisma";
import {verifyStaffPassword} from "@/lib/staff-password";
import {issueStaffSession,getStaffSession,revokeStaffSession} from "@/lib/staff-session";
import {staffAttemptKey} from "@/lib/staff-signin-attempt";
export const runtime="nodejs";
export const dynamic="force-dynamic";
const fail=(error:string,status=401)=>NextResponse.json({error},{status});
const headers={"Cache-Control":"no-store"};
export async function GET(r:NextRequest){try{const user=await getStaffSession(r.cookies.get("anu_staff_session")?.value);if(!user)return fail("Unauthorized");const staff=await prisma.staff.findUniqueOrThrow({where:{id:user.id},select:{name:true,email:true}});return NextResponse.json({...user,...staff},{headers})}catch{return fail("Unavailable",503)}}
export async function POST(r:NextRequest){if(r.headers.get("origin")!==r.nextUrl.origin)return fail("Invalid origin",403);try{const x=await r.json();if(x.action==="logout"){await revokeStaffSession(r.cookies.get("anu_staff_session")?.value);const response=NextResponse.json({ok:true});response.cookies.delete("anu_staff_session");return response}const email=String(x.email||"").trim().toLowerCase(),password=String(x.password||"");if(email.length>254||password.length>256||!email||!password)return fail("Invalid credentials");const key=staffAttemptKey(email);const allowed=await prisma.$transaction(async tx=>{const row=await tx.businessSetting.findUnique({where:{key}});const v=row?.value as {count?:number;until?:number}|null;const fresh=!v?.until||v.until<=Date.now();const count=fresh?0:Number(v.count||0);if(count>=5)return false;const value={count:count+1,until:fresh?Date.now()+15*60000:v!.until!};await tx.businessSetting.upsert({where:{key},create:{key,value},update:{value}});return true},{isolationLevel:"Serializable"});if(!allowed)return fail("Too many attempts; retry in 15 minutes",429);const staff=await prisma.staff.findUnique({where:{email}});const credential=staff&&await prisma.businessSetting.findUnique({where:{key:"auth.staff."+staff.id}});if(!staff?.active||!["SALES","TECHNICIAN","INVENTORY","FINANCE"].includes(staff.role)||!await verifyStaffPassword(password,credential?.value))return fail("Invalid credentials");const token=await issueStaffSession(staff.id,credential?.value);await prisma.businessSetting.deleteMany({where:{key}});const user=await getStaffSession(token);if(!user){await revokeStaffSession(token);return fail("Invalid credentials");}
const admin=user.profileId===systemAdministratorProfile;
const response=NextResponse.json({ok:true,redirect:admin?"/":"/staff"},{headers});
const options={httpOnly:true,secure:process.env.NODE_ENV==="production",sameSite:"strict" as const,path:"/",maxAge:28800};
if(admin){response.cookies.set("anu_session",await signStaffAdminEnvelope(token),options);response.cookies.delete("anu_staff_session");}
else{response.cookies.set("anu_staff_session",token,options);response.cookies.delete("anu_session");}
return response}catch{return fail("Sign-in unavailable",503)}}
