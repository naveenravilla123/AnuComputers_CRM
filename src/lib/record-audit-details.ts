import type { Prisma } from "@prisma/client";

export const adminAuditNameKey = "setup.adminAuditName";

const legacyProfiles = new Set(["admin", "system administrator", "sales", "technician", "inventory", "finance"]);
const actorFields = ["createdBy", "lastModifiedBy", "owner"] as const;

export async function resolveRecordAudits(
  db: Prisma.TransactionClient,
  values: (Prisma.JsonValue | undefined)[],
  readable: (field: string) => boolean = () => true,
) {
  const records = values.map(value => value && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).filter(([field]) => readable(field)))
    : null);
  const actors = new Set(records.flatMap(record => actorFields.flatMap(field => {
    const value = record?.[field];
    return typeof value === "string" ? [value] : [];
  })));
  const staffIds = [...actors].flatMap(actor => actor.startsWith("staff:") ? [actor.slice(6)] :
    /^(?:c[a-z0-9]{24,31}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i.test(actor) ? [actor] : []);
  const emails = [...actors].filter(actor => actor.includes("@"));
  const adminEmail = process.env.CRM_ADMIN_EMAIL?.trim().toLowerCase();
  const isAdmin = (actor: string) => actor === "administrator" || actor === "system administrator" || actor === adminEmail;
  const storedAdminName = [...actors].some(actor => isAdmin(actor.toLowerCase()))
    ? (await db.businessSetting.findUnique({ where: { key: adminAuditNameKey } }))?.value : undefined;
  const adminName = typeof storedAdminName === "string" && storedAdminName.trim() ? storedAdminName.trim() : process.env.CRM_ADMIN_NAME?.trim();
  const users = staffIds.length || emails.length ? await db.staff.findMany({
    where: { OR: [
      ...(staffIds.length ? [{ id: { in: staffIds } }] : []),
      ...(emails.length ? [{ email: { in: emails, mode: "insensitive" as const } }] : []),
    ] },
    select: { id: true, email: true, name: true },
  }) : [];
  const names = new Map(users.flatMap(user => [
    ["staff:" + user.id, user.name.trim()], [user.id, user.name.trim()], [user.email.toLowerCase(), user.name.trim()],
  ]));
  for (const record of records) {
    if (!record) continue;
    for (const field of actorFields) {
      const value = record[field];
      if (typeof value !== "string") continue;
      const actor = value.toLowerCase();
      if (isAdmin(actor)) {
        record[field] = adminName || names.get(actor) || "Administrator";
      } else if (names.has(value) || value.startsWith("staff:") || value.includes("@") || staffIds.includes(value) ||
        legacyProfiles.has(actor) || actor.startsWith("profile.") || actor.startsWith("custom.")) {
        record[field] = names.get(value) || names.get(actor) || "Unknown user";
      }
    }
  }
  return records;
}

export async function resolveRecordAudit(
  db: Prisma.TransactionClient,
  value: Prisma.JsonValue | undefined,
  readable: (field: string) => boolean = () => true,
) {
  const [record] = await resolveRecordAudits(db, [value], readable);
  return record;
}
