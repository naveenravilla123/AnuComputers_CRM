export const systemAdministratorProfile = "system-administrator";
export const systemAdministratorLabel = "System Administrator";
export const bootstrapAdministratorId = "bootstrap-administrator";
export const adminAuditNameKey = "setup.adminAuditName";

export function bootstrapAdministratorName(configured: unknown, email = process.env.CRM_ADMIN_EMAIL) {
  const name = typeof configured === "string" ? configured.trim() : "";
  return name || process.env.CRM_ADMIN_NAME?.trim() || email?.trim().split("@")[0] || "Administrator";
}
