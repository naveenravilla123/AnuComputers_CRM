import { customRecordName } from "./custom-record-name";
import { Prisma } from "@prisma/client";
import { customRecordAudit, normalizeFieldType, validObjectKey } from "./custom-object-fields";
import type { CustomLayoutDefinition } from "./custom-object-layout";
import { validateCustom } from "./custom-validation";
import { csvValue, duplicateKey, type CsvRow } from "./crm-csv";
import { lookupRecordExists, validateLookupTargets } from "./lookup-targets";
import { validateRules } from "./metadata-runtime";
import { objectManagerCatalog } from "./object-manager-catalog";
import { fieldLabel } from "./setup-metadata";
import { serviceCaseIntakeFields } from "./service-case-input";
import { getStandardOverrides } from "./standard-field-overrides";

type Db = Prisma.TransactionClient;
type Field = { key: string; label: string; type: string; required: boolean; options?: unknown };
type Row = { id: string; [key: string]: unknown };
type Delegate = {
  findMany(query: { take: number; orderBy: { id: "asc" }; select: Record<string, true> }): Promise<Row[]>;
  create(query: { data: Record<string, unknown>; select: Record<string, true> }): Promise<Row>;
};

const definitionPrefix = "setup.customObject.";
const detailObjects: Record<string, string[]> = {
  QuoteItem: ["id", "quoteId", "productId", "qty", "unitPrice"],
  OrderItem: ["id", "orderId", "productId", "qty", "unitPrice", "serialNumber"],
  PurchaseItem: ["id", "purchaseId", "productId", "qty", "cost"],
  PartUsage: ["id", "jobId", "productId", "qty", "cost"],
};
const standardObjects = [...Object.keys(objectManagerCatalog), ...Object.keys(detailObjects)];
const labels: Record<string, string> = { Customer: "Customers", Lead: "Enquiries (Leads)" };
const stages = ["NEW", "CONTACTED", "QUALIFIED", "NEGOTIATION", "WON", "LOST"];
const sources = ["WALK_IN", "PHONE", "WHATSAPP", "WEBSITE", "INSTAGRAM", "FACEBOOK", "REFERRAL", "OTHER"];

export async function transferObjects(db: Db) {
  const definitions = await db.businessSetting.findMany({
    where: { key: { startsWith: definitionPrefix } }, orderBy: { key: "asc" },
  });
  return [
    ...standardObjects.map(key => ({ key, label: labels[key] ?? fieldLabel(key) })),
    ...definitions.flatMap(row => {
      const key = row.key.slice(definitionPrefix.length);
      const name = (row.value as CustomLayoutDefinition).name;
      return validObjectKey(key) && typeof name === "string" ? [{ key: "custom:" + key, label: name }] : [];
    }),
  ];
}

export async function transferSchema(db: Db, entity: string) {
  if (standardObjects.includes(entity)) {
    const allowed = Object.hasOwn(detailObjects, entity) ? detailObjects[entity] : objectManagerCatalog[entity].map(field => field.key);
    const standard = Prisma.dmmf.datamodel.models.find(model => model.name === entity)!.fields.filter(field =>
      field.kind === "scalar" && allowed.includes(field.name),
    );
    const fields = await db.customField.findMany({ where: { entity }, orderBy: { key: "asc" } });
    const table = (db as unknown as Record<string, Delegate>)[entity[0].toLowerCase() + entity.slice(1)];
    const select = Object.fromEntries(standard.map(field => [field.name, true])) as Record<string, true>;
    return { type: "standard" as const, entity, standard, fields, table, select, headers: [...standard.map(field => field.name), ...fields.map(field => field.key)] };
  }

  const key = entity.startsWith("custom:") ? entity.slice(7) : "";
  if (!validObjectKey(key)) return null;
  const row = await db.businessSetting.findUnique({ where: { key: definitionPrefix + key } });
  if (!row) return null;
  const definition = row.value as CustomLayoutDefinition;
  const fields: Field[] = (definition.fields ?? []).map(field => ({
    ...field, type: normalizeFieldType(field.type), required: !!field.required,
    options: normalizeFieldType(field.type) === "LOOKUP" ? [field.target] : field.options,
  }));
  const headers = ["id", "name", ...(definition.lookup ? ["lookupId"] : []), ...fields.map(field => field.key)];
  return { type: "custom" as const, entity, definition, fields, headers, prefix: "custom.record." + key + "." };
}

