import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { adminSessionAccess } from "@/lib/session";
import { isStaffWorkspaceRequest } from "@/lib/staff-request-context";
import { auditedSalesWrite, recordAuditActor } from "@/lib/sales-audit";
import { csvSizeLimit, encodeCsv, parseCsv } from "@/lib/crm-csv";
import { exportLimit, exportTransferRows, importTransferRows, transferObjects, transferSchema } from "@/lib/record-transfer";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status, headers });

function isAdmin(request: NextRequest) {
  return isStaffWorkspaceRequest(request) ? null : adminSessionAccess(request.cookies.get("anu_session")?.value);
}

export async function GET(request: NextRequest) {
  if (!await isAdmin(request)) return fail("Admin access required.", 403);
  const entity = request.nextUrl.searchParams.get("entity") ?? "";
  const template = request.nextUrl.searchParams.get("mode") === "template";
  try {
    if (!entity) return NextResponse.json({ objects: await transferObjects(prisma) }, { headers });
    const schema = await transferSchema(prisma, entity);
    if (!schema) return fail("Unknown object.", 404);
    const rows = template ? [] : await exportTransferRows(prisma, schema);
    if (rows.length > exportLimit) return fail(`CSV exports support up to ${exportLimit} records per object.`, 413);
    const name = entity === "Customer" ? "customers" : entity === "Lead" ? "enquiries" : entity.replace(/^custom:/, "").toLowerCase();
    return new NextResponse(encodeCsv(schema.headers, rows), {
      headers: { ...headers, "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${name}${template ? "-template" : ""}.csv"`,
        "X-Content-Type-Options": "nosniff" },
    });
  } catch {
    return fail("Unable to export records.", 503);
  }
}

async function readCsv(request: NextRequest) {
  const reader = request.body?.getReader();
  if (!reader) throw Error("Upload a CSV file.");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let csv = "";
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > csvSizeLimit) throw Error("CSV file exceeds 512 KB.");
      csv += decoder.decode(chunk.value, { stream: true });
    }
    return csv + decoder.decode();
  } catch (error) {
    await reader.cancel();
    if (error instanceof TypeError) throw Error("Use a UTF-8 encoded CSV file.");
    throw error;
  } finally {
    reader.releaseLock();
  }
}

class RollbackImport extends Error {
  constructor(readonly result: Awaited<ReturnType<typeof importTransferRows>>) {
    super("Roll back CSV validation");
  }
}

export async function POST(request: NextRequest) {
  const admin = await isAdmin(request);
  if (!admin) return fail("Admin access required.", 403);
  if (request.headers.get("origin") !== request.nextUrl.origin) return fail("Invalid origin.", 403);
  const entity = request.nextUrl.searchParams.get("entity") ?? "";
  const mode = request.nextUrl.searchParams.get("mode");
  if (mode !== "preview" && mode !== "import") return fail("Choose preview or import.");
  let lines: ReturnType<typeof parseCsv>;
  try {
    lines = parseCsv(await readCsv(request));
  } catch (error) {
    return fail(error instanceof Error ? error.message : "Invalid CSV file.");
  }

  try {
    const result = await auditedSalesWrite(admin, async tx => {
      const schema = await transferSchema(tx, entity);
      if (!schema) return null;
      const prepared = await importTransferRows(tx, schema, lines, recordAuditActor(admin));
      // Preview checks the same database constraints as import, then rolls back every row.
      if (mode === "preview" || prepared.issues.length) throw new RollbackImport(prepared);
      await tx.auditLog.create({ data: { action: "CSV_IMPORT", entity, entityId: entity, actorId: recordAuditActor(admin), after: { count: prepared.valid } } });
      return { ...prepared, imported: prepared.valid };
    }, { isolationLevel: "Serializable", timeout: 20000 });
    return result ? NextResponse.json(result, { headers }) : fail("Unknown object.", 404);
  } catch (error) {
    if (error instanceof RollbackImport) {
      const { imported, ...preview } = error.result;
      return NextResponse.json(mode === "preview" ? preview : { ...preview, imported }, {
        headers, status: mode === "import" ? 409 : 200,
      });
    }
    return error instanceof Error && (error.message.startsWith("Unknown column:") ||
      ["The CSV needs a header and at least one data row.", "The CSV contains duplicate column headers."].includes(error.message))
      ? fail(error.message) : fail("No records were imported. Preview again and retry.", 409);
  }
}
