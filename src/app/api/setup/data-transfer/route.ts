import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { validSession } from "@/lib/session";
import { isStaffWorkspaceRequest } from "@/lib/staff-request-context";
import { auditedSalesWrite } from "@/lib/sales-audit";
import { getStandardOverrides } from "@/lib/standard-field-overrides";
import { validateCustom } from "@/lib/custom-validation";
import { validateLookupTargets } from "@/lib/lookup-targets";
import { validateRules } from "@/lib/metadata-runtime";
import { csvSizeLimit, csvValue, duplicateKey, encodeCsv, parseCsv, transferColumns, type CsvRow, type TransferEntity } from "@/lib/crm-csv";

export const dynamic = "force-dynamic";
const exportLimit = 10000;
const stages = ["NEW", "CONTACTED", "QUALIFIED", "NEGOTIATION", "WON", "LOST"];
const sources = ["WALK_IN", "PHONE", "WHATSAPP", "WEBSITE", "INSTAGRAM", "FACEBOOK", "REFERRAL", "OTHER"];
const limits: Record<string, number> = { name: 150, phone: 40, email: 254, address: 1000, interest: 1000, source: 50, stage: 32 };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });
type Db = Prisma.TransactionClient;
type CustomerRow = Pick<Prisma.CustomerCreateManyInput, "name" | "phone" | "email" | "address" | "source">;
type LeadRow = Pick<Prisma.LeadCreateManyInput, "name" | "phone" | "interest" | "source"> & { stage: string };

function getEntity(request: NextRequest): TransferEntity | null {
  const entity = request.nextUrl.searchParams.get("entity");
  return entity === "Customer" || entity === "Lead" ? entity : null;
}

function isAdmin(request: NextRequest) {
  return !isStaffWorkspaceRequest(request) && validSession(request.cookies.get("anu_session")?.value);
}

async function getFields(db: Db, entity: TransferEntity) {
  return db.customField.findMany({ where: { entity }, orderBy: { key: "asc" } });
}

function customValue(value: string, type: string) {
  if (value === "") return type === "CHECKBOX" ? false : undefined;
  if (["NUMBER", "PERCENT", "CURRENCY"].includes(type)) return Number(value.trim() || NaN);
  if (type === "CHECKBOX" && /^(true|false)$/i.test(value)) return value.toLowerCase() === "true";
  return value;
}

