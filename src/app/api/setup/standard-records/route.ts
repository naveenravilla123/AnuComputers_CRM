import {authorizeRequest} from "@/lib/request-access";
import {filterStaffRecord} from "@/lib/staff-field-access";
import {accessibleJobIds,canAccessServiceRecord} from "@/lib/record-sharing";
import type {PermissionObject} from "@/lib/permissions";
import { addTableColumnValues } from "@/lib/table-column-values";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { validSession } from "@/lib/session";
import { resolveRecordAudit } from "@/lib/record-audit-details";
import { auditPrefix, isStandardObject, standardRecords } from "@/lib/standard-records";

export const dynamic = "force-dynamic";
const fail = (error: string, status: number) => NextResponse.json({ error }, { status });
const signedIn = (request: NextRequest) => validSession(request.cookies.get("anu_session")?.value);
import { ensureStandardAudit, standardAuditKey } from "@/lib/standard-audit-installation";

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const entity = params.get("entity") ?? "";
  const id = params.get("id");
  const query = (params.get("q") ?? "").trim().slice(0, 100);
  const offset = Math.max(0, Math.min(50000, Math.trunc(Number(params.get("offset")) || 0)));
  if (!isStandardObject(entity)) return fail("Unknown standard object", 400);

  const auth=await authorizeRequest(request,entity as PermissionObject,"READ");
  if(!auth.allowed)return fail(auth.status===401?"Unauthorized":"Forbidden",auth.status);
  const staff=auth.access.kind==="staff"?auth.access.user:null;
  try {
    if(staff){
      const result=await standardRecords(prisma,entity,id,"",offset);
      const scopedJobs=entity==="Asset"?await accessibleJobIds(prisma,staff):null;
      const eligible=await Promise.all(result.rows.map(async row=>
        await canAccessServiceRecord(prisma,staff,entity,String(row.id))&&
        (scopedJobs===null||await prisma.serviceCase.count({where:{assetId:String(row.id),jobs:{some:{id:{in:scopedJobs}}}}}))?row:null));
      const rows=eligible.filter(row=>row!==null).map(row=>filterStaffRecord(staff,entity,row));
      if(id&&!rows.length)return fail("Record not found",404);
      return NextResponse.json({rows,hasMore:result.hasMore},{headers:{"Cache-Control":"no-store"}});
    }
    const [{ rows, hasMore }, tracking] = await Promise.all([
      standardRecords(prisma, entity, id, query, offset),
      prisma.businessSetting.findUnique({ where: { key: standardAuditKey } }),
    ]);
    if (id && !rows.length) return fail("Record not found", 404);
    const audit = id ? await prisma.businessSetting.findUnique({
      where: { key: auditPrefix + entity + "." + id },
    }) : null;
    const customValues = id ? await prisma.businessSetting.findUnique({
      where: { key: "custom.values." + entity + "." + id },
    }) : null;
    const details = await resolveRecordAudit(prisma, audit?.value);
    return NextResponse.json({ rows: id ? rows : await addTableColumnValues(prisma, entity, rows), hasMore, tracking: !!tracking, audit: details,
      customValues: customValues?.value ?? {} }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return fail("Unable to load records", 503);
  }
}

export async function POST(request: NextRequest) {
  if (!await signedIn(request)) return fail("Unauthorized", 401);
  if (request.headers.get("origin") !== request.nextUrl.origin) return fail("Invalid origin", 403);
  try {
    const input = await request.json();
    if (input.action !== "enableAudit") return fail("Unknown action", 400);
    await ensureStandardAudit();
    return NextResponse.json({ ok: true });
  } catch {
    return fail("Unable to enable audit tracking. Check database permissions and retry.", 503);
  }
}
