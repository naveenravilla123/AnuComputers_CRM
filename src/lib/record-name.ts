export type RecordName = { label: string; type: "TEXT" | "AUTO_NUMBER"; format?: string; start?: number };

export const defaultRecordName: RecordName = { label: "Record Name", type: "TEXT" };

export function parseRecordName(value: unknown): RecordName {
  if (value === undefined) return defaultRecordName;
  const input = value as Partial<RecordName> | null;
  const label = typeof input?.label === "string" ? input.label.trim() : "";
  if (!label || label.length > 100) throw Error("Record Name label must be 1–100 characters");
  if (input?.type === "TEXT") return { label, type: "TEXT" };
  if (input?.type !== "AUTO_NUMBER" || typeof input.format !== "string" ||
      !/^[a-zA-Z0-9 _-]*\{0{1,12}\}[a-zA-Z0-9 _-]*$/.test(input.format) || input.format.length > 80 ||
      typeof input.start !== "number" || !Number.isSafeInteger(input.start) || input.start < 1 || input.start > 1000000000) {
    throw Error("Auto Number requires a format such as AMC-{0000} and a starting number from 1 to 1000000000");
  }
  return { label, type: input.type, format: input.format, start: input.start };
}

export function formatRecordNumber(format: string, number: bigint) {
  return format.replace(/\{(0+)\}/, (_, zeros: string) => number.toString().padStart(zeros.length, "0"));
}

// The existing display field on each standard object retains its schema API name.
export const standardRecordNameKeys: Record<string, string> = {
  Customer: "name", Lead: "name", Product: "name", Supplier: "name", Branch: "name", Staff: "name",
  Quote: "number", SalesOrder: "number", PurchaseOrder: "number", Invoice: "number",
  ServiceCase: "issue", Asset: "brand", JobCard: "diagnosis", Stock: "qty",
  Payment: "amount", Warranty: "type", Communication: "recipient",
};
