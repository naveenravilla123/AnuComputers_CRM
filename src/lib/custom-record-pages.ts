import {canReadStaffField,type StaffAccess} from "./staff-field-access";
import { relatedColumnKey, resolveTableColumns } from "./table-columns";
import type { Prisma } from "@prisma/client";
import { customLayoutFields, defaultCustomLayout, type CustomLayoutDefinition } from "./custom-object-layout";
import { effectiveLayout } from "./effective-layout";
import { resolveRecordAudit, resolveRecordAudits } from "./record-audit-details";
import { resolveLayout } from "./record-layout";
import { defaultRecordTabs, recordPageObjects, recordRelationships, type RecordPageData, type RecordTab } from "./record-pages";
import { fieldLabel } from "./setup-metadata";
import { standardRecords } from "./standard-records";

type Definition = CustomLayoutDefinition & { key: string };
type Lookup = { key: string; label: string; target: string };
const definitionPrefix = "setup.customObject.";
export const customRecordPrefix = "custom.record.";

export async function customPageDefinitions(db: Prisma.TransactionClient): Promise<Definition[]> {
  const rows = await db.businessSetting.findMany({ where: { key: { startsWith: definitionPrefix } }, orderBy: { key: "asc" } });
  return rows.map(row => ({ ...row.value as CustomLayoutDefinition, key: row.key.slice(definitionPrefix.length) }));
}

function lookups(definition: Definition): Lookup[] {
  return [
    ...(definition.lookup ? [{ key: "lookupId", label: "Related record", target: definition.lookup }] : []),
    ...(definition.fields ?? []).flatMap(field => field.type === "LOOKUP" && field.target
      ? [{ key: field.key, label: field.label, target: field.target }] : []),
  ];
}

function incoming(entity: string, definitions: Definition[]) {
  return definitions.flatMap(definition => lookups(definition).filter(field =>
    (recordPageObjects.includes(field.target) ? field.target : "custom:" + field.target) === entity,
  ).map(field => ({
    key: "child:" + definition.key + ":" + field.key,
    label: definition.name + " (" + field.label + ")",
    target: "custom:" + definition.key,
    field: field.key,
  })));
}

export function pageCatalog(definitions: Definition[]) {
  return [
    ...recordPageObjects.map(key => ({ key, label: fieldLabel(key) })),
    ...definitions.map(definition => ({ key: "custom:" + definition.key, label: definition.name })),
  ].map(object => {
    const native = recordRelationships(object.key);
    const children = incoming(object.key, definitions);
    const defaults = defaultRecordTabs(object.key);
    if (children.length) {
      const related = defaults.find(tab => tab.label === "Related");
      if (related) related.lists.push(...children.map(list => list.key));
      else defaults.push({ label: "Related", lists: children.map(list => list.key) });
    }
    return { ...object, defaults, relations: [...native, ...children].map(({ key, label, target }) => ({ key, label, target })) };
  });
}

export async function pageTabs(db: Prisma.TransactionClient, entity: string, profiles: (string | undefined)[], defaults: RecordTab[]) {
  const keys = [...new Set([...profiles.filter(Boolean), "default"])].map(profile => "setup.recordPage." + profile + "." + entity);
  const configs = await db.businessSetting.findMany({ where: { key: { in: keys } } });
  const tabs = keys.map(key => configs.find(row => row.key === key)?.value).find(Array.isArray);
  return (tabs as RecordTab[] | undefined) ?? defaults;
}

