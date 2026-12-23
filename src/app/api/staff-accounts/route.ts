import { bootstrapAdministratorId, bootstrapAdministratorName, systemAdministratorLabel, systemAdministratorProfile } from "@/lib/admin-profile";
import { adminAuditNameKey } from "@/lib/record-audit-details";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { adminSessionAccess } from "@/lib/session";
import { hashStaffPassword } from "@/lib/staff-password";
import { staffAttemptKey } from "@/lib/staff-signin-attempt";
import { staffRoles } from "@/lib/permissions";
import { auditedSalesWrite, recordAuditActor } from "@/lib/sales-audit";
import { isStaffWorkspaceRequest } from "@/lib/staff-request-context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status, headers });
const profilePrefix = "setup.customProfile.";
const assignmentPrefix = "setup.staffProfile.";
const permissionPrefix = "setup.permissionSet.";
const signedIn = (request: NextRequest) => isStaffWorkspaceRequest(request) ? null :
  adminSessionAccess(request.cookies.get("anu_session")?.value);

type PermissionSet = { name: string; permissions: string[]; staffIds: string[] };
const includesStaff = (set: PermissionSet, id: string) => Array.isArray(set.staffIds) && set.staffIds.includes(id);

export async function GET(request: NextRequest) {
  if (!await signedIn(request)) return fail("Unauthorized", 401);
  try {
    const [staff, credentials, settings] = await Promise.all([
      prisma.staff.findMany({ orderBy: [{ name: "asc" }, { id: "asc" }], select: {
        id: true, name: true, email: true, role: true, active: true,
      } }),
      prisma.businessSetting.findMany({ where: { key: { startsWith: "auth.staff." } }, select: { key: true } }),
      prisma.businessSetting.findMany({ where: { OR: [profilePrefix, assignmentPrefix, permissionPrefix]
        .map(prefix => ({ key: { startsWith: prefix } })).concat({ key: { startsWith: adminAuditNameKey } }) } }),
    ]);
    const ids = new Set(credentials.map(row => row.key.slice("auth.staff.".length)));
    const profiles = settings.filter(row => row.key.startsWith(profilePrefix)).map(row => ({
      id: row.key.slice(profilePrefix.length), ...(row.value as { name: string; role: string }),
    }));
    const sets = settings.filter(row => row.key.startsWith(permissionPrefix));
    const adminEmail = process.env.CRM_ADMIN_EMAIL?.trim().toLowerCase();
    const adminAuditName = bootstrapAdministratorName(settings.find(row => row.key === adminAuditNameKey)?.value, adminEmail);
    const bootstrap = adminEmail ? [{
      id: bootstrapAdministratorId, name: adminAuditName, email: adminEmail, role: "ADMIN",
      profileId: systemAdministratorProfile, active: true, provisioned: true, permissionSetIds: [], managedExternally: true,
    }] : [];
    return NextResponse.json({
      staff: [...bootstrap, ...staff.map(user => ({
        ...user, provisioned: ids.has(user.id),
        profileId: settings.find(row => row.key === assignmentPrefix + user.id)?.value ?? null,
        permissionSetIds: sets.filter(row => includesStaff(row.value as PermissionSet, user.id))
          .map(row => row.key.slice(permissionPrefix.length)),
      }))],
      profiles: [{ id: systemAdministratorProfile, name: systemAdministratorLabel, role: "ADMIN" }, ...profiles],
      adminAuditName,
      permissionSets: sets.map(row => ({ id: row.key.slice(permissionPrefix.length), name: (row.value as PermissionSet).name })),
    }, { headers });
  } catch {
    return fail("Unable to load users", 503);
  }
}

function userDetails(input: Record<string, unknown>) {
  const name = typeof input.name === "string" ? input.name.trim() : "";
  const email = typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
  if (!name || name.length > 150 || email.length > 254 || !/^\S+@\S+\.\S+$/.test(email)) throw Error("Invalid user details");
  if (email === process.env.CRM_ADMIN_EMAIL?.trim().toLowerCase()) throw Error("Reserved administrator email");
  return { name, email };
}

