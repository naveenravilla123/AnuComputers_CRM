import type { Prisma } from "@prisma/client";

export const serviceWorkPrefix = "service.work.";
export type CaseDevice = {
  brand: string; model: string; serialNumber: string; condition: string; receivedAccessories: string;
};
export type CaseWork = {
  device: CaseDevice | null;
  createdByStaffId: string | null;
  technicianId: string | null;
  diagnosis: string;
  notes: string;
  laborCost: string;
  parts: { id: string; productId: string; qty: number; cost: string; product: { name: string } }[];
};

export function newCaseWork(device: CaseDevice | null, staffId?: string): CaseWork {
  return { device, createdByStaffId: staffId ?? null, technicianId: null, diagnosis: "", notes: "", laborCost: "0", parts: [] };
}

export async function saveCaseWork(db: Prisma.TransactionClient, id: string, value: CaseWork) {
  const key = serviceWorkPrefix + id;
  await db.businessSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
}
