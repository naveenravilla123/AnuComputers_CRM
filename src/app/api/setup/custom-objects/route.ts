import {isStaffWorkspaceRequest} from "@/lib/staff-request-context";
import {recordPageObjects} from "@/lib/record-pages";
import {authorizeRequest} from "@/lib/request-access";
import {canReadStaffField,canEditStaffField,type StaffAccess} from "@/lib/staff-field-access";
import { recordAuditActor } from "@/lib/sales-audit";
import { customRecordName, recordNumberKey } from "@/lib/custom-record-name";
import { defaultRecordName, parseRecordName } from "@/lib/record-name";
import { addFieldToDefaultLayouts } from "@/lib/default-layout-fields";
import { Prisma } from "@prisma/client";
import {lookupTargetExists, lookupRecordExists} from "@/lib/lookup-targets";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { resolveRecordAudits } from "@/lib/record-audit-details";
import { effectiveLayout } from "@/lib/effective-layout";
import { defaultCustomLayout, type CustomLayoutDefinition } from "@/lib/custom-object-layout";
import { validateRules } from "@/lib/metadata-runtime";
import { adminSessionAccess } from "@/lib/session";

import { customObjectStandardFields, customRecordAudit, parseObjectFields, validateObjectValues,
  validObjectKey as validKey, type ObjectField as Field } from "@/lib/custom-object-fields";

export const dynamic = "force-dynamic";

const definitionPrefix = "setup.customObject.";
const recordPrefix = "custom.record.";
const fail = (error: string, status: number) => NextResponse.json({ error }, { status });
function visibleRecord(staff:StaffAccess|null,entity:string,value:unknown){
 if(!staff||!value||typeof value!=="object")return value;
 const {values,...record}=value as Record<string,unknown>;
 const read=(key:string)=>canReadStaffField(staff,entity,key);
 return {...Object.fromEntries(Object.entries(record).filter(([key])=>read(key))),
  values:Object.fromEntries(Object.entries(values??{}).filter(([key])=>read(key)))};
}

async function removeCustomGrants(tx:Prisma.TransactionClient,entity:string,field?:string){
 const rows=await tx.businessSetting.findMany({where:{OR:[
  {key:{startsWith:"setup.fieldSecurity."}},{key:{startsWith:"setup.customProfile."}},
  {key:{startsWith:"setup.permissionSet."}},{key:{startsWith:"setup.profile."}},
 ]}});
 const strip=(grants:unknown,prefix:string)=>Array.isArray(grants)?
  grants.filter(grant=>typeof grant!=="string"||!grant.startsWith(prefix)):grants;
 for(const row of rows){
  const fieldPrefix=entity+":"+(field?field+":":"");
  let value:unknown=row.value;
  if(row.key.startsWith("setup.fieldSecurity."))value=strip(value,fieldPrefix);
  else if(row.key.startsWith("setup.profile.")){if(!field)value=strip(value,entity+":");}
  else if(value&&typeof value==="object"&&!Array.isArray(value)){
   const obj=value as Record<string,unknown>;
   value={...obj,...(!field&&obj.permissions!==undefined&&{permissions:strip(obj.permissions,entity+":")}),
    ...(obj.fieldPermissions!==undefined&&{fieldPermissions:strip(obj.fieldPermissions,fieldPrefix)})};
  }
  if(JSON.stringify(value)!==JSON.stringify(row.value))await tx.businessSetting.update({where:{key:row.key},data:{value:value as Prisma.InputJsonValue}});
 }
}

