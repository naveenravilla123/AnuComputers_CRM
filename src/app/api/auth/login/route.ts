import {NextRequest} from "next/server";
import {POST as staffSignIn} from "../../staff-auth/route";
import {NextResponse} from "next/server";
import {createHash,timingSafeEqual} from "node:crypto";
import {prisma} from "@/lib/prisma";
import {signature} from "@/lib/session";
export async function POST(req:NextRequest){
const email=process.env.CRM_ADMIN_EMAIL,password=process.env.CRM_ADMIN_PASSWORD;
if(!process.env.CRM_SESSION_SECRET||process.env.CRM_SESSION_SECRET.length<32)return NextResponse.json({error:"Administrator setup required."},{status:503});
try{const body=await req.clone().json();if(typeof body.email!=="string"||typeof body.password!=="string"||body.email.length>254||body.password.length>256)return NextResponse.json({error:"Invalid credentials"},{status:401});if(!email||body.email.trim().toLowerCase()!==email.trim().toLowerCase())return staffSignIn(req);
if(!password||password.length<12)return NextResponse.json({error:"Administrator setup required."},{status:503});
const key="auth.admin.attempt";const allowed=await prisma.$transaction(async tx=>{const row=await tx.businessSetting.findUnique({where:{key}}),v=row?.value as {until?:number;count?:number}|undefined,now=Date.now();const active=typeof v?.until==="number"&&v.until>now;const count=active?Number(v?.count||0):0;if(count>=10)return false;const value={until:active?v!.until!:now+15*60000,count:count+1};await tx.businessSetting.upsert({where:{key},create:{key,value},update:{value}});return true},{isolationLevel:"Serializable"});if(!allowed)return NextResponse.json({error:"Too many attempts. Try again later."},{status:429,headers:{"Retry-After":"900"}});const equal=(a:string,b:string)=>timingSafeEqual(createHash("sha256").update(a).digest(),createHash("sha256").update(b).digest());if(typeof body.email!=="string"||typeof body.password!=="string"||!equal(body.email.trim().toLowerCase(),email.trim().toLowerCase())||!equal(body.password,password))return NextResponse.json({error:"Invalid email or password."},{status:401});
await prisma.businessSetting.deleteMany({where:{key}});const value=String(Date.now()+8*60*60*1000)+"."+crypto.randomUUID();const response=NextResponse.json({ok:true,redirect:"/"});response.cookies.delete("anu_staff_session");response.cookies.set("anu_session",value+"."+await signature(value),{httpOnly:true,secure:process.env.NODE_ENV==="production",sameSite:"strict",path:"/",maxAge:28800});return response;
}catch{return NextResponse.json({error:"Unable to sign in."},{status:400});}}
