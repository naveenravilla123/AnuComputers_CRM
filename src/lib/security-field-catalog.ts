import {customLayoutFields,type CustomLayoutDefinition} from "./custom-object-layout";
import type { Prisma } from "@prisma/client";
import { isRecordSystemField, recordLayoutFields, standardCatalog } from "./setup-metadata";

export type SecurityFieldCatalog = Record<string, { key: string; label: string; editable: boolean }[]>;

export async function securityFieldCatalog(db: Prisma.TransactionClient): Promise<SecurityFieldCatalog> {
  const [fields,definitions]=await Promise.all([
    db.customField.findMany({select:{entity:true,key:true,label:true}}),
    db.businessSetting.findMany({where:{key:{startsWith:"setup.customObject."}}}),
  ]);
  return Object.fromEntries([...Object.keys(standardCatalog).map(entity => [
    entity,
    [...recordLayoutFields(entity).map(field => ({
      key: field.key, label: "label" in field && typeof field.label === "string" ? field.label : undefined,
    })), ...fields.filter(field => field.entity === entity)].map(field => ({
      key: field.key, label: field.label ?? field.key,
      editable: !isRecordSystemField(field.key),
    })),
  ] as const),...definitions.map(row=>{
    const definition=row.value as CustomLayoutDefinition;
    return ["custom:"+row.key.slice("setup.customObject.".length),customLayoutFields(definition).map(field=>({
      key:field.key,label:field.label,editable:field.kind!=="System"&&(field.key!=="name"||definition.recordName?.type!=="AUTO_NUMBER"),
    }))] as const;
  })]);
}


function allowedFieldGrants(catalog: SecurityFieldCatalog) {
  return new Set(Object.entries(catalog).flatMap(([entity, fields]) => fields.flatMap(field =>
    (field.editable ? ["READ", "EDIT"] : ["READ"]).map(action => [entity, field.key, action].join(":")))));
}

export function currentSecurityFields(input: unknown, catalog: SecurityFieldCatalog) {
  if (!Array.isArray(input)) return [];
  const allowed = allowedFieldGrants(catalog);
  const selected = new Set(input.filter((grant): grant is string => typeof grant === "string" && allowed.has(grant)));
  return [...selected].filter(grant => !grant.endsWith(":EDIT") || selected.has(grant.slice(0, -4) + "READ"));
}

export function validateSecurityFields(input: unknown, catalog: SecurityFieldCatalog) {
  const allowed = allowedFieldGrants(catalog);
  if (!Array.isArray(input) || input.some(grant => typeof grant !== "string" || !allowed.has(grant))) {
    throw Error("Invalid field permissions");
  }
  const grants = [...new Set<string>(input)];
  const selected = new Set(grants);
  if (grants.some(grant => grant.endsWith(":EDIT") && !selected.has(grant.slice(0, -4) + "READ"))) {
    throw Error("Field edit access requires read access");
  }
  return grants;
}
