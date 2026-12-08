import type { Prisma } from "@prisma/client";
import { resolveRecordAudits } from "./record-audit-details";
import { recordSystemFields } from "./setup-metadata";

export async function addTableColumnValues<T extends Record<string, unknown>>(
  db: Prisma.TransactionClient, entity: string, rows: T[],
  readable: (key: string) => boolean = () => true,
) {
  if (!rows.length) return rows;
  const setting = await db.businessSetting.findUnique({ where: { key: "setup.tableColumns." + entity } });
  if (!Array.isArray(setting?.value)) return rows;
  const keys = new Set(setting.value.filter((key): key is string => typeof key === "string" && readable(key)));
  const auditKeys = recordSystemFields.filter(field => field.key !== "id" && keys.has(field.key));
  const fields = [...keys].some(key => key.startsWith("custom_")) ? await db.customField.findMany({
    where: { entity, key: { in: [...keys] }, type: { not: "LOOKUP" } }, select: { key: true },
  }) : [];
  if (!auditKeys.length && !fields.length) return rows;

  const auditPrefix = "record.audit." + entity + ".";
  const customPrefix = "custom.values." + entity + ".";
  const auditSettings = new Map<string, Prisma.JsonValue>();
  const customSettings = new Map<string, Prisma.JsonValue>();
  const ids = rows.map(row => String(row.id));
  for (let offset = 0; offset < ids.length; offset += 500) {
    const batch = ids.slice(offset, offset + 500);
    const records = await db.businessSetting.findMany({
      where: { key: { in: [
        ...(auditKeys.length ? batch.map(id => auditPrefix + id) : []),
        ...(fields.length ? batch.map(id => customPrefix + id) : []),
      ] } },
      select: { key: true, value: true },
    });
    for (const record of records) {
      if (record.key.startsWith(auditPrefix)) auditSettings.set(record.key.slice(auditPrefix.length), record.value);
      else customSettings.set(record.key.slice(customPrefix.length), record.value);
    }
  }
  const audits = await resolveRecordAudits(db, ids.map(id => auditSettings.get(id)), key => keys.has(key));
  return rows.map((row, index) => {
    const custom = customSettings.get(ids[index]);
    const values = custom && typeof custom === "object" && !Array.isArray(custom) ? custom : {};
    return {
      ...row,
      ...Object.fromEntries(fields.map(({ key }) => [key, values[key] ?? null])),
      ...Object.fromEntries(auditKeys.map(({ key }) => [key, audits[index]?.[key] ?? row[key] ?? null])),
    };
  });
}