type Schema = NonNullable<Awaited<ReturnType<typeof transferSchema>>>;
const objectValues = (value: unknown) => value && typeof value === "object" && !Array.isArray(value)
  ? value as Record<string, unknown> : {};
const storedPrefix = (entity: string) => "custom.values." + entity + ".";
const jsonCell = (value: unknown) => value !== null && typeof value === "object" && !(value instanceof Date) && !Prisma.Decimal.isDecimal(value) ? JSON.stringify(value) : value;
export const exportLimit = 10000;

export async function exportTransferRows(db: Db, schema: Schema) {
  if (schema.type === "custom") {
    const rows = await db.businessSetting.findMany({
      where: { key: { startsWith: schema.prefix } }, orderBy: { key: "asc" }, take: exportLimit + 1,
    });
    return rows.map(({ key, value }) => {
      const record = objectValues(value);
      const values = { ...objectValues(record.values), id: key.slice(schema.prefix.length), name: record.name, lookupId: record.lookupId } as Record<string, unknown>;
      return schema.headers.map(header => jsonCell(values[header]));
    });
  }
  const rows = await schema.table.findMany({ take: exportLimit + 1, orderBy: { id: "asc" }, select: schema.select });
  const prefix = storedPrefix(schema.entity);
  const settings = schema.fields.length && rows.length ? await db.businessSetting.findMany({
    where: { key: { in: rows.map(row => prefix + row.id) } }, select: { key: true, value: true },
  }) : [];
  const custom = new Map(settings.map(row => [row.key.slice(prefix.length), objectValues(row.value)]));
  return rows.map(row => schema.headers.map(key => {
    const value = Object.hasOwn(row, key) ? row[key] : custom.get(row.id)?.[key];
    return value instanceof Date ? value.toISOString() : jsonCell(value);
  }));
}

function customValue(value: string, type: string) {
  if (value === "") return type === "CHECKBOX" ? false : undefined;
  if (["NUMBER", "PERCENT", "CURRENCY"].includes(type)) return Number(value.trim() || NaN);
  if (type === "CHECKBOX" && /^(true|false)$/i.test(value)) return value.toLowerCase() === "true";
  return value;
}

function standardValue(value: string, type: string, key: string) {
  const text = value.trim();
  const invalid = () => Error("Invalid value for " + fieldLabel(key) + ".");
  switch (type) {
    case "Boolean":
      if (/^(true|false)$/i.test(text)) return text.toLowerCase() === "true";
      break;
    case "Int": {
      const number = Number(text);
      if (/^-?\d+$/.test(text) && number >= -2147483648 && number <= 2147483647) return number;
      break;
    }
    case "Decimal":
      if (/^-?\d{1,10}(\.\d{1,2})?$/.test(text)) return new Prisma.Decimal(text);
      break;
    case "DateTime":
      if (/^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(text) && Number.isFinite(Date.parse(text))) {
        const date = new Date(text);
        const day = new Date(text.slice(0, 10));
        if (Number.isFinite(+day) && day.toISOString().slice(0, 10) === text.slice(0, 10)) return date;
      }
      break;
    case "Json":
      try { return JSON.parse(value) ?? Prisma.JsonNull; } catch { break; }
    case "String":
      if (text.length <= 5000) return text;
      break;
  }
  throw invalid();
}

