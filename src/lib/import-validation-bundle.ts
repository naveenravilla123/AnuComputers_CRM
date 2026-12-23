import type {Prisma} from "@prisma/client";
import {validationEntities} from "./metadata-runtime";
import {parseValidationRules} from "./validation-configuration";
import {customValidationKeys, type CustomLayoutDefinition} from "./custom-object-layout";
import {validObjectKey} from "./custom-object-fields";
export async function importValidationRules(tx:Prisma.TransactionClient,entries:[string,unknown][]) {
 const fields=await tx.customField.findMany({where:{entity:{in:[...validationEntities]}}});
 const rules=await Promise.all(entries.map(async ([entity,value])=>{
  const object=entity.startsWith("custom:")?entity.slice(7):"";
  const definition=validObjectKey(object)?await tx.businessSetting.findUnique({where:{key:"setup.customObject."+object}}):null;
  const keys=definition?customValidationKeys(definition.value as CustomLayoutDefinition):fields.filter(field=>field.entity===entity).map(field=>field.key);
  return {entity,value:parseValidationRules(entity,value,keys,!!definition)};
 }));
 for(const entry of rules){const key="setup.validation."+entry.entity;await tx.businessSetting.upsert({where:{key},create:{key,value:entry.value},update:{value:entry.value}})}
 await tx.auditLog.create({data:{action:"SETUP_VALIDATION_IMPORTED",entity:"CRMSetup",entityId:"anu-crm-validation",after:{objects:rules.map(rule=>rule.entity)}}});
}
