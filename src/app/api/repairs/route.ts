import { serviceCaseIntakeFields } from "@/lib/service-case-input";
import { resolveAmcCaseSelection } from "@/lib/amc-object-intake";
import { isFullyCovered, nextCaseStep, previousServiceStep } from "@/lib/amc-policy";
import { billableServiceSubtotal, captureCaseCoverage, readCaseCoverage, saveCaseCoverage } from "@/lib/amc-records";
import { auditedSalesWrite, recordAuditActor } from "@/lib/sales-audit";
import {accessibleJobIds,canAccessServiceCase} from "@/lib/record-sharing";
import {saveNewCustomValues} from "@/lib/new-custom-values";
import {validateStandardOverrides} from "@/lib/standard-field-overrides";
import {validateRecord} from "@/lib/record-validation";
import {NextRequest,NextResponse} from "next/server";
import {Prisma} from "@prisma/client";
import {prisma} from "@/lib/prisma";
import {authorizeAll} from "@/lib/request-access";
import {assertStaffFieldEdits,canReadStaffFields,filterStaffRecord,filterStaffResponse} from "@/lib/staff-field-access";
import {saveRecordCustomValues} from "@/lib/save-record-custom-values";
import type {PermissionObject} from "@/lib/permissions";
export const dynamic="force-dynamic";
const fail=(error:string,status=400)=>NextResponse.json({error},{status});
const decimal=(v:unknown)=>{if(!/^\d{1,10}(\.\d{1,2})?$/.test(String(v)))throw new Error("Invalid amount");return new Prisma.Decimal(String(v))};
const next:Record<string,string>={RECEIVED:"DIAGNOSIS",DIAGNOSIS:"AWAITING_APPROVAL",AWAITING_APPROVAL:"APPROVED",APPROVED:"REPAIR",REPAIR:"QUALITY_CHECK",QUALITY_CHECK:"READY_FOR_PICKUP",READY_FOR_PICKUP:"DELIVERED"};
export async function GET(r:NextRequest){
 const objects=["ServiceCase","Customer","Asset","JobCard","Staff","Product","Stock","Branch","Invoice"].map(object=>({object:object as PermissionObject,action:"READ" as const}));
 const auth=await authorizeAll(r,objects);
 if(!auth.allowed)return fail(auth.status===401?"Unauthorized":"Forbidden",auth.status);
 if(auth.access.kind==="staff"&&!canReadStaffFields(auth.access.user,[["Customer","name"],["Customer","phone"],["ServiceCase","issue"],["ServiceCase","status"],["ServiceCase","priority"],["ServiceCase","estimate"],["Asset","brand"],["Asset","model"],["Asset","serialNumber"],["Asset","condition"],["Asset","receivedAccessories"],["JobCard","diagnosis"],["JobCard","notes"],["JobCard","laborCost"],["JobCard","status"],["JobCard","technicianId"],["Staff","name"],["Product","name"],["Product","sku"],["Product","price"],["Product","cost"],["Stock","qty"],["Stock","reserved"],["Stock","branchId"],["Branch","name"],["Invoice","number"]]))return fail("Forbidden",403);
 try{
  const scopedIds=auth.access.kind==="staff"?await accessibleJobIds(prisma,auth.access.user):null;
  const [customers,cases,technicians,products,branches]=await Promise.all([
   prisma.customer.findMany({where:scopedIds===null?undefined:{cases:{some:{jobs:{some:{id:{in:scopedIds}}}}}},select:{id:true,name:true,phone:true}}),
   prisma.serviceCase.findMany({where:scopedIds===null?undefined:{jobs:{some:{id:{in:scopedIds}}}},include:{customer:true,asset:true,jobs:{...(scopedIds===null?{}:{where:{id:{in:scopedIds}}}),include:{technician:true,parts:{include:{product:true}}}},invoices:true},orderBy:{createdAt:"desc"}}),
   prisma.staff.findMany({where:{active:true,role:"TECHNICIAN"}}),
   prisma.product.findMany({where:{active:true},include:{stocks:true}}),
   prisma.branch.findMany(),
  ]);
  const coverage = await readCaseCoverage(prisma, cases.map(row => row.id));
  const result={customers,cases,technicians,products,branches,canManageAmc:auth.access.kind==="admin"};
  const visible=auth.access.kind==="staff"?filterStaffResponse(auth.access.user,result,{customers:"Customer",cases:"ServiceCase",technicians:"Staff",products:"Product",branches:"Branch"}):result;
  const termsVisible=auth.access.kind==="admin"||canReadStaffFields(auth.access.user,[["ServiceCase","estimate"]]);
  return NextResponse.json({...visible,cases:visible.cases.map(row=>({
   ...row,amcCovered:coverage.has(row.id),coverage:termsVisible?coverage.get(row.id)??null:null,
  }))},{headers:{"Cache-Control":"no-store"}});
 }catch{return fail("Database unavailable",503)}
}
export async function POST(r:NextRequest){
 if(r.headers.get("origin")!==r.nextUrl.origin)return fail("Invalid origin",403);
 try{
  const x=await r.json();
  const labService=x.serviceType==="LAB";
  if(x.serviceType!==undefined&&!["AMC","LAB"].includes(x.serviceType))return fail("Choose AMC Service or Lab Service.");
  if((labService&&(x.amcId||x.amcDeviceId))||(x.serviceType==="AMC"&&(!x.amcId||!x.amcDeviceId)))return fail("Choose the device for the selected service type.");
  const amcSelection=Boolean(x.amcId||x.amcDeviceId);
  if(amcSelection&&(x.action!=="create"||x.assetId||
   typeof x.amcId!=="string"||typeof x.amcDeviceId!=="string"||!x.amcId||!x.amcDeviceId))
   return fail("Select both an AMC and its Device.");
  const requirements=x.action==="create"
   ?[{object:"ServiceCase" as const,action:"CREATE" as const},{object:"Asset" as const,action:x.assetId?"READ" as const:"CREATE" as const},{object:"JobCard" as const,action:"CREATE" as const},{object:"Customer" as const,action:"READ" as const}]
   :x.action==="addTask"
    ?[{object:"ServiceCase" as const,action:"EDIT" as const},{object:"JobCard" as const,action:"CREATE" as const}]
    :x.action==="editCase"
    ?[{object:"ServiceCase" as const,action:"EDIT" as const}]
    :x.action==="followUp"||x.action==="assignTechnician"
    ?[{object:"ServiceCase" as const,action:"EDIT" as const},{object:"JobCard" as const,action:"EDIT" as const}]
    :x.action==="details"
    ?[{object:"ServiceCase" as const,action:"EDIT" as const},{object:"JobCard" as const,action:"EDIT" as const}]
    :x.action==="part"
     ?[{object:"JobCard" as const,action:"EDIT" as const},{object:"Stock" as const,action:"EDIT" as const},{object:"Stock" as const,action:"READ" as const},{object:"Product" as const,action:"READ" as const},{object:"Branch" as const,action:"READ" as const}]
     :x.action==="invoice"
      ?[{object:"ServiceCase" as const,action:"READ" as const},{object:"Invoice" as const,action:"CREATE" as const}]
      :x.action==="advance"||x.action==="returnStep"
       ?[{object:"ServiceCase" as const,action:"EDIT" as const},{object:"JobCard" as const,action:"EDIT" as const}]:[];
  if(!requirements.length)return fail("Invalid action");
  const auth=await authorizeAll(r,requirements);
  if(!auth.allowed)return fail(auth.status===401?"Unauthorized":"Forbidden",auth.status);
  const staffUser=auth.access.kind==="staff"?auth.access.user:undefined;
  if(staffUser&&amcSelection)return fail("Access to AMC custom records requires an administrator.",403);
  if(staffUser&&x.action==="addTask")return fail("Administrator access required",403);
  if(staffUser&&x.action!=="create"&&!await canAccessServiceCase(prisma,staffUser,String(x.id||"")))return fail("Forbidden: record access required",403);
  if(staffUser&&x.action==="create"){
   if(!x.assetId)assertStaffFieldEdits(staffUser,"Asset",["customerId","brand","model","serialNumber","condition","receivedAccessories"]);
   assertStaffFieldEdits(staffUser,"ServiceCase",["customerId","assetId","issue","status","priority",...(x.estimate!==undefined&&x.estimate!==""?["estimate"]:[])]);
   assertStaffFieldEdits(staffUser,"JobCard",["caseId","status","laborCost"]);
  }
  if(staffUser&&x.action==="editCase")assertStaffFieldEdits(staffUser,"ServiceCase",["issue","priority"]);
  if(staffUser&&x.action==="assignTechnician")assertStaffFieldEdits(staffUser,"JobCard",["technicianId"]);
  if(staffUser&&x.action==="followUp")assertStaffFieldEdits(staffUser,"JobCard",["notes"]);
  if(staffUser&&x.action==="details"){
   assertStaffFieldEdits(staffUser,"JobCard",["diagnosis","notes","laborCost","technicianId"]);
   assertStaffFieldEdits(staffUser,"ServiceCase",["estimate"]);
  }
  if(staffUser&&x.action==="part"){
   assertStaffFieldEdits(staffUser,"Stock",["qty"]);
   if(!canReadStaffFields(staffUser,[["Product","active"],["Product","price"],["Stock","qty"],["Stock","reserved"]]))return fail("Forbidden",403);
  }
  if(staffUser&&x.action==="invoice")assertStaffFieldEdits(staffUser,"Invoice",["number","customerId","caseId","subtotal","tax","discount","total","status"]);
  if(staffUser&&(x.action==="advance"||x.action==="returnStep")){
   assertStaffFieldEdits(staffUser,"ServiceCase",["status","approvedAt"]);
   assertStaffFieldEdits(staffUser,"JobCard",["status","deliveredAt"]);
  }
  const result=await auditedSalesWrite(auth.access,async tx=>{
if(x.action==="create"){
 const brand=String(x.brand||"").trim(),customerId=String(x.customerId||"");
 if(!customerId||(!x.assetId&&!amcSelection&&!brand))throw Error("Validation: Customer and device are required.");
 const fields=await serviceCaseIntakeFields(tx,x);
 let asset;
 const selected=amcSelection?await resolveAmcCaseSelection(tx,customerId,x.amcId,x.amcDeviceId):null;
 if(selected){
  asset=selected.asset;
  if(!asset){
   asset=await tx.asset.create({data:{
    customerId,brand:"Unspecified brand",
    serialNumber:selected.device.serialNumber,
   }});
   await saveNewCustomValues(tx,"Asset",asset.id,x.assetCustomValues);
   await validateRecord(tx,"Asset",asset);
  }
 }else if(x.assetId){
  const scoped=staffUser?await accessibleJobIds(tx,staffUser):null;
  asset=await tx.asset.findFirst({where:{id:String(x.assetId),customerId,
   ...(scoped&&{cases:{some:{jobs:{some:{id:{in:scoped}}}}}})}});
  if(!asset)throw Error("Select a device assigned to this customer.");
 }else{
  const serialNumber=String(x.serialNumber||"").trim();
  const candidates=serialNumber?await tx.asset.findMany({
   where:{customerId,serialNumber:{equals:serialNumber,mode:"insensitive"}},take:2,
  }):[];
  if(candidates.length>1)throw Error("More than one registered asset has this serial number. Resolve the duplicate before creating a case.");
  if(candidates.length&&!labService)throw Error("This serial number is already registered. Select the existing device.");
  if(candidates.length&&staffUser){
   const allowed=staffUser.permissions.includes("Asset:READ");
   const scoped=await accessibleJobIds(tx,staffUser);
   if(!allowed||(scoped&&!await tx.serviceCase.count({where:{assetId:candidates[0].id,jobs:{some:{id:{in:scoped}}}}})))throw Error("Record access required");
  }
  asset=candidates[0];
  if(!asset){
   asset=await tx.asset.create({data:{customerId,brand,model:String(x.model||""),serialNumber,condition:String(x.condition||""),receivedAccessories:String(x.accessories||"")}});
   await saveNewCustomValues(tx,"Asset",asset.id,x.assetCustomValues,staffUser);
   await validateRecord(tx,"Asset",asset);
  }
 }
 const serviceCase=await tx.serviceCase.create({data:{customerId,assetId:asset.id,...fields,jobs:{create:{}}}});
 const coverage=selected?.coverage??(labService?null:await captureCaseCoverage(tx,serviceCase.id,customerId,asset.id,serviceCase.createdAt));
 if(selected)await saveCaseCoverage(tx,serviceCase.id,selected.coverage);
 if(typeof x.expectedContractId==="string"&&(coverage?.contractId??"")!==x.expectedContractId){
  throw Error("AMC coverage changed. Refresh the device list before creating this case.");
 }
 await saveNewCustomValues(tx,"ServiceCase",serviceCase.id,x.caseCustomValues,staffUser);
 const job=await tx.jobCard.findFirstOrThrow({where:{caseId:serviceCase.id}});
 await saveNewCustomValues(tx,"JobCard",job.id,x.jobCustomValues,staffUser);
 await validateRecord(tx,"JobCard",job);
 return validateRecord(tx,"ServiceCase",serviceCase);
}
if(staffUser&&!await canAccessServiceCase(tx,staffUser,String(x.id||"")))throw Error("Record access required");
const c=await tx.serviceCase.findUniqueOrThrow({where:{id:String(x.id)},include:{jobs:{include:{parts:true}},invoices:true}});
if(x.action==="addTask"){
 if(c.jobs.length||["DELIVERED","CANCELLED","COMPLETED","CLOSED"].includes(c.status))throw Error("An open case without a repair task is required.");
 const job=await tx.jobCard.create({data:{caseId:c.id,status:c.status}});
 if(c.assetId&&!(await readCaseCoverage(tx,[c.id])).has(c.id))await captureCaseCoverage(tx,c.id,c.customerId,c.assetId,c.createdAt);
 await tx.auditLog.create({data:{action:"REPAIR_TASK_CREATED",entity:"ServiceCase",entityId:c.id,actorId:recordAuditActor(auth.access),after:{jobId:job.id}}});
 return validateRecord(tx,"JobCard",job);
}
if(x.action==="editCase"){
 if(["DELIVERED","CANCELLED","COMPLETED","CLOSED"].includes(c.status))throw Error("Closed cases cannot be edited.");
 const issue=String(x.issue||"").trim();
 if(issue.length>2000||!["NORMAL","HIGH","URGENT"].includes(x.priority))throw Error("Enter a reported issue and valid priority.");
 const edited=await tx.serviceCase.update({where:{id:c.id},data:{issue,priority:x.priority}});
 await tx.auditLog.create({data:{action:"REPAIR_CASE_EDITED",entity:"ServiceCase",entityId:c.id,actorId:recordAuditActor(auth.access),
  before:{issue:c.issue,priority:c.priority},after:{issue,priority:x.priority}}});
 return validateRecord(tx,"ServiceCase",edited);
}
const coverage=(await readCaseCoverage(tx,[c.id])).get(c.id);
const job=x.jobId?c.jobs.find(j=>j.id===x.jobId):c.jobs[0];
if(!job||(staffUser&&staffUser.role==="TECHNICIAN"&&!(await accessibleJobIds(tx,staffUser))?.includes(job.id)))throw Error("Job missing");
if(x.action==="assignTechnician"){
 if(!next[c.status])throw Error("Closed cases cannot be edited.");
 const technicianId=typeof x.technicianId==="string"?x.technicianId:"";
 if(!await tx.staff.findFirst({where:{id:technicianId,active:true,role:"TECHNICIAN"}}))throw Error("Invalid technician");
 await tx.jobCard.update({where:{id:job.id},data:{technicianId}});
 await tx.auditLog.create({data:{action:"REPAIR_TECHNICIAN_ASSIGNED",entity:"ServiceCase",entityId:c.id,
  actorId:recordAuditActor(auth.access),before:{technicianId:job.technicianId},after:{technicianId},
 }});
 return {ok:true};
}
if(x.action==="followUp"){
 if(!next[c.status])throw Error("Closed cases cannot be edited.");
 const note=typeof x.note==="string"?x.note.trim():"";
 if(!note||note.length>2000)throw Error("Enter a follow-up note of up to 2000 characters.");
 const entry=new Date().toISOString()+" · "+note;
 await tx.jobCard.update({where:{id:job.id},data:{notes:job.notes?job.notes+"\n"+entry:entry}});
 return {ok:true};
}
if(x.action==="details"){if(!["RECEIVED","DIAGNOSIS","AWAITING_APPROVAL"].includes(c.status))throw new Error("Diagnosis locked after approval");
const estimate=isFullyCovered(coverage)?new Prisma.Decimal(0):decimal(x.estimate),laborCost=decimal(x.laborCost);
if(coverage){
 const visitFee=new Prisma.Decimal(coverage.visitFee), billableLabour=coverage.coversLabour?new Prisma.Decimal(0):laborCost;
 const minimum=visitFee.add(billableLabour);
 if(estimate.lt(minimum))throw Error(`Validation: Customer estimate must be at least ₹${minimum.toFixed(2)} (AMC visit fee ₹${visitFee.toFixed(2)} + billable labour ₹${billableLabour.toFixed(2)}).`);
}
if(x.technicianId&&!await tx.staff.findFirst({where:{id:String(x.technicianId),active:true,role:"TECHNICIAN"}}))throw new Error("Invalid technician");await tx.jobCard.update({where:{id:job.id},data:{diagnosis:String(x.diagnosis||""),...(typeof x.notes==="string"&&{notes:x.notes}),laborCost,technicianId:x.technicianId?String(x.technicianId):null}});return validateRecord(tx,"ServiceCase",await tx.serviceCase.update({where:{id:c.id},data:{estimate}}))}
if(x.action==="part"){if(c.status!=="REPAIR"||!c.approvedAt)throw new Error("Parts require approved repair");const qty=Number(x.qty);if(!Number.isSafeInteger(qty)||qty<1||qty>1000000)throw new Error("Invalid quantity");if(!/^[a-zA-Z0-9-]{16,80}$/.test(String(x.requestId||"")))throw new Error("Invalid request reference");const key="repair.part."+String(x.requestId);const prior=await tx.businessSetting.findUnique({where:{key}});if(prior)return {ok:true};const p=await tx.product.findUniqueOrThrow({where:{id:String(x.productId)}});const stock=await tx.stock.findUnique({where:{productId_branchId:{productId:p.id,branchId:String(x.branchId)}}});if(!p.active||!stock||stock.qty-stock.reserved<qty)throw new Error("Insufficient available stock");await tx.stock.update({where:{id:stock.id},data:{qty:{decrement:qty}}});const part=await tx.partUsage.create({data:{jobId:job.id,productId:p.id,qty,cost:p.price}});await tx.businessSetting.create({data:{key,value:part.id}});await tx.auditLog.create({data:{action:"REPAIR_PART_USED",entity:"JobCard",entityId:job.id,after:{productId:p.id,qty,branchId:String(x.branchId)}}});return part}
if(x.action==="invoice"){if(!["READY_FOR_PICKUP","DELIVERED"].includes(c.status)||c.invoices.length)throw new Error("Ready unbilled repair required");const subtotal=billableServiceSubtotal(c.jobs,coverage);if(coverage&&subtotal.eq(0))throw Error("This AMC service has no billable charges.");const rate=decimal(x.taxRate??0);if(rate.gt(100))throw new Error("Invalid tax rate");const tax=subtotal.mul(rate).div(100).toDecimalPlaces(2);return validateRecord(tx,"Invoice",await tx.invoice.create({data:{number:"INV-"+crypto.randomUUID(),customerId:c.customerId,caseId:c.id,subtotal,tax,total:subtotal.add(tax),status:subtotal.add(tax).eq(0)?"PAID":"UNPAID"}}))}
if(x.action==="returnStep"){
 const status=previousServiceStep[c.status];
 if(!status||c.invoices.length)throw Error("This case cannot return to an earlier step.");
 const clearApproval=["RECEIVED","DIAGNOSIS","AWAITING_APPROVAL"].includes(status);
 const changed=await tx.serviceCase.updateMany({where:{id:c.id,status:c.status},data:{status,...(clearApproval&&{approvedAt:null})}});
 if(changed.count!==1)throw Error("Repair already changed");
 await validateRecord(tx,"ServiceCase",await tx.serviceCase.findUniqueOrThrow({where:{id:c.id}}));
 await tx.jobCard.updateMany({where:{caseId:c.id},data:{status}});
 await tx.auditLog.create({data:{action:"REPAIR_STEP_RETURNED",entity:"ServiceCase",entityId:c.id,actorId:recordAuditActor(auth.access),
  before:{status:c.status},after:{status}}});
 return {status};
}
if(x.action!=="advance"||!next[c.status])throw Error("Invalid repair transition");
const covered=isFullyCovered(coverage);
const fromIntake=["RECEIVED","DIAGNOSIS"].includes(c.status);
const simplified=x.simple===true;
const autoApprove=covered&&(simplified?fromIntake:c.status==="DIAGNOSIS");
const status=simplified?nextCaseStep(c.status,covered)?.status:autoApprove?"APPROVED":next[c.status];
if(!status)throw Error("Invalid repair transition");
if((status==="AWAITING_APPROVAL"||autoApprove||simplified&&c.status==="AWAITING_APPROVAL")&&(!job.diagnosis?.trim()||c.estimate===null))throw Error("Diagnosis and estimate required");
if(status==="REPAIR"&&(!job.technicianId||!await tx.staff.findFirst({where:{id:job.technicianId,active:true,role:"TECHNICIAN"}})))throw Error("Active technician required");
const recordsApproval=simplified?c.status==="AWAITING_APPROVAL":status==="APPROVED"&&!autoApprove;
if(recordsApproval&&x.confirmApproval!==true)throw Error("Confirm customer approval");
if(simplified&&status==="READY_FOR_PICKUP"&&x.confirmComplete!==true)throw Error("Confirm the service and quality check are complete.");
const changed=await tx.serviceCase.updateMany({where:{id:c.id,status:c.status},data:{status,
 ...(status==="APPROVED"||recordsApproval||autoApprove?{approvedAt:new Date()}:{}),
}});
if(changed.count!==1)throw Error("Repair already changed");
await validateRecord(tx,"ServiceCase",await tx.serviceCase.findUniqueOrThrow({where:{id:c.id}}));
await tx.jobCard.updateMany({where:{caseId:c.id},data:{status,...(status==="DELIVERED"?{deliveredAt:new Date()}:{})}});
await tx.auditLog.create({data:{action:"REPAIR_"+status,entity:"ServiceCase",entityId:c.id,actorId:recordAuditActor(auth.access),
 before:{status:c.status},after:{status,autoApprovedByCoverage:autoApprove},
}});
return {status};
},{isolationLevel:"Serializable"});const safeResult=staffUser?(x.action==="part"?(result&&typeof result==="object"&&"id" in result?{id:result.id}:result):filterStaffRecord(staffUser,x.action==="invoice"?"Invoice":"ServiceCase",result)):result;return NextResponse.json(safeResult)}catch(e){return fail(e instanceof Error&&((/^(Validation:|Invalid value:|Unknown field:)| is required$/.test(e.message))||["Invalid amount","Customer, device and reported issue are required.","Select a device assigned to this customer.","Select an AMC that belongs to this customer.","Select a device linked to this AMC.","Select an active AMC with valid coverage dates and visit fee.","Enter the PC serial number on the Device record before creating a case.","More than one registered asset has this serial number. Resolve the duplicate before creating a case.","This serial number is already registered. Select the existing device.","An open case without a repair task is required.","AMC coverage changed. Refresh the device list before creating this case.","Closed cases cannot be edited.","Enter a reported issue and valid priority.","This AMC service has no billable charges.","Record access required","Job missing","Diagnosis locked after approval","Invalid technician","Parts require approved repair","Invalid quantity","Invalid request reference","Insufficient available stock","Ready unbilled repair required","Invalid tax rate","Invalid repair transition","This case cannot return to an earlier step.","Diagnosis and estimate required","Active technician required","Confirm customer approval","Confirm the service and quality check are complete.","Enter a follow-up note of up to 2000 characters.","Repair already changed","Field edit permission required"].includes(e.message))?e.message:"Repair operation failed. Check records or retry.",e instanceof Error&&["Field edit permission required","Record access required"].includes(e.message)?403:409)}}
