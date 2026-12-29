import {technicianServiceAccess} from "./technician-service-access";
import { systemAdministratorProfile } from "./admin-profile";
import {securityFieldCatalog,type SecurityFieldCatalog} from "./security-field-catalog";
import {prisma} from "@/lib/prisma";
import {hasStaffPermission} from "./staff-permission-check";
export const permissionObjects=["Customer","Lead","Product","SalesOrder","Quote","ServiceCase","JobCard","Asset","Invoice","Supplier","Stock","PurchaseOrder","Payment","Warranty","Communication","Staff","Branch"] as const;
export type PermissionObject=typeof permissionObjects[number] | `custom:${string}`;
export const permissionActions=["READ","CREATE","EDIT","DELETE"] as const;
export const staffRoles=["SALES","TECHNICIAN","INVENTORY","FINANCE"] as const;
export const permissionCatalog=permissionObjects.flatMap(o=>permissionActions.map(a=>o+":"+a));
export function objectPermissionCatalog(fields:SecurityFieldCatalog){
 return [...permissionCatalog,...Object.keys(fields).filter(key=>key.startsWith("custom:")).flatMap(key=>permissionActions.map(action=>key+":"+action))];
}
export function normalizePermissions(value:unknown,catalog=permissionCatalog):string[]{return Array.isArray(value)?Array.from(new Set(value.filter((v):v is string=>typeof v==="string"&&catalog.includes(v)))):[]}
export async function resolveStaffPermissions(id:string){const staff=await prisma.staff.findUnique({where:{id},select:{id:true,role:true,active:true}});if(!staff?.active||!staffRoles.some(r=>r===staff.role))return null;const [profile,sets,assignment]=await Promise.all([prisma.businessSetting.findUnique({where:{key:"setup.profile."+staff.role}}),prisma.businessSetting.findMany({where:{key:{startsWith:"setup.permissionSet."}}}),prisma.businessSetting.findUnique({where:{key:"setup.staffProfile."+id}})]);const fields=await securityFieldCatalog(prisma);
const catalog=objectPermissionCatalog(fields);
if(assignment?.value===systemAdministratorProfile){
 const fieldPermissions=Object.entries(fields).flatMap(([entity,items])=>items.flatMap(field=>
  (field.editable?["READ","EDIT"]:["READ"]).map(action=>[entity,field.key,action].join(":"))));
return {id:staff.id,role:staff.role,profileId:systemAdministratorProfile,permissions:catalog,fieldPermissions};
}const assigned=typeof assignment?.value==="string"?await prisma.businessSetting.findUnique({where:{key:"setup.customProfile."+assignment.value}}):null;const data=assigned?.value as {role?:string;permissions?:unknown;fieldPermissions?:unknown}|undefined;const custom=data?.role===staff.role?data:undefined;const preset=staff.role==="TECHNICIAN"?technicianServiceAccess(fields):null;const permissions=new Set(normalizePermissions(custom?custom.permissions:profile?.value??preset?.permissions,catalog));const security=await prisma.businessSetting.findMany({where:{key:{startsWith:"setup.fieldSecurity."}}});const fieldPermissions=new Set<string>();const collect=(key:string)=>{const v=security.find(s=>s.key===key)?.value;if(Array.isArray(v))for(const p of v)if(typeof p==="string")fieldPermissions.add(p)};const profileId=custom&&typeof assignment?.value==="string"?"custom."+assignment.value:undefined;if(profileId){if(security.some(row=>row.key==="setup.fieldSecurity."+profileId))collect("setup.fieldSecurity."+profileId);else if(Array.isArray(custom?.fieldPermissions))for(const grant of custom.fieldPermissions)if(typeof grant==="string")fieldPermissions.add(grant)}else {const key="setup.fieldSecurity.profile."+staff.role;if(security.some(row=>row.key===key)||profile)collect(key);else for(const grant of preset?.fieldPermissions??[])fieldPermissions.add(grant);}for(const row of sets){const value=row.value;if(!value||typeof value!=="object"||Array.isArray(value))continue;const v=value as {staffIds?:unknown;permissions?:unknown};if(Array.isArray(v.staffIds)&&v.staffIds.includes(id)){for(const p of normalizePermissions(v.permissions,catalog))permissions.add(p);collect("setup.fieldSecurity.set."+row.key.slice("setup.permissionSet.".length))}}return {id:staff.id,role:staff.role,profileId,permissions:[...permissions],fieldPermissions:[...fieldPermissions]}}
export async function staffCan(id:string,object:typeof permissionObjects[number],action:typeof permissionActions[number]){try{const user=await resolveStaffPermissions(id);return !!user?.permissions.includes(object+":"+action)}catch{return false}}
