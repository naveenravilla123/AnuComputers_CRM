import type { Prisma } from "@prisma/client";

export const approverKey = "setup.serviceApprover";
export const approvalPrefix = "service.approval.";

export type ProposedPart = {
  id: string; jobId: string; productId: string; branchId: string;
  name: string; qty: number; unitPrice: string;
};
export type ServiceApproval = {
  parts: ProposedPart[];
  request?: {
    submittedBy: string; approver: string; approverName: string; estimate: string; requestedAt: string;
    approvedAt?: string; consentChannel?: string;
  };
};

export async function saveServiceApproval(db: Prisma.TransactionClient, id: string, value: ServiceApproval) {
  const key = approvalPrefix + id;
  await db.businessSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
}

export function mayApproveService(request: ServiceApproval["request"], actor: string) {
  return !!request && request.approver === actor && request.submittedBy !== actor && !request.approvedAt;
}
