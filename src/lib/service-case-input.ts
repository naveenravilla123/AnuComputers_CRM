import { Prisma } from "@prisma/client";
import { getStandardOverrides, serviceCaseRequirements } from "./standard-field-overrides";

export const serviceCasePriorities = ["NORMAL", "HIGH", "URGENT"] as const;

export async function serviceCaseIntakeFields(db: Prisma.TransactionClient, input: Record<string, unknown>) {
  const overrides = await getStandardOverrides(db, "ServiceCase");
  const required = serviceCaseRequirements(overrides);
  const issue = typeof input.issue === "string" ? input.issue.trim() : "";
  const priority = typeof input.priority === "string" ? input.priority.trim().toUpperCase() : "";
  const estimate = input.estimate == null ? "" : String(input.estimate).trim();
  const labels = {
    issue: overrides.issue?.label ?? "Reported issue",
    priority: overrides.priority?.label ?? "Priority",
    estimate: overrides.estimate?.label ?? "Estimate",
  };
  for (const [key, value] of Object.entries({ issue, priority, estimate }) as [keyof typeof required, string][]) {
    if (required[key] && !value) throw Error("Validation: " + labels[key] + " is required");
  }
  if (issue.length > 2000) throw Error("Validation: " + labels.issue + " must be at most 2000 characters.");
  if (priority && !serviceCasePriorities.some(option => option === priority)) throw Error("Validation: Select a valid " + labels.priority + ".");
  if (estimate && !/^\d{1,10}(\.\d{1,2})?$/.test(estimate)) throw Error("Validation: Enter a valid " + labels.estimate + ".");
  return { issue, ...(priority && { priority }), ...(estimate && { estimate: new Prisma.Decimal(estimate) }) };
}
