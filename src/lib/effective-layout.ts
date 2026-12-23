import type { Prisma } from "@prisma/client";
import { defaultLayout, type Layout } from "./setup-metadata";

export async function effectiveLayout(
  db: Prisma.TransactionClient,
  entity: string,
  customKeys: string[],
  role?: string,
  profileId?: string,
  fallback?: Layout,
) {
  const profileAssignment = profileId && await db.businessSetting.findUnique({
    where: { key: "setup.layoutAssignment." + profileId + "." + entity },
  });
  const assignment = profileAssignment || (role && await db.businessSetting.findUnique({
    where: { key: "setup.layoutAssignment." + role + "." + entity },
  }));
  const assignedId = assignment && typeof assignment.value === "string" ? assignment.value : "default";
  const namedPrefix = "setup.namedLayout." + entity + ".";
  const legacyKey = "setup.layout." + entity;
  const settings = await db.businessSetting.findMany({
    where: { key: { in: [namedPrefix + assignedId, namedPrefix + "default", legacyKey] } },
  });

  const legacy = settings.find(row => row.key === legacyKey)?.value;
  for (const id of new Set([assignedId, "default"])) {
    // Auto-created custom defaults track the schema until an administrator saves a layout.
    if (id === "default" && fallback && !Array.isArray(legacy)) continue;
    const value = settings.find(row => row.key === namedPrefix + id)?.value;
    if (value && typeof value === "object" && !Array.isArray(value) && Array.isArray(value.sections)) {
      return value.sections;
    }
  }

  const base = (fallback ?? defaultLayout(entity, customKeys)).sections;
  return Array.isArray(legacy) ? [base[0], ...legacy] : base;
}