export async function GET(request: NextRequest) {
  const auth=await authorizeRequest(request);
  if(!auth.allowed)return fail("Unauthorized",401);
  const staff=auth.access.kind==="staff"?auth.access.user:null;
  if(!staff&&!await adminSessionAccess(request.cookies.get("anu_session")?.value))return fail("Unauthorized",401);
  try {
    const object = request.nextUrl.searchParams.get("object");
    if (object !== null && !validKey(object)) return fail("Invalid object key", 400);
    if(object&&staff&&!staff.permissions.includes("custom:"+object+":READ"))return fail("Forbidden",403);
    const id = request.nextUrl.searchParams.get("id");
    if (id !== null && (!object || !/^[a-f0-9-]{36}$/.test(id))) return fail("Invalid record ID", 400);
    const parentId = request.nextUrl.searchParams.get("parentId");
    if (parentId && (!object || !/^[a-f0-9-]{36}$/.test(parentId))) return fail("Invalid record ID", 400);
    const [allDefinitions, records] = await Promise.all([
      prisma.businessSetting.findMany({ where: { key: { startsWith: definitionPrefix } }, orderBy: { key: "asc" } }),
      object ? prisma.businessSetting.findMany({
        where: { key: id ? recordPrefix + object + "." + id : { startsWith: recordPrefix + object + "." } },
        orderBy: { key: "asc" }, take: 200,
      }) : [],
    ]);
    const definitions=staff?allDefinitions.filter(row=>staff.permissions.includes("custom:"+row.key.slice(definitionPrefix.length)+":READ")):allDefinitions;
    let relatedLists: { object: string; label: string; field: string; records: { id: string; name: string }[]; truncated: boolean }[] = [];
    if (object && parentId) {
      for (const row of definitions) {
        const child = row.key.slice(definitionPrefix.length);
        const config = row.value as { name?: string; lookup?: string; fields?: Field[] };
        const relations = [
          ...(config.lookup === object ? [{ key: "lookupId", label: "Related record" }] : []),
          ...(config.fields ?? []).filter(field => field.type === "LOOKUP" && field.target === object).map(field => ({ key: field.key, label: field.label })),
        ];
        for (const relation of relations) {
          if(staff&&(!canReadStaffField(staff,"custom:"+child,relation.key)||!canReadStaffField(staff,"custom:"+child,"name")))continue;
          const path = relation.key === "lookupId" ? ["lookupId"] : ["values", relation.key];
          const children = await prisma.businessSetting.findMany({ where: { key: { startsWith: recordPrefix + child + "." }, value: { path, equals: parentId } }, orderBy: { key: "asc" }, take: 201 });
          relatedLists.push({ object: child, label: config.name ?? child, field: relation.label, truncated: children.length > 200, records: children.slice(0, 200).map(item => ({ id: item.key.slice((recordPrefix + child + ".").length), name: String((item.value as { name?: string }).name ?? "") })) });
        }
      }
    }
    const definition = object && definitions.find(row => row.key === definitionPrefix + object);
    const layout = definition ? await effectiveLayout(prisma, "custom:" + object, [],staff?.role??"ADMIN",staff?.profileId,
      defaultCustomLayout(definition.value as CustomLayoutDefinition)) : null;
    const displayRecords = await resolveRecordAudits(prisma, records.map(row => row.value));
    return NextResponse.json({
      relatedLists, layout,
      objects: definitions.map(row=>{
        const key=row.key.slice(definitionPrefix.length),entity="custom:"+key,config=row.value as CustomLayoutDefinition;
        return {key,definition:{...config,fields:staff?(config.fields??[]).filter(field=>canReadStaffField(staff,entity,field.key)):config.fields,
         lookup:!staff||canReadStaffField(staff,entity,"lookupId")?config.lookup:null,
         standardFields:customObjectStandardFields.filter(field=>!staff||canReadStaffField(staff,entity,field.storage))}};
      }),
      records: records.map((row, index) => ({ id: row.key.slice(recordPrefix.length + (object?.length ?? 0) + 1), record: visibleRecord(staff,"custom:"+object,displayRecords[index]) })),
    }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return fail("Unable to load custom objects", 503);
  }
}

export async function POST(request: NextRequest) {
  const admin = isStaffWorkspaceRequest(request)?null:await adminSessionAccess(request.cookies.get("anu_session")?.value);
  if (request.headers.get("origin") !== request.nextUrl.origin) return fail("Invalid origin", 403);
  try {
    const input = await request.json();
    if (!validKey(input?.object) || (!["save","deleteRecord"].includes(input.action) &&
        (typeof input.name !== "string" || !input.name.trim() || input.name.length > 100))) return fail("A valid key and name are required", 400);

    const object = input.object;
    const name = typeof input.name === "string" ? input.name.trim() : "";
    const definitionKey = definitionPrefix + object;
    const entity=`custom:${object}` as const;
    const auth=admin?null:await authorizeRequest(request,entity,input.action==="deleteRecord"?"DELETE":input.id?"EDIT":"CREATE");
    if(!admin&&(!auth?.allowed||auth.access.kind!=="staff"||!["save","deleteRecord"].includes(input.action))){
      return fail(auth&&!auth.allowed&&auth.status===401?"Unauthorized":"Forbidden",auth&&!auth.allowed&&auth.status===401?401:403);
    }
    const staff=auth?.allowed&&auth.access.kind==="staff"?auth.access.user:null;
    const actorId=admin?recordAuditActor(admin):"staff:"+staff!.id;

    const write = () => prisma.$transaction(async tx => {
      const definition = await tx.businessSetting.findUnique({ where: { key: definitionKey } });
      if (input.action === "define") {
        if (definition) throw Error("Object key already exists");
        if (!/^[a-z][a-z0-9_]{0,36}__c$/.test(object)) throw Error("Custom API name must end in __c");
        const lookup = input.lookup || null;
        if (lookup !== null && (!validKey(lookup) || !await tx.businessSetting.findUnique({
          where: { key: definitionPrefix + lookup },
        }))) throw Error("Unknown lookup object");
        const fields = parseObjectFields(input.fields ?? []);
        const recordName = parseRecordName(input.recordName);
        await tx.businessSetting.create({ data: { key: definitionKey, value: { name, lookup, fields, recordName, standardFields: [...customObjectStandardFields] } } });
        const layoutKey = "setup.namedLayout.custom:" + object + ".default";
        const layout = defaultCustomLayout({ name, lookup, fields });
        await tx.businessSetting.upsert({
          where: { key: layoutKey }, create: { key: layoutKey, value: layout }, update: {},
        });
        await tx.auditLog.create({ data: { action: "CUSTOM_OBJECT_CREATED", entity: object, entityId: object, actorId } });
        return { object };
      }

      if (definition && ["rename", "recordNameLabel", "deleteObject", "addField", "editField", "deleteField"].includes(input.action)) {
        const config = definition.value as CustomLayoutDefinition;
        const recordWhere = { key: { startsWith: recordPrefix + object + "." } };
        const audit = (action: string) => tx.auditLog.create({
          data: { action, entity: object, entityId: object, actorId },
        });

        if (input.action === "deleteObject") {
          const dependent = await tx.businessSetting.findFirst({
            where: { key: { startsWith: definitionPrefix }, value: { path: ["lookup"], equals: object } },
          });
          const allDefinitions = await tx.businessSetting.findMany({ where: { key: { startsWith: definitionPrefix } } });
          if (dependent || allDefinitions.some(row => row.key !== definitionKey && ((row.value as { fields?: Field[] }).fields ?? []).some(field => field.type === "LOOKUP" && field.target === object))) throw Error("Another custom object has a lookup to this object");
          const standardLookups = await tx.customField.findMany({ where: { type: "LOOKUP" } });
          if (standardLookups.some(field => Array.isArray(field.options) && field.options[0] === object)) throw Error("Another custom object has a lookup to this object");
          const count = await tx.businessSetting.count({ where: recordWhere });
          if (count && input.confirmKey !== object) throw Error("Confirm the object API name to delete its records");
          await removeCustomGrants(tx,entity);
          await tx.businessSetting.deleteMany({ where: recordWhere });
          await tx.businessSetting.deleteMany({ where: { OR: [
            { key: { startsWith: "setup.namedLayout.custom:" + object + "." } },
            { key: "setup.layout.custom:" + object },
            { key: "setup.layoutAssignment.ADMIN.custom:" + object },
            { key: "setup.recordPage.ADMIN.custom:" + object },
            { key: "setup.recordPage.default.custom:" + object },
            { key: "setup.validation.custom:" + object },
            { key: recordNumberKey(object) },
          ] } });
          await tx.businessSetting.delete({ where: { key: definitionKey } });
          await audit("CUSTOM_OBJECT_DELETED");
          return { deleted: true };
        }

        if (input.action === "recordNameLabel") {
          const recordName = parseRecordName({ ...(config.recordName ?? defaultRecordName), label: name });
          await tx.businessSetting.update({ where: { key: definitionKey }, data: { value: { ...config, recordName } } });
          await audit("CUSTOM_RECORD_NAME_LABEL_UPDATED");
          return { updated: true };
        }
        if (input.action === "rename") {
          await tx.businessSetting.update({ where: { key: definitionKey }, data: { value: { ...config, name } } });
          await audit("CUSTOM_OBJECT_RENAMED");
          return { renamed: true };
        }

        const existing = config.fields ?? [];
        const key = input.action === "deleteField" ? input.fieldKey : input.field?.key;
        const prior = existing.find(field => field.key === key);
        if (input.action !== "addField" && !prior) throw Error("Custom field not found");
        const other = existing.filter(field => field.key !== key);
        if (input.action === "addField" && prior) throw Error("Field API name already exists");
        if (input.action === "addField" && (typeof key !== "string" || !/^[a-z][a-z0-9_]{0,36}__c$/.test(key))) throw Error("Custom API name must end in __c");
        const fields = input.action === "deleteField" ? other
          : parseObjectFields([...other, input.field], other.length);
        const field = fields.find(item => item.key === key);
        if (field) {
          if (field.type === "LOOKUP" && !await lookupTargetExists(tx,field.target!)) throw Error("Unknown lookup object");
          const records = await tx.businessSetting.findMany({ where: recordWhere, select: { value: true } });
          for (const row of records) {
            const values = (row.value as { values?: Record<string, unknown> }).values;
            try {
              validateObjectValues([field], values && Object.prototype.hasOwnProperty.call(values, key)
                ? { [key]: values[key] } : {});
              if (field.type === "LOOKUP" && values?.[key] && !await lookupRecordExists(tx,field.target!,String(values[key]))) throw Error("Invalid lookup");
            } catch {
              throw Error("Existing records contain missing or incompatible values for this field");
            }
          }
        } else {
          await removeCustomGrants(tx,entity,key);
          const validationKey = "setup.validation.custom:" + object;
          const rules = await tx.businessSetting.findUnique({ where: { key: validationKey } });
          if (Array.isArray(rules?.value)) await tx.businessSetting.update({
            where: { key: validationKey },
            data: { value: rules.value.filter(rule => !(rule && typeof rule === "object" && !Array.isArray(rule) && rule.field === key)) as Prisma.InputJsonArray },
          });
          await tx.$executeRaw`
            UPDATE "BusinessSetting"
            SET value = jsonb_set(value, '{values}', (value->'values') - ${key}::text)
            WHERE starts_with("key", ${recordPrefix + object + "."})
              AND jsonb_typeof(value->'values') = 'object'
              AND (value->'values') ? ${key}::text
          `;
        }

        await tx.businessSetting.update({
          where: { key: definitionKey },
          data: { value: { ...config, fields } },
        });
        if (input.action === "addField") await addFieldToDefaultLayouts(tx, "custom:" + object, key);
        await audit(input.action === "addField" ? "CUSTOM_OBJECT_FIELD_ADDED"
          : input.action === "editField" ? "CUSTOM_OBJECT_FIELD_UPDATED" : "CUSTOM_OBJECT_FIELD_DELETED");
        return { field: key };
      }

      if (!["save","deleteRecord"].includes(input.action) || !definition) throw Error("Unknown custom object or action");
      if (input.id !== undefined && (typeof input.id !== "string" || !/^[a-f0-9-]{36}$/.test(input.id))) {
        throw Error("Invalid record ID");
      }
      if(input.action==="deleteRecord"&&!input.id)throw Error("Invalid record ID");
      const id = input.id ?? crypto.randomUUID();
      const key = recordPrefix + object + "." + id;
      const previous = input.id ? await tx.businessSetting.findUnique({ where: { key } }) : null;
      if (input.id && !previous) throw Error("Record not found");
      if(input.action==="deleteRecord"){
        const definitions=await tx.businessSetting.findMany({where:{key:{startsWith:definitionPrefix}}});
        for(const row of definitions){
          const child=row.value as CustomLayoutDefinition;
          const paths=[...(child.lookup===object?[["lookupId"]]:[]),
            ...(child.fields??[]).filter(field=>field.type==="LOOKUP"&&field.target===object).map(field=>["values",field.key])];
          if(paths.length&&await tx.businessSetting.findFirst({where:{key:{startsWith:recordPrefix+row.key.slice(definitionPrefix.length)+"."},
           OR:paths.map(path=>({value:{path,equals:id}}))}}))throw Error("Related records must be removed first");
        }
        const standardLookups=await tx.customField.findMany({where:{type:"LOOKUP",options:{array_contains:[object]}}});
        if(standardLookups.length&&await tx.businessSetting.findFirst({where:{OR:standardLookups.map(field=>({
          key:{startsWith:"custom.values."+field.entity+"."},value:{path:[field.key],equals:id},
        }))}}))throw Error("Related records must be removed first");
        await tx.businessSetting.delete({where:{key}});
        await tx.auditLog.create({data:{action:"CUSTOM_RECORD_DELETED",entity:object,entityId:id,actorId}});
        return {id};
      }
      const config = definition.value as CustomLayoutDefinition;
      const old=(previous?.value??{}) as {name?:string;lookupId?:string|null;values?:Record<string,unknown>};
      const permitted=(key:string)=>!staff||canEditStaffField(staff,entity,key);
      const submitted=input.values??{};
      if(staff&&(!submitted||typeof submitted!=="object"||Array.isArray(submitted)))throw Error("Invalid field values");
      for(const [field,value] of Object.entries(submitted)){
        if(staff&&!permitted(field)&&value!==(old.values??{})[field])throw Error("Field edit permission required");
      }
      const requestedName=input.name??old.name;
      if(staff&&config.recordName?.type!=="AUTO_NUMBER"&&requestedName!==old.name&&!permitted("name"))throw Error("Field edit permission required");
      const requestedLookup=input.lookupId===undefined?old.lookupId??null:input.lookupId||null;
      if(staff&&config.lookup&&requestedLookup!==(old.lookupId??null)&&!permitted("lookupId"))throw Error("Field edit permission required");
      const target = config.lookup;
      const values = validateObjectValues(config.fields ?? [], staff?{...old.values,...submitted}:submitted);
      for (const field of config.fields ?? []) {
        const value = values[field.key];
        if(field.type==="LOOKUP"&&value&&value!==old.values?.[field.key]&&staff&&
         !staff.permissions.includes((recordPageObjects.includes(field.target!)?field.target:"custom:"+field.target)+":READ"))throw Error("Field edit permission required");
        if (field.type === "LOOKUP" && value && !await lookupRecordExists(tx,field.target!,String(value))) throw Error("Lookup record not found");
      }
      const lookupId = (staff?requestedLookup:input.lookupId) || null;
      if(staff&&lookupId&&lookupId!==old.lookupId&&!staff.permissions.includes("custom:"+target+":READ"))throw Error("Field edit permission required");
      if (lookupId !== null && (typeof lookupId !== "string" || !target || !await tx.businessSetting.findUnique({
        where: { key: recordPrefix + target + "." + lookupId },
      }))) throw Error("Lookup record not found");
      const recordName = await customRecordName(tx, object, config.recordName, staff?requestedName:input.name, (previous?.value as { name?: string })?.name);
      const rules = await tx.businessSetting.findUnique({ where: { key: "setup.validation.custom:" + object } });
      validateRules(rules?.value, { ...values, name: recordName, lookupId });
      const prior = previous?.value as { createdBy?: string | null; createdAt?: string; owner?: string | null } | undefined;
      const timestamp = new Date().toISOString();
      const value = {
        name: recordName, lookupId, values,
        ...customRecordAudit(actorId, timestamp, prior),
      };
      await tx.businessSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
      await tx.auditLog.create({ data: {
        action: previous ? "CUSTOM_RECORD_UPDATED" : "CUSTOM_RECORD_CREATED",
        entity: object, entityId: id, actorId,
        before: previous ? { record: previous.value } : undefined,
        after: value,
      } });
      return { id, record: visibleRecord(staff,entity,value) };
    }, { isolationLevel: "Serializable" });
    for (let attempt = 0; ; attempt++) {
      try {
        return NextResponse.json(await write());
      } catch (error) {
        if (attempt >= 3 || input.action !== "save" || !(error instanceof Prisma.PrismaClientKnownRequestError) ||
          !["P2034", "P2010"].includes(error.code) ||
          (error.code === "P2010" && error.meta?.code !== "40001")) throw error;
      }
    }
  } catch (error) {
    if(error instanceof Error&&error.message==="Field edit permission required")return fail(error.message,403);
    const messages = ["Related records must be removed first","Custom API name must end in __c", "Object key already exists", "Unknown lookup object", "Unknown custom object or action",
      "Select a valid lookup object", "Invalid record ID", "Record not found", "Lookup record not found", "Invalid field definition", "Invalid field values", "Field API name is reserved", "Unsupported field type", "An object can have up to 30 custom fields", "Picklist requires 1–100 options of up to 255 characters", "Another custom object has a lookup to this object", "Confirm the object API name to delete its records", "Custom field not found", "Field API name already exists", "Existing records contain missing or incompatible values for this field"];
    return fail(error instanceof Error && (messages.includes(error.message) || /^(Invalid value:|Unknown field:|Validation:|Auto Number|Record Name label)| is required(?: and must be at most 100 characters)?$/.test(error.message)) ? error.message : "Unable to save custom object data", 409);
  }
}
