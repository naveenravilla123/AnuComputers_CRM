import { Prisma } from "@prisma/client";
import { activeCoverage, serviceDate, type AmcContract, type Coverage } from "./amc-policy";

export const amcInvoicePrefix = "service.amcInvoice.";
export const contractPrefix = "service.amc.";
const coveragePrefix = "service.coverage.";

export async function amcContracts(db: Prisma.TransactionClient, customerId?: string) {
  const settings = await db.businessSetting.findMany({ where: {
    key: { startsWith: contractPrefix },
    ...(customerId && { value: { path: ["customerId"], equals: customerId } }),
  }, orderBy: { key: "asc" } });
  return settings.map(setting => setting.value as AmcContract);
}

export async function readCaseCoverage(db: Prisma.TransactionClient, ids: string[]) {
  const results = await Promise.all(Array.from({ length: Math.ceil(ids.length / 500) }, (_, index) =>
    db.businessSetting.findMany({ where: { key: {
      in: ids.slice(index * 500, index * 500 + 500).map(id => coveragePrefix + id),
    } } })));
  return new Map(results.flat().map(row => [row.key.slice(coveragePrefix.length), row.value as Coverage]));
}

export async function captureCaseCoverage(db: Prisma.TransactionClient, caseId: string, customerId: string, assetId: string, createdAt: Date) {
  const coverage = activeCoverage(await amcContracts(db, customerId), assetId, serviceDate(createdAt));
  if (coverage) await saveCaseCoverage(db, caseId, coverage);
  return coverage;
}

export async function saveCaseCoverage(db: Prisma.TransactionClient, caseId: string, coverage: Coverage) {
  await db.businessSetting.create({ data: { key: coveragePrefix + caseId, value: coverage } });
}

type TaskCharges = { laborCost: Prisma.Decimal; parts: { cost: Prisma.Decimal; qty: number }[] };
export function billableServiceSubtotal(jobs: TaskCharges[], coverage?: Coverage | null) {
  return jobs.reduce((total, job) => {
    const labour = coverage?.coversLabour ? total : total.add(job.laborCost);
    return coverage?.coversParts ? labour : job.parts.reduce((sum, part) => sum.add(part.cost.mul(part.qty)), labour);
  }, new Prisma.Decimal(coverage?.visitFee ?? 0));
}
