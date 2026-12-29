import { newCaseWork, saveCaseWork, serviceWorkPrefix, type CaseDevice, type CaseWork } from "@/lib/service-case-work";
import { bootstrapAdministratorId, bootstrapAdministratorName } from "@/lib/admin-profile";
import { approvalPrefix, approverKey, mayApproveService, saveServiceApproval, type ServiceApproval } from "@/lib/service-approval";
import { adminSessionAccess } from "@/lib/session";
import { serviceCaseIntakeFields } from "@/lib/service-case-input";
import { canSelectAmc, resolveAmcCaseSelection } from "@/lib/amc-object-intake";
import { isFullyCovered, nextCaseStep, previousServiceStep } from "@/lib/amc-policy";
import { billableServiceSubtotal, captureCaseCoverage, readCaseCoverage, saveCaseCoverage } from "@/lib/amc-records";
import { auditedSalesWrite, recordAuditActor } from "@/lib/sales-audit";
import {accessibleJobIds,accessibleStandaloneCaseIds,canAccessServiceCase} from "@/lib/record-sharing";
import {saveNewCustomValues} from "@/lib/new-custom-values";
import {validateStandardOverrides} from "@/lib/standard-field-overrides";
import {validateRecord} from "@/lib/record-validation";
import {NextRequest,NextResponse} from "next/server";
import {Prisma} from "@prisma/client";
import {prisma} from "@/lib/prisma";
import {authorizeAll} from "@/lib/request-access";
import {assertStaffFieldEdits,canReadStaffField,canReadStaffFields,filterStaffRecord,filterStaffResponse} from "@/lib/staff-field-access";
import {saveRecordCustomValues} from "@/lib/save-record-custom-values";
import {resolveStaffPermissions,type PermissionObject} from "@/lib/permissions";
export const dynamic="force-dynamic";
const fail=(error:string,status=400)=>NextResponse.json({error},{status});
const decimal=(v:unknown)=>{if(!/^\d{1,10}(\.\d{1,2})?$/.test(String(v)))throw new Error("Invalid amount");return new Prisma.Decimal(String(v))};
const next:Record<string,string>={RECEIVED:"DIAGNOSIS",DIAGNOSIS:"AWAITING_APPROVAL",AWAITING_APPROVAL:"APPROVED",APPROVED:"REPAIR",REPAIR:"QUALITY_CHECK",QUALITY_CHECK:"READY_FOR_PICKUP",READY_FOR_PICKUP:"DELIVERED"};
const approvalFields: [PermissionObject,string][]=[["ServiceCase","status"],["ServiceCase","approvedAt"],["JobCard","status"],["JobCard","deliveredAt"]];
const approvalActor=(access:Parameters<typeof recordAuditActor>[0])=>
 access.kind==="admin"&&!access.actorId?bootstrapAdministratorId:recordAuditActor(access);