export async function customRelatedLists(db: Prisma.TransactionClient, entity: string, id: string,
  definitions: Definition[], tabs: RecordTab[], params: URLSearchParams, staff?:StaffAccess|null) {
  return Promise.all(incoming(entity, definitions).filter(list => tabs.some(tab => tab.lists.includes(list.key))&&(!staff||canReadStaffField(staff,list.target,list.field)))
    .map(async ({ field, ...list }) => {
      const prefix = customRecordPrefix + list.target.slice(7) + ".";
      const offset = params.get("list") === list.key ? Math.min(5000, Math.max(0, Number.parseInt(params.get("offset") ?? "", 10) || 0)) : 0;
      const target = definitions.find(definition => "custom:" + definition.key === list.target);
      const [settings, rows] = await Promise.all([
        db.businessSetting.findUnique({ where: { key: relatedColumnKey(entity, list.key) } }),
        db.businessSetting.findMany({
        where: { key: { startsWith: prefix }, value: { path: field === "lookupId" ? [field] : ["values", field], equals: id } },
        orderBy: { key: "asc" }, skip: offset, take: 51,
        }),
      ]);
      const available = target ? customLayoutFields(target).filter(field => field.key !== "lookupId" &&
        !target.fields?.some(item => item.key === field.key && item.type === "LOOKUP")) : [{ key: "name", label: "Record Name" }];
      const columns = resolveTableColumns(staff?available.filter(field=>canReadStaffField(staff,list.target,field.key)):available, ["name"], Array.isArray(settings?.value) ? settings.value as string[] : undefined);
      const page = rows.slice(0, 50);
      const recordValues = columns.some(column => ["owner", "createdBy", "lastModifiedBy"].includes(column.key))
        ? await resolveRecordAudits(db, page.map(row => row.value)) : page.map(row => row.value);
      const records = page.map((row, index) => {
        const value = (recordValues[index] ?? {}) as Record<string, unknown>;
        const values = value.values as Record<string, unknown> | undefined;
        return { id: row.key.slice(prefix.length), ...Object.fromEntries(columns.map(({ key }) => [key, values?.[key] ?? value[key]])) };
      });
      return {
        ...list, columns, hasMore: rows.length > 50, rows: records,
      };
    }));
}

export async function customRecordPage(db: Prisma.TransactionClient, entity: string, id: string, params: URLSearchParams,staff?:StaffAccess&{role:string;profileId?:string}): Promise<RecordPageData | null> {
  const object = entity.slice(7);
  const [definitions, row] = await Promise.all([
    customPageDefinitions(db),
    db.businessSetting.findUnique({ where: { key: customRecordPrefix + object + "." + id } }),
  ]);
  const definition = definitions.find(item => item.key === object);
  if (!definition || !row) return null;
  const [record, layout, tabs] = await Promise.all([
    resolveRecordAudit(db, row.value),
    effectiveLayout(db, entity, [],staff?.role??"ADMIN",staff?.profileId, defaultCustomLayout(definition)),
    pageTabs(db, entity, staff?[staff.profileId,staff.role]:["ADMIN"], pageCatalog(definitions).find(item => item.key === entity)?.defaults ?? []),
  ]);
  if (!record) return null;
  const values = record.values as Record<string, unknown> | undefined;
  const fields = customLayoutFields(definition).filter(field=>!staff||canReadStaffField(staff,entity,field.key));
  const byKey = new Map(fields.map(field => [field.key, field]));
  const lookupByKey = new Map(lookups(definition).map(field => [field.key, field.target]));
  const sections = resolveLayout(layout, [...byKey.keys()], "System Information", {
    hideUnplaced: true,
    required: fields.filter(field => field.kind === "System" || field.key === "name").map(field => field.key),
  });
  const [details, lists] = await Promise.all([
    Promise.all(sections.map(async section => ({ ...section, fields: await Promise.all(section.fields.map(async key => {
      const label = byKey.get(key)?.label ?? key;
      const value = values?.[key] ?? record[key] ?? null;
      const target = lookupByKey.get(key);
      if (!target || typeof value !== "string" || !value) return { label, value };
      const standard = recordPageObjects.includes(target);
      if(staff&&!canReadStaffField(staff,standard?target:"custom:"+target,"name"))return {label,value:"Related record unavailable"};
      const match = standard ? (await standardRecords(db, target, value, "", 0)).rows[0]
        : (await db.businessSetting.findUnique({ where: { key: customRecordPrefix + target + "." + value } }))?.value as { name?: string } | undefined;
      if (!match) return { label, value: "Related record unavailable" };
      const caption = "number" in match ? match.name ?? match.number : match.name;
      return {
        label, value: caption ?? fieldLabel(target),
        lookup: { entity: standard ? target : "custom:" + target, id: value },
      };
    })) }))),
    customRelatedLists(db, entity, id, definitions, tabs, params,staff),
  ]);
  return {
    title: String((!staff||canReadStaffField(staff,entity,"name")?record.name:null) ?? definition.name), objectLabel: definition.name, sections: details,
    tabs: tabs.flatMap(tab => {
      const related = tab.lists.flatMap(key => lists.filter(list => list.key === key));
      return related.length ? [{ label: tab.label, lists: related }] : [];
    }),
  };
}
