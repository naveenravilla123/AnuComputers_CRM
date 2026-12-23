import { prisma } from "./prisma";
import { enableRecordAudit } from "./standard-records";

export const standardAuditKey = "setup.standardRecordAudit.v3";

export async function ensureStandardAudit() {
  if (await prisma.businessSetting.findUnique({ where: { key: standardAuditKey } })) return;
  await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT 1 AS locked FROM (SELECT pg_advisory_xact_lock(8203191)) AS held`;
    if (await tx.businessSetting.findUnique({ where: { key: standardAuditKey } })) return;
    await tx.$executeRawUnsafe("SET LOCAL lock_timeout = '3s'");
    await enableRecordAudit(tx);
    await tx.businessSetting.create({ data: { key: standardAuditKey, value: true } });
  }, { timeout: 15000 });
}

let installation: Promise<void> | undefined;
let retryAfter = 0;

export async function prepareStandardAuditForWrite() {
  if (Date.now() < retryAfter) return;
  installation ??= ensureStandardAudit().catch(() => {
    // Preserve writes in deployments whose runtime database user cannot install triggers.
    retryAfter = Date.now() + 60000;
    installation = undefined;
  });
  await installation;
}