const canReceiveApproval=async (id:string)=>{
 if(id===bootstrapAdministratorId)return !!process.env.CRM_ADMIN_EMAIL;
 const user=await resolveStaffPermissions(id);
 return !!user&&user.role!=="TECHNICIAN"&&["ServiceCase:READ","ServiceCase:EDIT","JobCard:READ","JobCard:EDIT"].every(permission=>user.permissions.includes(permission))&&
 approvalFields.every(([entity,field])=>user.fieldPermissions.includes(entity+":"+field+":EDIT"));
};
export async function GET(r:NextRequest){
 const objects=["ServiceCase","Customer","Asset","JobCard","Staff","Product","Stock","Branch","Invoice"].map(object=>({object:object as PermissionObject,action:"READ" as const}));
 const auth=await authorizeAll(r,objects);
 if(!auth.allowed)return fail(auth.status===401?"Unauthorized":"Forbidden",auth.status);
 if(auth.access.kind==="staff"&&!canReadStaffFields(auth.access.user,[["Customer","name"],["Customer","phone"],["ServiceCase","issue"],["ServiceCase","status"],["ServiceCase","priority"],["ServiceCase","estimate"],["Asset","brand"],["Asset","model"],["Asset","serialNumber"],["Asset","condition"],["Asset","receivedAccessories"],["JobCard","diagnosis"],["JobCard","notes"],["JobCard","laborCost"],["JobCard","status"],["JobCard","technicianId"],["Staff","name"],["Product","name"],["Product","sku"],["Product","price"],["Product","cost"],["Stock","qty"],["Stock","reserved"],["Stock","branchId"],["Branch","name"],["Invoice","number"]]))return fail("Forbidden",403);
 try{
  const scopedIds=auth.access.kind==="staff"?await accessibleJobIds(prisma,auth.access.user):null;
  const standaloneIds=auth.access.kind==="staff"?await accessibleStandaloneCaseIds(prisma,auth.access.user):null;
  const caseScope=scopedIds===null?undefined:{OR:[{id:{in:standaloneIds??[]}},{jobs:{some:{id:{in:scopedIds}}}}]};
  const [customers,cases,technicians,products,branches]=await Promise.all([
   prisma.customer.findMany({where:caseScope?{cases:{some:caseScope}}:undefined,select:{id:true,name:true,phone:true}}),
   prisma.serviceCase.findMany({where:caseScope,include:{customer:true,asset:true,jobs:{...(scopedIds===null?{}:{where:{id:{in:scopedIds}}}),include:{technician:true,parts:{include:{product:true}}}},invoices:true},orderBy:{createdAt:"desc"}}),
   prisma.staff.findMany({where:{active:true,role:"TECHNICIAN"}}),
   prisma.product.findMany({where:{active:true},include:{stocks:true}}),
   prisma.branch.findMany(),
  ]);
  const coverage = await readCaseCoverage(prisma, cases.map(row => row.id));
  const [approvalRows,setting,workRows]=await Promise.all([
   prisma.businessSetting.findMany({where:{key:{in:cases.map(row=>approvalPrefix+row.id)}}}),
   prisma.businessSetting.findUnique({where:{key:approverKey}}),
   prisma.businessSetting.findMany({where:{key:{in:cases.map(row=>serviceWorkPrefix+row.id)}}}),
  ]);
  const workByCase=new Map(workRows.map(row=>[row.key.slice(serviceWorkPrefix.length),row.value as CaseWork]));
  const approvals=new Map(approvalRows.map(row=>[row.key.slice(approvalPrefix.length),row.value as ServiceApproval]));
  const admin=auth.access.kind==="admin"?await adminSessionAccess(r.cookies.get("anu_session")?.value):null;
  const actor=approvalActor(auth.access);
  const candidates=admin?await prisma.staff.findMany({where:{active:true,role:{not:"TECHNICIAN"}},select:{id:true,name:true},orderBy:{name:"asc"}}):[];
  const approverOptions=(await Promise.all(candidates.map(async user=>await canReceiveApproval(user.id)?user:null))).filter(user=>user!==null);
  if(admin&&process.env.CRM_ADMIN_EMAIL)approverOptions.unshift({id:bootstrapAdministratorId,name:bootstrapAdministratorName(null)});
  const result={customers,cases,technicians,products,branches,canManageAmc:auth.access.kind==="admin",canSelectAmc:auth.access.kind==="admin"||canSelectAmc(auth.access.user)};
  const visible=auth.access.kind==="staff"?filterStaffResponse(auth.access.user,result,{customers:"Customer",cases:"ServiceCase",technicians:"Staff",products:"Product",branches:"Branch"}):result;
  const termsVisible=auth.access.kind==="admin"||canReadStaffFields(auth.access.user,[["ServiceCase","estimate"]]);
  return NextResponse.json({...visible, ...(admin&&{approverOptions,defaultApprover:setting?.value??""}),cases:visible.cases.map(row=>{
   const work=workByCase.get(row.id);
   const read=(entity:string,field:string)=>auth.access.kind==="admin"||canReadStaffField(auth.access.user,entity,field);
   const technician=work?.technicianId?technicians.find(item=>item.id===work.technicianId):null;
   const service=work?{
    id:row.id,status:row.status,
    diagnosis:read("JobCard","diagnosis")?work.diagnosis:"",
    notes:read("JobCard","notes")?work.notes:"",
    laborCost:read("JobCard","laborCost")?work.laborCost:"0",
    technicianId:read("JobCard","technicianId")?work.technicianId:null,
    technician:read("JobCard","technicianId")&&read("Staff","name")?technician?{name:technician.name}:null:null,
    parts:termsVisible&&read("Product","price")&&read("Product","name")?work.parts:[],
   }:null;
   const device=work?.device?Object.fromEntries(Object.entries(work.device).filter(([key])=>read("Asset",key))):row.asset;
   return {
   ...row,device,service,approval:termsVisible&&approvals.has(row.id)?{
    ...approvals.get(row.id),parts:approvals.get(row.id)!.parts.filter(part=>(work&&part.jobId===row.id)||row.jobs.some(job=>job.id===part.jobId)),
   }:null,
   canApprove:row.status==="AWAITING_APPROVAL"&&termsVisible&&!!(admin||auth.access.kind==="staff")&&mayApproveService(approvals.get(row.id)?.request,actor),
   amcCovered:coverage.has(row.id),coverage:termsVisible?coverage.get(row.id)??null:null,
  }})},{headers:{"Cache-Control":"no-store"}});
 }catch{return fail("Database unavailable",503)}
}
export async function POST(r:NextRequest){
 if(r.headers.get("origin")!==r.nextUrl.origin)return fail("Invalid origin",403);
 try{
  const x=await r.json();
  if(x.action==="approvalSetup"){
   const admin=await adminSessionAccess(r.cookies.get("anu_session")?.value);
   if(!admin)return fail("Administrator access required",403);
   const id=typeof x.approverId==="string"?x.approverId:"";
   await auditedSalesWrite(admin,async tx=>{
    if(!await canReceiveApproval(id))throw Error("Validation: Select an active user with permissions to manage the Service Case and repair statuses.");
    await tx.businessSetting.upsert({where:{key:approverKey},create:{key:approverKey,value:id},update:{value:id}});
    await tx.auditLog.create({data:{action:"SERVICE_APPROVER_CONFIGURED",entity:"CRMSetup",entityId:approverKey,actorId:recordAuditActor(admin),after:{id}}});
   },{isolationLevel:"Serializable"});
   return NextResponse.json({ok:true});
  }
  const labService=x.serviceType==="LAB";
  if(x.serviceType!==undefined&&!["AMC","LAB"].includes(x.serviceType))return fail("Choose AMC Service or Lab Service.");
  if((labService&&(x.amcId||x.amcDeviceId))||(x.serviceType==="AMC"&&(!x.amcId||!x.amcDeviceId)))return fail("Choose the device for the selected service type.");
  const amcSelection=Boolean(x.amcId||x.amcDeviceId);
  if(amcSelection&&(x.action!=="create"||x.assetId||
   typeof x.amcId!=="string"||typeof x.amcDeviceId!=="string"||!x.amcId||!x.amcDeviceId))
   return fail("Select both an AMC and its Device.");
  const requirements=x.action==="create"
   ?[{object:"ServiceCase" as const,action:"CREATE" as const},{object:"Customer" as const,action:"READ" as const},...(x.assetId?[{object:"Asset" as const,action:"READ" as const}]:[])]
   :x.action==="prepareCase"
    ?[{object:"ServiceCase" as const,action:"EDIT" as const}]
    :x.action==="editCase"
    ?[{object:"ServiceCase" as const,action:"EDIT" as const}]
    :x.action==="followUp"||x.action==="assignTechnician"
    ?[{object:"ServiceCase" as const,action:"EDIT" as const},{object:"JobCard" as const,action:"EDIT" as const}]
    :["details","proposePart","removeProposedPart","reviseEstimate"].includes(x.action)
    ?[{object:"ServiceCase" as const,action:"EDIT" as const},{object:"JobCard" as const,action:"EDIT" as const}]
    :x.action==="part"
     ?[{object:"JobCard" as const,action:"EDIT" as const},...(!x.proposedPartId?[{object:"Stock" as const,action:"EDIT" as const}]:[]),{object:"Stock" as const,action:"READ" as const},{object:"Product" as const,action:"READ" as const},{object:"Branch" as const,action:"READ" as const}]
     :x.action==="invoice"
      ?[{object:"ServiceCase" as const,action:"READ" as const},{object:"Invoice" as const,action:"CREATE" as const}]
      :x.action==="advance"||x.action==="returnStep"
       ?[{object:"ServiceCase" as const,action:"EDIT" as const},{object:"JobCard" as const,action:"EDIT" as const}]:[];
  if(!requirements.length)return fail("Invalid action");
  const auth=await authorizeAll(r,requirements);
  if(!auth.allowed)return fail(auth.status===401?"Unauthorized":"Forbidden",auth.status);
  const staffUser=auth.access.kind==="staff"?auth.access.user:undefined;
  if(staffUser&&amcSelection&&!canSelectAmc(staffUser))return fail("AMC and Device read access is required.",403);
  if(staffUser&&x.action==="prepareCase")return fail("Administrator access required",403);
  if(staffUser&&x.action!=="create"&&!await canAccessServiceCase(prisma,staffUser,String(x.id||"")))return fail("Forbidden: record access required",403);
  if(staffUser&&x.action==="create"){
   assertStaffFieldEdits(staffUser,"ServiceCase",["customerId",...(x.assetId?["assetId"]:[]),"issue","status","priority",...(x.estimate!==undefined&&x.estimate!==""?["estimate"]:[])]);
  }
  if(staffUser&&x.action==="editCase")assertStaffFieldEdits(staffUser,"ServiceCase",["issue","priority"]);
  if(staffUser&&x.action==="assignTechnician")assertStaffFieldEdits(staffUser,"JobCard",["technicianId"]);
  if(staffUser&&x.action==="followUp")assertStaffFieldEdits(staffUser,"JobCard",["notes"]);
  if(staffUser&&x.action==="details"){
   assertStaffFieldEdits(staffUser,"JobCard",["diagnosis","notes","laborCost","technicianId"]);
   assertStaffFieldEdits(staffUser,"ServiceCase",["estimate"]);
  }
  if(staffUser&&x.action==="proposePart"&&(!staffUser.permissions.includes("Product:READ")||
   !staffUser.permissions.includes("Branch:READ")||!canReadStaffFields(staffUser,[["Product","price"],["Product","name"],["Branch","name"]])))return fail("Forbidden",403);
  if(staffUser&&x.action==="part"){
   if(!x.proposedPartId)assertStaffFieldEdits(staffUser,"Stock",["qty"]);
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
 const selected=amcSelection?await resolveAmcCaseSelection(tx,customerId,x.amcId,x.amcDeviceId):null;
 let assetId:string|null=null;
 let device:CaseDevice;
 if(selected){
  device={brand:selected.device.name,model:selected.device.type,serialNumber:selected.device.serialNumber,condition:"",receivedAccessories:""};
 }else if(x.assetId){
  const scoped=staffUser?await accessibleJobIds(tx,staffUser):null;
  const asset=await tx.asset.findFirst({where:{id:String(x.assetId),customerId,
   ...(scoped&&{cases:{some:{jobs:{some:{id:{in:scoped}}}}}})}});
  if(!asset)throw Error("Select a device assigned to this customer.");
  assetId=asset.id;
  device={brand:asset.brand,model:asset.model??"",serialNumber:asset.serialNumber??"",condition:asset.condition??"",receivedAccessories:asset.receivedAccessories??""};
 }else{
  device={brand,model:String(x.model||"").trim(),serialNumber:String(x.serialNumber||"").trim(),condition:String(x.condition||"").trim(),receivedAccessories:String(x.accessories||"").trim()};
 }
 if(Object.values(device).some(value=>value.length>500))throw Error("Validation: Device details must be 500 characters or fewer per field.");
 const serviceCase=await tx.serviceCase.create({data:{customerId,assetId,...fields}});
 const coverage=selected?.coverage??(!labService&&assetId?await captureCaseCoverage(tx,serviceCase.id,customerId,assetId,serviceCase.createdAt):null);
 if(selected)await saveCaseCoverage(tx,serviceCase.id,selected.coverage);
 if(typeof x.expectedContractId==="string"&&(coverage?.contractId??"")!==x.expectedContractId)throw Error("AMC coverage changed. Refresh the device list before creating this case.");
 await saveNewCustomValues(tx,"ServiceCase",serviceCase.id,x.caseCustomValues,staffUser);
 await saveCaseWork(tx,serviceCase.id,newCaseWork(device,staffUser?.id));
 return validateRecord(tx,"ServiceCase",serviceCase);
}
if(staffUser&&!await canAccessServiceCase(tx,staffUser,String(x.id||"")))throw Error("Record access required");
const c=await tx.serviceCase.findUniqueOrThrow({where:{id:String(x.id)},include:{jobs:{include:{parts:true}},invoices:true}});
const workRow=await tx.businessSetting.findUnique({where:{key:serviceWorkPrefix+c.id}});
const work=workRow?.value as CaseWork|undefined;
if(x.action==="prepareCase"){
 if(work||c.jobs.length||["DELIVERED","CANCELLED","COMPLETED","CLOSED"].includes(c.status))throw Error("Validation: An open case without service details is required.");
 await saveCaseWork(tx,c.id,newCaseWork(null));
 if(c.assetId&&!(await readCaseCoverage(tx,[c.id])).has(c.id))await captureCaseCoverage(tx,c.id,c.customerId,c.assetId,c.createdAt);
 return {ok:true};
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
const caseWork=work?{...work,id:c.id,laborCost:new Prisma.Decimal(work.laborCost),parts:work.parts.map(part=>({...part,cost:new Prisma.Decimal(part.cost)}))}:null;
const tasks=caseWork?[caseWork]:c.jobs;
const job=x.jobId?tasks.find(j=>j.id===x.jobId):tasks[0];
if(!job||(!caseWork&&staffUser&&staffUser.role==="TECHNICIAN"&&!(await accessibleJobIds(tx,staffUser))?.includes(job.id)))throw Error("Job missing");
const actor=approvalActor(auth.access);
const approval=((await tx.businessSetting.findUnique({where:{key:approvalPrefix+c.id}}))?.value as ServiceApproval|null)??{parts:[]};
const editableEstimate=["RECEIVED","DIAGNOSIS"].includes(c.status);
const minimumWithParts=(labour:Prisma.Decimal)=>billableServiceSubtotal(tasks.map(item=>item.id===job.id?{...item,laborCost:labour}:item),coverage)
 .add(coverage?.coversParts?0:approval.parts.reduce((total,part)=>total.add(decimal(part.unitPrice).mul(part.qty)),new Prisma.Decimal(0)));
const covered=isFullyCovered(coverage);
if(x.action==="proposePart"||x.action==="removeProposedPart"){
 if(!editableEstimate)throw Error("Validation: Return the case for estimate revision before changing proposed parts.");
 if(x.action==="removeProposedPart"){
  approval.parts=approval.parts.filter(part=>part.id!==x.proposedPartId||part.jobId!==job.id);
 }else{
  const qty=Number(x.qty);
  if(!Number.isSafeInteger(qty)||qty<1||qty>1000000||approval.parts.length>=100)throw Error("Validation: Enter a valid quantity and keep the estimate within 100 part lines.");
  const [product,branch]=await Promise.all([
   tx.product.findFirst({where:{id:String(x.productId),active:true}}),
   tx.branch.findUnique({where:{id:String(x.branchId)}}),
  ]);
  if(!product||!branch)throw Error("Validation: Select an active product and a branch.");
  approval.parts.push({id:crypto.randomUUID(),jobId:job.id,productId:product.id,branchId:branch.id,name:product.name,qty,unitPrice:product.price.toFixed(2)});
 }
 await saveServiceApproval(tx,c.id,approval);
 return {ok:true};
}
if(x.action==="reviseEstimate"){
 if(!["AWAITING_APPROVAL","APPROVED","REPAIR"].includes(c.status)||c.invoices.length||covered)throw Error("Validation: This estimate cannot be revised.");
 const changed=await tx.serviceCase.updateMany({where:{id:c.id,status:c.status},data:{status:"DIAGNOSIS",approvedAt:null}});
 if(changed.count!==1)throw Error("Repair already changed");
 if(!work)await tx.jobCard.updateMany({where:{caseId:c.id},data:{status:"DIAGNOSIS"}});
 await saveServiceApproval(tx,c.id,{parts:approval.parts});
 await tx.auditLog.create({data:{action:"SERVICE_ESTIMATE_REOPENED",entity:"ServiceCase",entityId:c.id,actorId:actor,before:{status:c.status},after:{status:"DIAGNOSIS"}}});
 return {status:"DIAGNOSIS"};
}
if(x.action==="assignTechnician"){
 if(!next[c.status])throw Error("Closed cases cannot be edited.");
 const technicianId=typeof x.technicianId==="string"?x.technicianId:"";
 if(!await tx.staff.findFirst({where:{id:technicianId,active:true,role:"TECHNICIAN"}}))throw Error("Invalid technician");
 if(work)await saveCaseWork(tx,c.id,{...work,technicianId});
 else await tx.jobCard.update({where:{id:job.id},data:{technicianId}});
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
 const notes=job.notes?job.notes+"\n"+entry:entry;
 if(work)await saveCaseWork(tx,c.id,{...work,notes});
 else await tx.jobCard.update({where:{id:job.id},data:{notes}});
 return {ok:true};
}
if(x.action==="details"){if(!editableEstimate)throw new Error("Diagnosis locked after approval");
const estimate=isFullyCovered(coverage)?new Prisma.Decimal(0):decimal(x.estimate),laborCost=decimal(x.laborCost);
const minimum=minimumWithParts(laborCost);
if(estimate.lt(minimum))throw Error(`Validation: Customer estimate must be at least ₹${minimum.toFixed(2)}, including any billable visit, labour and parts charges.`);
if(x.technicianId&&!await tx.staff.findFirst({where:{id:String(x.technicianId),active:true,role:"TECHNICIAN"}}))throw Error("Invalid technician");
const values={diagnosis:String(x.diagnosis||""),notes:typeof x.notes==="string"?x.notes:job.notes??"",technicianId:x.technicianId?String(x.technicianId):null};
if(work)await saveCaseWork(tx,c.id,{...work,...values,laborCost:laborCost.toFixed(2)});
else await tx.jobCard.update({where:{id:job.id},data:{...values,laborCost}});
return validateRecord(tx,"ServiceCase",await tx.serviceCase.update({where:{id:c.id},data:{estimate}}));
}
if(x.action==="part"){
 if(c.status!=="REPAIR"||!c.approvedAt)throw new Error("Parts require approved repair");
 if(!/^[a-zA-Z0-9-]{16,80}$/.test(String(x.requestId||"")))throw Error("Invalid request reference");
 const key="repair.part."+String(x.requestId);
 const prior=await tx.businessSetting.findUnique({where:{key}});
 if(prior){
  if((prior.value as {jobId?:string})?.jobId!==job.id)throw Error("Invalid request reference");
  return {ok:true};
 }
 const planned=approval.parts.find(part=>part.id===x.proposedPartId&&part.jobId===job.id);
 if(x.proposedPartId&&!planned)throw Error("Validation: This proposed part is unavailable.");
 if(staffUser&&planned&&job.technicianId!==staffUser.id)throw Error("Record access required");
 if(!planned&&!covered)throw Error("Validation: Only approved parts can be used. Revise and resubmit the estimate for additional parts.");
 if(!covered&&!approval.request?.approvedAt)throw Error("Validation: Obtain approval for this estimate before consuming parts.");
 const qty=planned?.qty??Number(x.qty);
 if(!Number.isSafeInteger(qty)||qty<1||qty>1000000)throw Error("Invalid quantity");
 const productId=planned?.productId??String(x.productId),branchId=planned?.branchId??String(x.branchId);
 const product=await tx.product.findUniqueOrThrow({where:{id:productId}});
 const stock=await tx.stock.findUnique({where:{productId_branchId:{productId,branchId}}});
 if(!product.active||!stock||stock.qty-stock.reserved<qty)throw Error("Insufficient available stock");
 await tx.stock.update({where:{id:stock.id},data:{qty:{decrement:qty}}});
 const cost=planned?decimal(planned.unitPrice):product.price;
 const part=work?{id:crypto.randomUUID(),productId,qty,cost:cost.toFixed(2),product:{name:product.name}}:
  await tx.partUsage.create({data:{jobId:job.id,productId,qty,cost}});
 if(work)await saveCaseWork(tx,c.id,{...work,parts:[...work.parts,{id:part.id,productId,qty,cost:cost.toFixed(2),product:{name:product.name}}]});
 await tx.businessSetting.create({data:{key,value:{jobId:job.id,partId:part.id}}});
 if(planned)await saveServiceApproval(tx,c.id,{...approval,parts:approval.parts.filter(item=>item.id!==planned.id)});
 await tx.auditLog.create({data:{action:"REPAIR_PART_USED",entity:work?"ServiceCase":"JobCard",entityId:work?c.id:job.id,actorId:actor,after:{productId,branchId,qty,partId:part.id}}});
 return part;
}
if(x.action==="invoice"){if(!["READY_FOR_PICKUP","DELIVERED"].includes(c.status)||c.invoices.length)throw new Error("Ready unbilled repair required");const subtotal=billableServiceSubtotal(tasks,coverage);if(coverage&&subtotal.eq(0))throw Error("This AMC service has no billable charges.");const rate=decimal(x.taxRate??0);if(rate.gt(100))throw new Error("Invalid tax rate");const tax=subtotal.mul(rate).div(100).toDecimalPlaces(2);return validateRecord(tx,"Invoice",await tx.invoice.create({data:{number:"INV-"+crypto.randomUUID(),customerId:c.customerId,caseId:c.id,subtotal,tax,total:subtotal.add(tax),status:subtotal.add(tax).eq(0)?"PAID":"UNPAID"}}))}
if(x.action==="returnStep"){
 const status=previousServiceStep[c.status];
 if(!status||c.invoices.length)throw Error("This case cannot return to an earlier step.");
 const clearApproval=["RECEIVED","DIAGNOSIS","AWAITING_APPROVAL"].includes(status);
 const changed=await tx.serviceCase.updateMany({where:{id:c.id,status:c.status},data:{status,...(clearApproval&&{approvedAt:null})}});
 if(changed.count!==1)throw Error("Repair already changed");
 if(clearApproval)await saveServiceApproval(tx,c.id,{parts:approval.parts});
 await validateRecord(tx,"ServiceCase",await tx.serviceCase.findUniqueOrThrow({where:{id:c.id}}));
 if(!work)await tx.jobCard.updateMany({where:{caseId:c.id},data:{status}});
 await tx.auditLog.create({data:{action:"REPAIR_STEP_RETURNED",entity:"ServiceCase",entityId:c.id,actorId:recordAuditActor(auth.access),
  before:{status:c.status},after:{status}}});
 return {status};
}
if(x.action!=="advance"||!next[c.status])throw Error("Invalid repair transition");
const fromIntake=["RECEIVED","DIAGNOSIS"].includes(c.status);
const simplified=x.simple===true;
const autoApprove=covered&&(simplified?fromIntake:c.status==="DIAGNOSIS");
const status=simplified?nextCaseStep(c.status,covered)?.status:autoApprove?"APPROVED":next[c.status];
if(!status)throw Error("Invalid repair transition");
if((status==="AWAITING_APPROVAL"||autoApprove||simplified&&c.status==="AWAITING_APPROVAL")&&(!job.diagnosis?.trim()||c.estimate===null))throw Error("Diagnosis and estimate required");
if(status==="REPAIR"&&(!job.technicianId||!await tx.staff.findFirst({where:{id:job.technicianId,active:true,role:"TECHNICIAN"}})))throw Error("Active technician required");
const recordsApproval=simplified?c.status==="AWAITING_APPROVAL":status==="APPROVED"&&!autoApprove;
if(status==="AWAITING_APPROVAL"){
 const minimum=minimumWithParts(job.laborCost);
 if(!c.estimate||c.estimate.lt(minimum))throw Error(`Validation: Save an estimate of at least ₹${minimum.toFixed(2)}, including billable proposed parts.`);
 const setting=await tx.businessSetting.findUnique({where:{key:approverKey}});
 const approver=setting?.value===bootstrapAdministratorId?{id:bootstrapAdministratorId,name:bootstrapAdministratorName(null)}:
  typeof setting?.value==="string"?await tx.staff.findFirst({where:{id:setting.value,active:true,role:{not:"TECHNICIAN"}},select:{id:true,name:true}}):null;
 if(!approver||!await canReceiveApproval(approver.id))throw Error("Validation: An administrator must configure an active Service Approver.");
 const approverActor=approver.id===bootstrapAdministratorId?approver.id:"staff:"+approver.id;
 if(actor===approverActor)throw Error("Validation: Ask another user to submit the estimate. The designated approver cannot approve their own submission.");
 await saveServiceApproval(tx,c.id,{parts:approval.parts,request:{submittedBy:actor,approver:approverActor,estimate:c.estimate.toFixed(2),approverName:approver.name,requestedAt:new Date().toISOString()}});
}
if(recordsApproval){
 if(!mayApproveService(approval.request,actor)||!await canReceiveApproval(actor.replace(/^staff:/,"")))throw Error("Approval permission required");
 if(auth.access.kind==="admin"&&!await adminSessionAccess(r.cookies.get("anu_session")?.value))throw Error("Approval permission required");
 const channel=typeof x.consentChannel==="string"?x.consentChannel:"";
 if(x.confirmApproval!==true||!["Phone","WhatsApp","Email","In person"].includes(channel))throw Error("Validation: Confirm customer approval and record its channel.");
 if(!c.estimate?.eq(approval.request!.estimate))throw Error("Validation: Revise and resubmit the changed estimate.");
 await saveServiceApproval(tx,c.id,{parts:approval.parts,request:{...approval.request!,approvedAt:new Date().toISOString(),consentChannel:channel}});
}

if(simplified&&status==="READY_FOR_PICKUP"&&x.confirmComplete!==true)throw Error("Confirm the service and quality check are complete.");
const changed=await tx.serviceCase.updateMany({where:{id:c.id,status:c.status},data:{status,
 ...(status==="APPROVED"||recordsApproval||autoApprove?{approvedAt:new Date()}:{}),
}});
if(changed.count!==1)throw Error("Repair already changed");
await validateRecord(tx,"ServiceCase",await tx.serviceCase.findUniqueOrThrow({where:{id:c.id}}));
if(!work)await tx.jobCard.updateMany({where:{caseId:c.id},data:{status,...(status==="DELIVERED"?{deliveredAt:new Date()}:{})}});
await tx.auditLog.create({data:{action:"REPAIR_"+status,entity:"ServiceCase",entityId:c.id,actorId:recordAuditActor(auth.access),
 before:{status:c.status},after:{status,autoApprovedByCoverage:autoApprove,...(recordsApproval&&{estimate:approval.request!.estimate,consentChannel:x.consentChannel})},
}});
return {status};
},{isolationLevel:"Serializable"});const safeResult=staffUser?(x.action==="part"?(result&&typeof result==="object"&&"id" in result?{id:result.id}:result):filterStaffRecord(staffUser,x.action==="invoice"?"Invoice":"ServiceCase",result)):result;return NextResponse.json(safeResult)}catch(e){return fail(e instanceof Error&&((/^(Validation:|Invalid value:|Unknown field:)| is required$/.test(e.message))||["Invalid amount","Customer, device and reported issue are required.","Select a device assigned to this customer.","Select an AMC that belongs to this customer.","Select a device linked to this AMC.","Select an active AMC with valid coverage dates and visit fee.","Enter the PC serial number on the Device record before creating a case.","More than one registered asset has this serial number. Resolve the duplicate before creating a case.","This serial number is already registered. Select the existing device.","An open case without a repair task is required.","AMC coverage changed. Refresh the device list before creating this case.","Closed cases cannot be edited.","Enter a reported issue and valid priority.","This AMC service has no billable charges.","Record access required","Approval permission required","Job missing","Diagnosis locked after approval","Invalid technician","Parts require approved repair","Invalid quantity","Invalid request reference","Insufficient available stock","Ready unbilled repair required","Invalid tax rate","Invalid repair transition","This case cannot return to an earlier step.","Diagnosis and estimate required","Active technician required","Confirm customer approval","Confirm the service and quality check are complete.","Enter a follow-up note of up to 2000 characters.","Repair already changed","Field edit permission required"].includes(e.message))?e.message:"Repair operation failed. Check records or retry.",e instanceof Error&&["Field edit permission required","Record access required","Approval permission required"].includes(e.message)?403:409)}}