export async function POST(request: NextRequest) {
  const adminAccess = await signedIn(request);
  if (!adminAccess) return fail("Unauthorized", 401);
  if (request.headers.get("origin") !== request.nextUrl.origin) return fail("Invalid request origin", 403);
  try {
    const input = await request.json();
    const action = input.action;
    if (action === "adminDisplayName") {
      const name = typeof input.name === "string" ? input.name.trim() : "";
      if (!name || name.length > 150) return fail("Enter an administrator name of 1–150 characters");
      await prisma.$transaction(async tx => {
        await tx.businessSetting.upsert({
          where: { key: adminAuditNameKey }, create: { key: adminAuditNameKey, value: name }, update: { value: name },
        });
        await tx.auditLog.create({ data: { action: "ADMIN_DISPLAY_NAME_UPDATED", entity: "CRMSetup",
          entityId: adminAuditNameKey, actorId: recordAuditActor(adminAccess), after: { name } } });
      });
      return NextResponse.json({ ok: true }, { headers });
    }
    if (!["create", "edit", "reset", "disable", "enable", "profile", "permissionSets"].includes(action)) return fail("Invalid action");
    const credentials = ["create", "reset"].includes(action)
      ? await hashStaffPassword(typeof input.password === "string" ? input.password : "") : null;
    const result = await auditedSalesWrite(adminAccess, async tx => {
      let user;
      let emailChanged = false;
      let administratorChanged = false;
      if (action === "create") {
        const role = staffRoles.find(role => role === input.role);
        if (!role) throw Error("Invalid user role");
        const details = userDetails(input);
        const business = await tx.business.upsert({
          where: { slug: "anu-computers" }, create: { slug: "anu-computers", name: "Anu Computers" }, update: {},
        });
        user = await tx.staff.create({ data: { ...details, role, businessId: business.id } });
      } else {
        user = await tx.staff.findFirst({ where: { id: String(input.id), role: { in: [...staffRoles] } } });
        if (!user) throw Error("User not found");
        if (action === "disable" && await tx.jobCard.count({
          where: { technicianId: user.id, status: { notIn: ["DELIVERED", "CANCELLED"] } },
        })) throw Error("Reassign open jobs first");
        if (action === "enable" || action === "disable") {
          user = await tx.staff.update({ where: { id: user.id }, data: { active: action === "enable" } });
        }
        if (action === "edit") {
          const details = userDetails(input);
          emailChanged = details.email !== user.email;
          user = await tx.staff.update({ where: { id: user.id }, data: details });
        }
      }

      if (action === "create" || action === "profile" || action === "edit" && input.profileId !== undefined) {
        const key = assignmentPrefix + user.id;
        const profileId = input.profileId;
        const prior = await tx.businessSetting.findUnique({ where: { key } });
        administratorChanged = (prior?.value === systemAdministratorProfile) !== (profileId === systemAdministratorProfile);
        if (profileId == null || profileId === "") await tx.businessSetting.deleteMany({ where: { key } });
        else {
          if (typeof profileId !== "string" || !/^[a-z][a-z0-9-]{0,39}$/.test(profileId)) throw Error("Invalid profile assignment");
          const profile = await tx.businessSetting.findUnique({ where: { key: profilePrefix + profileId } });
          if (profileId !== systemAdministratorProfile && (profile?.value as { role?: string } | undefined)?.role !== user.role) throw Error("Profile must match the user role");
          await tx.businessSetting.upsert({ where: { key }, create: { key, value: profileId }, update: { value: profileId } });
        }
      }

      if (action === "permissionSets" || (action === "create" || action === "edit") && input.permissionSetIds !== undefined) {
        if (!Array.isArray(input.permissionSetIds) || input.permissionSetIds.some((id: unknown) => typeof id !== "string")) {
          throw Error("Invalid permission set assignment");
        }
        const keys = new Set<string>(input.permissionSetIds.map((id: string) => permissionPrefix + id));
        const sets = await tx.businessSetting.findMany({ where: { key: { startsWith: permissionPrefix } } });
        if ([...keys].some(key => !sets.some(row => row.key === key))) throw Error("Invalid permission set assignment");
        for (const row of sets) {
          const set = row.value as PermissionSet;
          const assigned = keys.has(row.key);
          if (assigned === includesStaff(set, user.id)) continue;
          const staffIds = (set.staffIds ?? []).filter(id => id !== user.id);
          if (assigned) staffIds.push(user.id);
          await tx.businessSetting.update({ where: { key: row.key }, data: { value: { ...set, staffIds } } });
        }
      }

      if (credentials) {
        const key = "auth.staff." + user.id;
        await tx.businessSetting.upsert({ where: { key }, create: { key, value: credentials }, update: { value: credentials } });
        await tx.businessSetting.deleteMany({ where: { key: staffAttemptKey(user.email) } });
      }
      if (action === "reset" || action === "disable" || emailChanged || administratorChanged) {
        await tx.businessSetting.deleteMany({ where: { key: { startsWith: "auth.session." }, value: { path: ["id"], equals: user.id } } });
      }
      await tx.auditLog.create({ data: {
        action: "STAFF_" + action.toUpperCase(), entity: "Staff", entityId: user.id, actorId: recordAuditActor(adminAccess),
        after: { active: user.active, role: user.role,
          ...(input.profileId !== undefined && { profileId: input.profileId || null }),
          ...(input.permissionSetIds !== undefined && { permissionSetIds: input.permissionSetIds }),
        },
      } });
      return { id: user.id };
    }, { isolationLevel: "Serializable" });
    return NextResponse.json(result, { headers });
  } catch (error) {
    const known = ["Invalid user details", "Invalid user role", "User not found", "Invalid profile assignment",
      "Profile must match the user role", "Invalid permission set assignment", "Reserved administrator email",
      "Reassign open jobs first", "Password must be at least 12 characters and at most 256 bytes"];
    return fail(error instanceof Error && known.includes(error.message) ? error.message :
      "Unable to save user. Check for a duplicate email or retry.", 409);
  }
}
