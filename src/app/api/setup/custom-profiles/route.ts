import {technicianServiceAccess} from "@/lib/technician-service-access";
import { systemAdministratorProfile } from "@/lib/admin-profile";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { validSession } from "@/lib/session";
import { normalizePermissions, objectPermissionCatalog, staffRoles } from "@/lib/permissions";

import { currentSecurityFields, securityFieldCatalog, validateSecurityFields } from "@/lib/security-field-catalog";

export const dynamic = "force-dynamic";
const prefix = "setup.customProfile.";
const assignment = "setup.staffProfile.";
const fail = (error: string, status: number) => NextResponse.json({ error }, { status });
const signedIn = (request: NextRequest) => validSession(request.cookies.get("anu_session")?.value);
const validId = (id: unknown): id is string => typeof id === "string" && /^[a-z][a-z0-9-]{0,39}$/.test(id);

export async function GET(request: NextRequest) {
  if (!await signedIn(request)) return fail("Unauthorized", 401);
  try {
    const [settings, fieldCatalog] = await Promise.all([
      prisma.businessSetting.findMany({ where: { OR: [
        { key: { startsWith: prefix } }, { key: { startsWith: assignment } },
        { key: { startsWith: "setup.profile." } }, { key: { startsWith: "setup.fieldSecurity." } },
      ] } }),
      securityFieldCatalog(prisma),
    ]);
    const catalog=objectPermissionCatalog(fieldCatalog);
    const values = new Map(settings.map(row => [row.key, row.value]));
    const grants = (key: string, fallback: unknown = []) => currentSecurityFields(values.get("setup.fieldSecurity." + key) ?? fallback, fieldCatalog);
    return NextResponse.json({
      catalog,
      fieldCatalog, technicianService:technicianServiceAccess(fieldCatalog),
      roleProfiles: staffRoles.map(role => ({
        id: role, value: { name: role[0] + role.slice(1).toLowerCase(), role,
          permissions: normalizePermissions(values.get("setup.profile." + role) ?? (role==="TECHNICIAN"?technicianServiceAccess(fieldCatalog).permissions:[]),catalog), fieldPermissions: grants("profile." + role, role==="TECHNICIAN"&&!values.has("setup.profile."+role)?technicianServiceAccess(fieldCatalog).fieldPermissions:[]) },
      })),
      profiles: settings.filter(row => row.key.startsWith(prefix)).map(row => {
        const id = row.key.slice(prefix.length);
        const value = row.value as { name: string; role: string; permissions: string[]; fieldPermissions?: string[] };
        return { id, value: { ...value, permissions:normalizePermissions(value.permissions,catalog), fieldPermissions: grants("custom." + id, value.fieldPermissions) } };
      }),
      assignments: Object.fromEntries(settings.filter(row => row.key.startsWith(assignment))
        .map(row => [row.key.slice(assignment.length), row.value])),
    }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return fail("Unable to load profiles", 503);
  }
}

export async function POST(request: NextRequest) {
  if (!await signedIn(request)) return fail("Unauthorized", 401);
  if (request.headers.get("origin") !== request.nextUrl.origin) return fail("Invalid origin", 403);
  try {
    const input = await request.json();
    await prisma.$transaction(async tx => {
      const fieldCatalog=await securityFieldCatalog(tx);
      const catalog=objectPermissionCatalog(fieldCatalog);
      if (input.action === "role") {
        const role = staffRoles.find(role => role === input.role);
        if (!role) throw Error("Invalid profile");
        const permissions = normalizePermissions(input.permissions,catalog);
        if (!Array.isArray(input.permissions) || input.permissions.some((item: unknown) => typeof item !== "string" || !permissions.includes(item))) throw Error("Invalid permissions");
        const fieldPermissions = validateSecurityFields(input.fieldPermissions,fieldCatalog);
        for (const [key, value] of [
          ["setup.profile." + role, permissions], ["setup.fieldSecurity.profile." + role, fieldPermissions],
        ] as const) {
          await tx.businessSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
        }
        await tx.auditLog.create({ data: { action: "ROLE_PROFILE_SAVED", entity: "CRMSetup", entityId: role } });
        return;
      }
      if (input.action === "save") {
        const { id, name, role } = input;
        if (!validId(id) || id === systemAdministratorProfile || typeof name !== "string" || !name.trim() || name.length > 100 ||
            !staffRoles.some(value => value === role)) throw Error("Invalid profile");
        const key = prefix + id;
        const existing = await tx.businessSetting.findUnique({ where: { key } });
        if (input.create === true && existing) throw Error("Profile key already exists");
        const prior = existing?.value as { role?: string; fieldPermissions?: string[] } | undefined;
        if (prior && prior.role !== role) throw Error("A profile cannot change its base role");
        const source = "setup.profile." + role;
        const security = "setup.fieldSecurity.profile." + role;
        const rows = await tx.businessSetting.findMany({ where: { key: { in: [source, security] } } });
        const requested = input.permissions ?? rows.find(row => row.key === source)?.value ?? [];
        const permissions = normalizePermissions(requested,catalog);
        if (!Array.isArray(requested) || requested.some(item => !permissions.includes(item))) throw Error("Invalid permissions");
        const grants = rows.find(row => row.key === security)?.value;
        const fieldPermissions = input.fieldPermissions === undefined
          ? prior?.fieldPermissions ?? (Array.isArray(grants) ? grants.filter(item => typeof item === "string") : [])
          : validateSecurityFields(input.fieldPermissions,fieldCatalog);
        const value = { name: name.trim(), role, permissions, fieldPermissions };
        await tx.businessSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
        if (input.fieldPermissions !== undefined) {
          const key = "setup.fieldSecurity.custom." + id;
          await tx.businessSetting.upsert({ where: { key }, create: { key, value: fieldPermissions }, update: { value: fieldPermissions } });
        }
        await tx.auditLog.create({ data: { action: "CUSTOM_PROFILE_SAVED", entity: "CRMSetup", entityId: id, after: value } });
        return;
      }
      if (input.action !== "assign" || typeof input.staffId !== "string") throw Error("Invalid assignment");
      const staff = await tx.staff.findUnique({ where: { id: input.staffId } });
      if (!staff?.active) throw Error("Active staff member required");
      const key = assignment + staff.id;
      const prior = await tx.businessSetting.findUnique({ where: { key } });
      if (prior?.value === systemAdministratorProfile) throw Error("Change administrator assignments in User Management");
      if (input.profileId === null) {
        await tx.businessSetting.deleteMany({ where: { key } });
      } else {
        if (!validId(input.profileId)) throw Error("Invalid assignment");
        const row = await tx.businessSetting.findUnique({ where: { key: prefix + input.profileId } });
        const profile = row?.value as { role?: string } | undefined;
        if (profile?.role !== staff.role) throw Error("Profile must match the staff role");
        await tx.businessSetting.upsert({ where: { key }, create: { key, value: input.profileId }, update: { value: input.profileId } });
      }
      await tx.auditLog.create({ data: { action: "CUSTOM_PROFILE_ASSIGNED", entity: "Staff", entityId: staff.id,
        after: { profileId: input.profileId } } });
    }, { isolationLevel: "Serializable" });
    return NextResponse.json({ ok: true });
  } catch (error) {
    const messages = ["Invalid profile", "Invalid permissions", "A profile cannot change its base role",
      "Profile key already exists", "Invalid field permissions", "Field edit access requires read access",
      "Change administrator assignments in User Management", "Invalid assignment", "Active staff member required", "Profile must match the staff role"];
    return fail(error instanceof Error && messages.includes(error.message) ? error.message : "Unable to save profile configuration", 409);
  }
}
