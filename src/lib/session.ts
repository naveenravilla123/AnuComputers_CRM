import { prisma } from "./prisma";
import { getStaffSession } from "./staff-session";
import { adminAuditNameKey, bootstrapAdministratorId, bootstrapAdministratorName, systemAdministratorProfile } from "./admin-profile";
import { signature, validSignedSession } from "./signed-session";

export { signature };

export function staffTokenFromAdminEnvelope(envelope: string | undefined) {
  return envelope?.split(".")[1]?.match(/^staff_([a-f0-9]{64})$/)?.[1];
}

export async function signStaffAdminEnvelope(token: string) {
  const payload = `${Date.now() + 8 * 3600000}.staff_${token}`;
  return payload + "." + await signature(payload);
}

export type AdminAccess = { kind: "admin"; user: null; actorId?: string };

export async function adminSessionAccess(envelope: string | undefined): Promise<AdminAccess | null> {
  if (!await validSignedSession(envelope)) return null;
  const token = staffTokenFromAdminEnvelope(envelope);
  if (!token) return { kind: "admin", user: null };
  try {
    const staff = await getStaffSession(token);
    if (!staff || staff.profileId !== systemAdministratorProfile) return null;
    return { kind: "admin", user: null, actorId: "staff:" + staff.id };
  } catch {
    return null;
  }
}

export async function validSession(token: string | undefined) {
  return Boolean(await adminSessionAccess(token));
}

export async function administratorIdentity(access: AdminAccess) {
  if (access.actorId?.startsWith("staff:")) {
    const user = await prisma.staff.findUnique({
      where: { id: access.actorId.slice(6) }, select: { id: true, name: true, email: true },
    });
    if (user) return user;
  }
  const name = await prisma.businessSetting.findUnique({ where: { key: adminAuditNameKey } });
  const email = process.env.CRM_ADMIN_EMAIL?.trim().toLowerCase() ?? "";
  return { id: bootstrapAdministratorId, name: bootstrapAdministratorName(name?.value, email), email };
}
