import {canReadStaffFields,type StaffAccess} from "./staff-field-access";
import type { Prisma } from "@prisma/client";
import { serviceDate, type Coverage } from "./amc-policy";

const amcPrefix = "custom.record.amc__c.";
const devicePrefix = "custom.record.device__c.";
const customerField = "customer_name__c";
const parentField = "amc_name__c";
export const amcIntakeFields:Record<string,string[]>={
 "custom:amc__c":["name",customerField,"coverage_start_date__c","coverage_end_date__c","service_visit_fee__c","labour_included__c","parts_included__c"],
 "custom:device__c":["name",parentField,"device_type__c","pc_serial_number__c"],
};
export const canSelectAmc=(user:StaffAccess)=>canReadStaffFields(user,Object.entries(amcIntakeFields)
 .flatMap(([entity,fields])=>fields.map(field=>[entity,field] as [string,string])));
type Db = Prisma.TransactionClient;
type CustomRow = { key: string; value: Prisma.JsonValue };
const text = (value: unknown) => typeof value === "string" ? value.trim() : "";

function readRecord(row: CustomRow) {
  const record = row.value as { name?: string; values?: Record<string, unknown> };
  return { name: text(record.name), values: record.values ?? {} };
}

function validDate(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value;
}

export function configuredAmc(row: CustomRow, today = serviceDate()) {
  const { name, values } = readRecord(row);
  const id = row.key.slice(amcPrefix.length);
  const startDate = text(values.coverage_start_date__c), endDate = text(values.coverage_end_date__c);
  const visitFee = String(values.service_visit_fee__c ?? "0");
  const configured = validDate(startDate) && validDate(endDate) && startDate <= endDate &&
    /^\d{1,10}(\.\d{1,2})?$/.test(visitFee);
  const status = !configured ? "Setup required" : today < startDate ? "Scheduled" : today > endDate ? "Expired" : "Active";
  const coverage: Coverage | null = status === "Active" ? {
    contractId: id, contractName: name, startDate, endDate, visitFee, source: "amcObject",
    coversLabour: values.labour_included__c === true, coversParts: values.parts_included__c === true,
  } : null;
  return { id, name, status, coverage };
}

function registeredDevice(row: CustomRow) {
  const { name, values } = readRecord(row);
  return { id: row.key.slice(devicePrefix.length), name, type: text(values.device_type__c), serialNumber: text(values.pc_serial_number__c) };
}

export async function customerAmcOptions(db: Db, customerId: string) {
  const rows = await db.businessSetting.findMany({ where: {
    key: { startsWith: amcPrefix }, value: { path: ["values", customerField], equals: customerId },
  }, orderBy: { key: "asc" } });
  return rows.map(row => configuredAmc(row));
}

export async function customerAmcDevices(db: Db, customerId: string, amcId: string) {
  const parent = await db.businessSetting.findUnique({ where: { key: amcPrefix + amcId } });
  if (!parent || readRecord(parent).values[customerField] !== customerId) return null;
  const details = configuredAmc(parent);
  if (!details.coverage) return { ...details, devices: [] };
  const rows = await db.businessSetting.findMany({ where: {
    key: { startsWith: devicePrefix }, value: { path: ["values", parentField], equals: amcId },
  }, orderBy: { key: "asc" } });
  return { ...details, devices: rows.map(registeredDevice) };
}

export async function resolveAmcCaseSelection(db: Db, customerId: string, amcId: string, deviceId: string) {
  const [parent, child] = await Promise.all([
    db.businessSetting.findUnique({ where: { key: amcPrefix + amcId } }),
    db.businessSetting.findUnique({ where: { key: devicePrefix + deviceId } }),
  ]);
  if (!parent || readRecord(parent).values[customerField] !== customerId) throw Error("Select an AMC that belongs to this customer.");
  if (!child || readRecord(child).values[parentField] !== amcId) throw Error("Select a device linked to this AMC.");
  const { coverage } = configuredAmc(parent);
  if (!coverage) throw Error("Select an active AMC with valid coverage dates and visit fee.");
  const device = registeredDevice(child);
  if (!device.serialNumber) throw Error("Enter the PC serial number on the Device record before creating a case.");
  return { coverage: { ...coverage, deviceId: device.id, deviceLabel: [device.type, device.name].filter(Boolean).join(" · ") }, device };
}