function validateStandard(entity: string, data: Record<string, unknown>) {
  const limits: Record<string, number> = { name: 150, phone: 40, email: 254, address: 1000, interest: 1000, source: 50, stage: 32 };
  for (const [key, limit] of Object.entries(limits)) {
    const value = data[key];
    if (typeof value === "string" && value.length > limit) throw Error(`${fieldLabel(key)} exceeds ${limit} characters.`);
  }
  if (data.email && !/^\S+@\S+\.\S+$/.test(String(data.email))) throw Error("Enter a valid email address.");
  if (typeof data.source === "string" && ["Customer", "Lead"].includes(entity)) {
    const source = data.source.toUpperCase().replaceAll(" ", "_");
    if (sources.includes(source)) data.source = source;
  }
  if (entity === "Lead" && typeof data.stage === "string") {
    data.stage = data.stage.toUpperCase().replaceAll(" ", "_");
    if (!stages.includes(String(data.stage))) throw Error("Stage must be " + stages.join(", ") + ".");
  }
  for (const key of ["price", "cost", "unitPrice", "laborCost", "estimate", "subtotal", "tax", "discount", "total", "qty", "reserved", "reorderPoint"]) {
    if (data[key] != null && Number(data[key]) < 0) throw Error(fieldLabel(key) + " cannot be negative.");
  }
  if (["QuoteItem", "OrderItem", "PurchaseItem", "PartUsage"].includes(entity) && Number(data.qty) <= 0) throw Error("Quantity must be positive.");
  if (entity === "Stock" && Number(data.reserved ?? 0) > Number(data.qty ?? 0)) throw Error("Reserved stock exceeds quantity.");
  if (entity === "Warranty" && Number(data.startDate) > Number(data.endDate)) throw Error("End Date must be on or after Start Date.");
}

function parseHeaders(schema: Schema, header: CsvRow) {
  const allowed = new Map(schema.headers.map(key => [key.toLowerCase(), key]));
  const headers = header.cells.map(cell => {
    const key = allowed.get(cell.trim().toLowerCase());
    if (!key) throw Error(`Unknown column: ${cell.trim() || "(blank)"}. Download the current template.`);
    return key;
  });
  if (new Set(headers).size !== headers.length) throw Error("The CSV contains duplicate column headers.");
  return headers;
}

function rowError(error: unknown) {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2002") return "A record with the same unique value or ID already exists.";
    if (error.code === "P2003") return "A related record ID does not exist. Import the parent records first.";
  }
  if (error instanceof Error && error.name === "Error") return error.message;
  throw error;
}

