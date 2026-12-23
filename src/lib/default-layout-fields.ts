import type { Prisma } from "@prisma/client";

export function appendDefaultField(value: Prisma.JsonValue, field: string): Prisma.InputJsonValue | undefined {
  const named = value && typeof value === "object" && !Array.isArray(value) ? value : undefined;
  const sections = named ? named.sections : value;
  if (!Array.isArray(sections) || sections.some(section =>
    section && typeof section === "object" && !Array.isArray(section) &&
    Array.isArray(section.fields) && section.fields.includes(field),
  )) return;

  const updated = [...sections];
  const index = updated.findIndex(section => section && typeof section === "object" && !Array.isArray(section) &&
    section.name === "Additional details" && Array.isArray(section.fields));
  if (index === -1) {
    const systemIndex = updated.findIndex(section => section && typeof section === "object" && !Array.isArray(section) &&
      typeof section.name === "string" && section.name.toLowerCase() === "system information");
    updated.splice(systemIndex === -1 ? updated.length : systemIndex, 0, {
      name: "Additional details", columns: 2, fields: [field],
    });
  } else {
    const section = updated[index] as { fields: Prisma.JsonArray };
    updated[index] = { ...section, fields: [...section.fields, field] };
  }
  return (named ? { ...named, sections: updated } : updated) as Prisma.InputJsonValue;
}

export async function addFieldToDefaultLayouts(db: Prisma.TransactionClient, entity: string, field: string) {
  const rows = await db.businessSetting.findMany({ where: { key: {
    in: ["setup.namedLayout." + entity + ".default", "setup.layout." + entity],
  } } });
  for (const row of rows) {
    const value = appendDefaultField(row.value, field);
    if (value) await db.businessSetting.update({ where: { key: row.key }, data: { value } });
  }
}
