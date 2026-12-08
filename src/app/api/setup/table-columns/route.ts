import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { authorizeRequest } from "@/lib/request-access";
import { isStaffWorkspaceRequest } from "@/lib/staff-request-context";
import { validSession } from "@/lib/session";
import { canReadStaffField } from "@/lib/staff-field-access";
import { objectManagerCatalog } from "@/lib/object-manager-catalog";
import { fieldLabel, recordSystemFields } from "@/lib/setup-metadata";
import { getStandardOverrides } from "@/lib/standard-field-overrides";
import { parseTableColumns, type TableColumn } from "@/lib/table-columns";

export const dynamic = "force-dynamic";
const fail = (error: string, status: number) => NextResponse.json({ error }, { status });
const noStore = { "Cache-Control": "private, no-store" };

async function catalog(entity: string): Promise<TableColumn[] | null> {
  if (Object.hasOwn(objectManagerCatalog, entity)) {
    const [overrides, fields] = await Promise.all([
      getStandardOverrides(prisma, entity),
      prisma.customField.findMany({ where: { entity, type: { not: "LOOKUP" } }, select: { key: true, label: true } }),
    ]);
    const systemLabels = new Map(recordSystemFields.map(field => [field.key, field.label]));
    const columns = objectManagerCatalog[entity]
      .filter(field => !field.key.endsWith("Id") && field.key !== "id" &&
        !field.type.includes("→") && !["Json","Bytes"].includes(field.type))
      .map(({ key }) => ({ key, label: overrides[key]?.label || systemLabels.get(key) || fieldLabel(key) }));
    const keys = new Set(columns.map(column => column.key));
    return [...columns, ...recordSystemFields.filter(field => field.key !== "id" && !keys.has(field.key))
      .map(({ key, label }) => ({ key, label })), ...fields];
  }
  if (!/^custom:[a-z][a-z0-9_]{0,39}$/.test(entity)) return null;
  const record = await prisma.businessSetting.findUnique({
    where: { key: "setup.customObject." + entity.slice(7) },
  });
  if (!record?.value || typeof record.value !== "object" || Array.isArray(record.value)) return null;
  const fields = Array.isArray(record.value.fields) ? record.value.fields : [];
  return [{ key: "name", label: "Name" }, { key: "owner", label: "Owner" },
    { key: "createdBy", label: "Created By" }, { key: "lastModifiedBy", label: "Last Modified By" },
    { key: "createdAt", label: "Created Date" }, { key: "updatedAt", label: "Last Modified Date" },
    ...fields.flatMap(field => field && typeof field === "object" && !Array.isArray(field)
      && typeof field.key === "string" && typeof field.label === "string" && field.type !== "LOOKUP"
      ? [{ key: "field:" + field.key, label: field.label }] : [])];
}

function settingKey(entity: string) {
  return "setup.tableColumns." + entity;
}

export async function GET(request: NextRequest) {
  const auth = await authorizeRequest(request);
  if (!auth.allowed) return fail("Sign in to view table columns.", 401);
  const entity = request.nextUrl.searchParams.get("entity") ?? "";
  const staff = auth.access.kind === "staff" ? auth.access.user : null;
  if (staff && !staff.permissions.includes(entity + ":READ")) return fail("Object access required.", 403);
  try {
    const columns = await catalog(entity);
    if (!columns) return fail("Unknown object.", 404);
    const setting = await prisma.businessSetting.findUnique({ where: { key: settingKey(entity) } });
    const available = staff ? columns.filter(column => canReadStaffField(staff, entity, column.key)) : columns;
    const savedKeys = new Set(available.map(column => column.key));
    const keys = Array.isArray(setting?.value)
      ? setting.value.filter((key): key is string => typeof key === "string" && savedKeys.has(key))
      : null;
    return NextResponse.json({ available, keys: parseTableColumns(keys, available) }, { headers: noStore });
  } catch {
    return fail("Unable to load table columns.", 503);
  }
}

export async function PUT(request: NextRequest) {
  if (isStaffWorkspaceRequest(request) || !await validSession(request.cookies.get("anu_session")?.value)) {
    return fail("Administrator access required.", 403);
  }
  if (request.headers.get("origin") !== request.nextUrl.origin) return fail("Invalid origin.", 403);
  const entity = request.nextUrl.searchParams.get("entity") ?? "";
  try {
    const available = await catalog(entity);
    if (!available) return fail("Unknown object.", 404);
    const { keys } = await request.json();
    if (keys === null) {
      await prisma.businessSetting.deleteMany({ where: { key: settingKey(entity) } });
    } else {
      const valid = parseTableColumns(keys, available);
      if (!valid) return fail("Select between 1 and 12 distinct available fields.", 400);
      await prisma.businessSetting.upsert({
        where: { key: settingKey(entity) },
        create: { key: settingKey(entity), value: valid },
        update: { value: valid },
      });
    }
    return NextResponse.json({ ok: true });
  } catch {
    return fail("Unable to save table columns.", 503);
  }
}