export async function importTransferRows(db: Db, schema: Schema, lines: CsvRow[], actor: string) {
  const [header, ...records] = lines;
  if (!header || !records.length) throw Error("The CSV needs a header and at least one data row.");
  const headers = parseHeaders(schema, header);
  const entity = schema.entity;
  const rules = (await db.businessSetting.findUnique({ where: { key: "setup.validation." + entity } }))?.value;
  const overrides = schema.type === "standard" ? await getStandardOverrides(db, entity) : {};
  const businessId = ["Staff", "Branch"].includes(entity)
    ? (await db.business.findUnique({ where: { slug: "anu-computers" }, select: { id: true } }))?.id : undefined;
  const duplicateEntity = entity === "Lead" || entity === "Customer" ? entity : null;
  const existing = duplicateEntity === "Customer" ? await db.customer.findMany({ select: { name: true, phone: true } })
    : duplicateEntity === "Lead" ? await db.lead.findMany({ select: { name: true, phone: true, interest: true } }) : [];
  const duplicates = new Set(duplicateEntity ? existing.map(row => duplicateKey(duplicateEntity, row)) : []);
  const issues: { line: number; message: string }[] = [];
  for (const { line, cells } of records) {
    await db.$executeRaw`SAVEPOINT anu_csv_row`;
    try {
      if (cells.length !== headers.length) throw Error("Column count differs from the header.");
      const values = Object.fromEntries(headers.map((key, index) => [key, csvValue(cells[index])]));
      const custom = validateCustom(schema.fields, Object.fromEntries(schema.fields.map(field => [
        field.key, customValue(values[field.key] ?? "", field.type),
      ])));
      await validateLookupTargets(db, schema.fields, custom);
      const id = values.id?.trim();
      if (id && !/^[a-zA-Z0-9-]{1,100}$/.test(id)) throw Error("Invalid record ID.");
      if (schema.type === "custom") {
        if (id && !/^[a-f0-9-]{36}$/.test(id)) throw Error("Use a 36-character record ID or leave it blank.");
        const name = await customRecordName(db, entity.slice(7), schema.definition.recordName, values.name);
        const lookupId = values.lookupId?.trim() || null;
        if (lookupId && (!schema.definition.lookup || !await lookupRecordExists(db, schema.definition.lookup, lookupId))) {
          throw Error("Related record does not exist. Import the parent records first.");
        }
        validateRules(rules, { ...custom, name, lookupId });
        await db.businessSetting.create({ data: {
          key: schema.prefix + (id || crypto.randomUUID()),
          value: { name, lookupId, values: custom, ...customRecordAudit(actor, new Date().toISOString()) },
        } });
      } else {
        const data: Record<string, unknown> = {};
        for (const field of schema.standard) {
          const value = values[field.name];
          if (value?.trim()) data[field.name] = standardValue(value, field.type, field.name);
          else if (field.name === "businessId" && businessId) data.businessId = businessId;
          else if (field.isRequired && !field.hasDefaultValue && !(entity === "ServiceCase" && field.name === "issue")) throw Error(fieldLabel(field.name) + " is required.");
        }
        if (entity === "ServiceCase") Object.assign(data, await serviceCaseIntakeFields(db, values));
        validateStandard(entity, data);
        if (entity === "Payment") {
          const method = String(data.method).toUpperCase().replaceAll(" ", "_");
          if (!["CASH", "UPI", "CARD", "BANK_TRANSFER"].includes(method)) throw Error("Invalid payment method.");
          data.method = method;
          const amount = data.amount as Prisma.Decimal;
          const invoice = await db.invoice.findUnique({ where: { id: String(data.invoiceId) }, include: { payments: true } });
          if (!invoice) throw Error("Invoice does not exist.");
          const paid = invoice.payments.reduce((total, payment) => total.add(payment.amount), amount);
          if (amount.lte(0) || paid.gt(invoice.total)) throw Error("Payment amount must be positive and within the invoice balance.");
          await db.invoice.update({ where: { id: invoice.id }, data: { status: paid.eq(invoice.total) ? "PAID" : "PARTIAL" } });
        }
        const key = duplicateEntity ? duplicateKey(duplicateEntity, {
          name: String(data.name ?? ""), phone: String(data.phone ?? ""), interest: String(data.interest ?? ""),
        }) : undefined;
        if (key !== undefined && duplicates.has(key)) throw Error(duplicateEntity === "Customer"
          ? "A customer with this phone already exists in the CRM or file."
          : "An enquiry with the same name, phone, and interest already exists in the CRM or file.");
        const record = await schema.table.create({ data, select: schema.select });
        for (const [field, override] of Object.entries(overrides)) {
          if (override.required && !String(record[field] ?? "").trim()) throw Error(override.label + " is required.");
        }
        validateRules(rules, { ...record, ...custom });
        if (Object.keys(custom).length) await db.businessSetting.create({
          data: { key: storedPrefix(entity) + record.id, value: custom },
        });
        if (key !== undefined) duplicates.add(key);
      }
    } catch (error) {
      await db.$executeRaw`ROLLBACK TO SAVEPOINT anu_csv_row`;
      issues.push({ line, message: rowError(error) });
    }
    await db.$executeRaw`RELEASE SAVEPOINT anu_csv_row`;
  }
  return { total: records.length, valid: records.length - issues.length, issues, imported: 0 };
}
