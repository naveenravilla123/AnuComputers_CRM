export type Coverage = {
  contractId: string;
  source?: "amcObject";
  deviceId?: string;
  deviceLabel?: string;
  contractName: string;
  startDate: string;
  endDate: string;
  coversLabour: boolean;
  coversParts: boolean;
  visitFee: string;
};

export type AmcContract = Omit<Coverage, "contractId" | "contractName"> & {
  id: string;
  name: string;
  customerId: string;
  annualFee: string;
  invoiceId?: string;
  assetIds: string[];
};

export function serviceDate(time = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(time);
  const part = (type: string) => parts.find(item => item.type === type)?.value;
  return [part("year"), part("month"), part("day")].join("-");
}

export function activeCoverage(contracts: AmcContract[], assetId: string, date = serviceDate()): Coverage | null {
  const contract = contracts.find(item => item.assetIds.includes(assetId) && item.startDate <= date && date <= item.endDate);
  if (!contract) return null;
  const { id, name, startDate, endDate, coversLabour, coversParts, visitFee } = contract;
  return { contractId: id, contractName: name, startDate, endDate, coversLabour, coversParts, visitFee };
}

export function isFullyCovered(coverage?: Coverage | null) {
  return Boolean(coverage?.coversLabour && coverage.coversParts && Number(coverage.visitFee) === 0);
}

export const serviceStages = [
  { label: "Intake", statuses: ["RECEIVED", "DIAGNOSIS"] },
  { label: "Awaiting approval", statuses: ["AWAITING_APPROVAL"] },
  { label: "In progress", statuses: ["APPROVED", "REPAIR", "QUALITY_CHECK"] },
  { label: "Ready for pickup", statuses: ["READY_FOR_PICKUP"] },
  { label: "Closed", statuses: ["DELIVERED", "CANCELLED", "CLOSED", "COMPLETED"] },
];

export function serviceStage(status: string) {
  return serviceStages.find(stage => stage.statuses.includes(status))?.label ?? status;
}

export const previousServiceStep: Record<string, string> = {
  DIAGNOSIS: "RECEIVED",
  AWAITING_APPROVAL: "DIAGNOSIS",
  APPROVED: "AWAITING_APPROVAL",
  QUALITY_CHECK: "REPAIR",
  READY_FOR_PICKUP: "QUALITY_CHECK",
};

export function nextCaseStep(status: string, covered: boolean) {
  switch (status) {
    case "RECEIVED":
    case "DIAGNOSIS": return covered ? { status: "REPAIR", label: "Start covered service" } :
      { status: "AWAITING_APPROVAL", label: "Move to approval" };
    case "AWAITING_APPROVAL": return { status: "REPAIR", label: "Approve and start service" };
    case "APPROVED": return { status: "REPAIR", label: "Start service" };
    case "REPAIR":
    case "QUALITY_CHECK": return { status: "READY_FOR_PICKUP", label: "Mark service complete" };
    case "READY_FOR_PICKUP": return { status: "DELIVERED", label: "Close case" };
    default: return null;
  }
}
