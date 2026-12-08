import type { Prisma } from "@prisma/client";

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
  const staffIds = [...actors].filter(actor => actor.startsWith("staff:")).map(actor => actor.slice(6));
  const emails = [...actors].filter(actor => actor.includes("@"));
  const adminEmail = process.env.CRM_ADMIN_EMAIL?.trim().toLowerCase();
  const users = staffIds.length || emails.length ? await db.staff.findMany({
    where: { OR: [
      ...(staffIds.length ? [{ id: { in: staffIds } }] : []),
      ...(emails.length ? [{ email: { in: emails, mode: "insensitive" as const } }] : []),
    ] },
    select: { id: true, email: true, name: true },
  }) : [];
  const names = new Map(users.flatMap(user => [
    ["staff:" + user.id, user.name.trim()], [user.email.toLowerCase(), user.name.trim()],
  ]));
  for (const record of records) {
    if (!record) continue;
    for (const field of actorFields) {
      const value = record[field];
      if (typeof value !== "string") continue;
      const actor = value.toLowerCase();
      if (actor === "administrator" || adminEmail && actor === adminEmail) {
        record[field] = process.env.CRM_ADMIN_NAME?.trim() || names.get(actor) || "Administrator";
      } else if (value.startsWith("staff:") || value.includes("@")) {
        record[field] = names.get(value.startsWith("staff:") ? value : actor) || "Unknown user";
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