export async function GET(request: NextRequest) {
  if (!await isAdmin(request)) return fail("Admin access required.", 403);
  const entity = getEntity(request);
  if (!entity) return fail("Choose Customers or Enquiries.");
  const template = request.nextUrl.searchParams.get("mode") === "template";
  try {
    const fields = await getFields(prisma, entity);
    const standard = transferColumns[entity];
    const headers = [...standard, ...fields.map(field => field.key)];
    const rows = template ? [] : entity === "Customer"
      ? await prisma.customer.findMany({ take: exportLimit + 1, orderBy: { id: "asc" } })
      : await prisma.lead.findMany({ take: exportLimit + 1, orderBy: { id: "asc" } });
    if (rows.length > exportLimit) return fail(`CSV exports support up to ${exportLimit} records per object.`, 413);
    const prefix = `custom.values.${entity}.`;
    const stored = rows.length && fields.length ? await prisma.businessSetting.findMany({
      where: { key: { in: rows.map(row => prefix + row.id) } }, select: { key: true, value: true },
    }) : [];
    const byId = new Map(stored.map(setting => [setting.key.slice(prefix.length), setting.value]));
    const records = rows.map(row => {
      const values = byId.get(row.id);
      const custom = values && typeof values === "object" && !Array.isArray(values) ? values : {};
      return [...standard.map(key => row[key as keyof typeof row]), ...fields.map(field => custom[field.key])];
    });
    const filename = entity === "Customer" ? "customers" : "enquiries";
    return new NextResponse(encodeCsv(headers, records), {
      headers: { "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}${template ? "-template" : ""}.csv"`,
        "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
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

async function prepare(db: Db, entity: TransferEntity, recordLines: CsvRow[]) {
  const [header, ...lines] = recordLines;
  if (!header || !lines.length) throw Error("The CSV needs a header and at least one data row.");
  const [fields, overrides, rules, existing] = await Promise.all([
    getFields(db, entity),
    getStandardOverrides(db, entity),
    db.businessSetting.findUnique({ where: { key: "setup.validation." + entity } }),
    entity === "Customer"
      ? db.customer.findMany({ select: { name: true, phone: true } })
      : db.lead.findMany({ select: { name: true, phone: true, interest: true } }),
  ]);
  const standard = new Set<string>(transferColumns[entity]);
  const fieldMap = new Map(fields.map(field => [field.key, field]));
  const headers = header.cells.map(cell => cell.trim().toLowerCase());
  if (new Set(headers).size !== headers.length) throw Error("The CSV contains duplicate column headers.");
  const unknown = headers.find(key => !standard.has(key) && !fieldMap.has(key));
  if (unknown !== undefined) throw Error(`Unknown column: ${unknown || "(blank)"}. Download the current template.`);
  if (!headers.includes("name") || entity === "Customer" && !headers.includes("phone")) {
    throw Error(entity === "Customer" ? "The name and phone columns are required." : "The name column is required.");
  }

  const duplicates = new Set(existing.map(row => duplicateKey(entity, row)));
  const rows: ((CustomerRow | LeadRow) & { custom: Record<string, Prisma.InputJsonValue> })[] = [];
  const issues: { line: number; message: string }[] = [];
  for (const { line, cells } of lines) {
    try {
      if (cells.length !== headers.length) throw Error("Column count differs from the header.");
      const values = Object.fromEntries(headers.map((key, index) => [key, csvValue(cells[index])]));
      const name = values.name?.trim() ?? "";
      const phone = values.phone?.trim() || null;
      if (!name) throw Error("Name is required.");
      if (entity === "Customer" && !phone) throw Error("Phone is required.");
      const sourceInput = values.source?.trim() || "WALK_IN";
      const normalizedSource = sourceInput.toUpperCase().replaceAll(" ", "_");
      const source = sources.includes(normalizedSource) ? normalizedSource : sourceInput;
      const stage = values.stage?.trim().toUpperCase().replaceAll(" ", "_") || "NEW";
      if (entity === "Lead" && !stages.includes(stage)) throw Error("Stage must be " + stages.join(", ") + ".");
      const email = values.email?.trim() || null;
      if (email && !/^\S+@\S+\.\S+$/.test(email)) throw Error("Enter a valid email address.");
      const data = entity === "Customer"
        ? { name, phone: phone!, email, address: values.address?.trim() || null, source }
        : { name, phone, interest: values.interest?.trim() || null, source, stage };
      for (const [key, value] of Object.entries(data)) {
        if (typeof value === "string" && value.length > limits[key]) throw Error(`${key} exceeds ${limits[key]} characters.`);
      }
      for (const [key, field] of Object.entries(overrides)) {
        if (field.required && !String(data[key as keyof typeof data] ?? "").trim()) throw Error(field.label + " is required.");
      }
      const custom = validateCustom(fields, Object.fromEntries(fields.map(field => [
        field.key, customValue(values[field.key] ?? "", field.type),
      ])));
      await validateLookupTargets(db, fields, custom);
      if (Array.isArray(rules?.value)) validateRules(rules.value, { ...custom, ...data, createdAt: new Date() });
      const key = duplicateKey(entity, data);
      if (duplicates.has(key)) throw Error(entity === "Customer"
        ? "A customer with this phone already exists in the CRM or file."
        : "An enquiry with the same name, phone, and interest already exists in the CRM or file.");
      duplicates.add(key);
      rows.push({ ...data, custom });
    } catch (error) {
      if (!(error instanceof Error) || error.name !== "Error") throw error;
      issues.push({ line, message: error.message });
    }
  }
  return { rows, issues, total: lines.length };
}

export async function POST(request: NextRequest) {
  if (!await isAdmin(request)) return fail("Admin access required.", 403);
  if (request.headers.get("origin") !== request.nextUrl.origin) return fail("Invalid origin.", 403);
  const entity = getEntity(request);
  if (!entity) return fail("Choose Customers or Enquiries.");
  const mode = request.nextUrl.searchParams.get("mode");
  if (mode !== "preview" && mode !== "import") return fail("Choose preview or import.");
  let recordLines: CsvRow[];
  try { recordLines = parseCsv(await readCsv(request)); } catch (error) {
    return fail(error instanceof Error ? error.message : "Invalid CSV file.");
  }

  if (mode === "preview") {
    try {
      const { rows, issues, total } = await prepare(prisma, entity, recordLines);
      return NextResponse.json({ total, valid: rows.length, issues }, { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
      return fail(error instanceof Error && /^(The |Unknown column)/.test(error.message) ? error.message : "Unable to preview this CSV.");
    }
  }

  try {
    const result = await auditedSalesWrite({ kind: "admin", user: null }, async tx => {
      const { rows, issues, total } = await prepare(tx, entity, recordLines);
      if (issues.length) return { total, valid: rows.length, issues, imported: 0 };
      for (const { custom, ...row } of rows) {
        const record = "stage" in row
          ? await tx.lead.create({ data: row })
          : await tx.customer.create({ data: row });
        if (Object.keys(custom).length) await tx.businessSetting.create({
          data: { key: `custom.values.${entity}.${record.id}`, value: custom },
        });
      }
      await tx.auditLog.create({ data: { action: "CSV_IMPORT", entity, entityId: entity, after: { count: rows.length } } });
      return { total, valid: rows.length, issues, imported: rows.length };
    }, { isolationLevel: "Serializable", timeout: 20000 });
    return NextResponse.json(result, { status: result.issues.length ? 409 : 200 });
  } catch {
    return fail("No records were imported. Preview again and retry.", 409);
  }
}
