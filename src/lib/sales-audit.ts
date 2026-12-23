import type { Prisma } from "@prisma/client";
import { prepareStandardAuditForWrite } from "./standard-audit-installation";
import { prisma } from "./prisma";
import type { RequestAccess } from "./request-access";

type AuditAccess = Extract<RequestAccess, { allowed: true }>["access"];

export function recordAuditActor(access: AuditAccess) {
  return access.kind === "staff"
    ? "staff:" + access.user.id
    : access.actorId ?? process.env.CRM_ADMIN_EMAIL?.trim().toLowerCase() ?? "Administrator";
}

export async function setRecordAuditActor(tx: Prisma.TransactionClient, access: AuditAccess) {
  const actor = recordAuditActor(access);
  await tx.$queryRaw`SELECT set_config('anu.record_actor', ${actor}, true)`;
}

export async function auditedSalesWrite<T>(
  access: AuditAccess,
  write: (tx: Prisma.TransactionClient) => Promise<T>,
  options?: { isolationLevel?: Prisma.TransactionIsolationLevel; timeout?: number },
) {
  await prepareStandardAuditForWrite();
  return prisma.$transaction(async tx => {
    await setRecordAuditActor(tx, access);
    return write(tx);
  }, options);
}
