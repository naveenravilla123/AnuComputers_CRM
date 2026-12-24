import {newCaseWork,saveCaseWork} from "@/lib/service-case-work";
import { serviceCaseIntakeFields } from "@/lib/service-case-input";
import { captureCaseCoverage } from "@/lib/amc-records";
import { accessibleJobIds, accessibleStandaloneCaseIds } from "@/lib/record-sharing";
import { auditedSalesWrite } from "@/lib/sales-audit";
import {validateRecord} from "@/lib/record-validation";
import {NextRequest,NextResponse} from "next/server";
import {prisma} from "@/lib/prisma";
import {authorizeAll} from "@/lib/request-access";
import {assertStaffFieldEdits,filterStaffRecord} from "@/lib/staff-field-access";
export const dynamic="force-dynamic";
export async function GET(request:NextRequest){const auth=await authorizeAll(request,[{object:"ServiceCase",action:"READ"},{object:"Customer",action:"READ"}]);if(!auth.allowed)return NextResponse.json({error:auth.status===401?"Unauthorized":"Forbidden"},{status:auth.status});const staff=auth.access.kind==="staff"?auth.access.user:null;try{const jobs=staff?await accessibleJobIds(prisma,staff):null;const cases=staff&&jobs!==null?await accessibleStandaloneCaseIds(prisma,staff):null;const rows=await prisma.serviceCase.findMany({where:jobs===null?undefined:{OR:[{id:{in:cases??[]}},{jobs:{some:{id:{in:jobs}}}}]},take:100,orderBy:{createdAt:"desc"},include:{customer:true,asset:true}});return NextResponse.json(staff?rows.map(row=>filterStaffRecord(staff,"ServiceCase",row)):rows,{headers:{"Cache-Control":"no-store"}})}catch{return NextResponse.json({error:"Database unavailable"},{status:503})}}
export async function POST(request:NextRequest){if(request.headers.get("origin")!==request.nextUrl.origin)return NextResponse.json({error:"Invalid origin"},{status:403});try{const x=await request.json();const requirements=[{object:"ServiceCase" as const,action:"CREATE" as const},{object:"Customer" as const,action:"READ" as const},...(x.assetId?[{object:"Asset" as const,action:"READ" as const}]:[])];const auth=await authorizeAll(request,requirements);if(!auth.allowed)return NextResponse.json({error:auth.status===401?"Unauthorized":"Forbidden"},{status:auth.status});const staff=auth.access.kind==="staff"?auth.access.user:undefined;if(staff){assertStaffFieldEdits(staff,"ServiceCase",["customerId","issue","priority",...(x.assetId?["assetId"]:[]),...(x.estimate!==undefined&&x.estimate!==""?["estimate"]:[])]);}if(!x.customerId)return NextResponse.json({error:"Customer is required"},{status:400});const serviceCase=await auditedSalesWrite(auth.access,async tx=>{
 const customerId=String(x.customerId),assetId=x.assetId?String(x.assetId):null;
 if(assetId){
  const scoped=staff?await accessibleJobIds(tx,staff):null;
  const asset=await tx.asset.findFirst({where:{id:assetId,customerId,...(scoped&&{cases:{some:{jobs:{some:{id:{in:scoped}}}}}})}});
  if(!asset)throw Error("Validation: Select a device assigned to this customer.");
 }
 const fields=await serviceCaseIntakeFields(tx,x);
 const created=await tx.serviceCase.create({data:{customerId,assetId,...fields}});
 await saveCaseWork(tx,created.id,newCaseWork(null,staff?.id));
 if(assetId)await captureCaseCoverage(tx,created.id,customerId,assetId,created.createdAt);
 return validateRecord(tx,"ServiceCase",created);
},{isolationLevel:"Serializable"});return NextResponse.json(staff?filterStaffRecord(staff,"ServiceCase",serviceCase):serviceCase,{status:201})}catch(e){if(e instanceof Error&&e.message.startsWith("Validation:"))return NextResponse.json({error:e.message},{status:400});if(e instanceof Error&&e.message==="Field edit permission required")return NextResponse.json({error:"Forbidden: field edit permission required"},{status:403});return NextResponse.json({error:"Unable to create service case"},{status:500})}}
