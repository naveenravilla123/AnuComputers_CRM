import type { Prisma } from "@prisma/client";
import { defaultRecordName, formatRecordNumber, type RecordName } from "./record-name";

export const recordNumberKey = (object: string) => "setup.recordNumber." + object;

export async function customRecordName(db: Prisma.TransactionClient, object: string, definition: RecordName | undefined,
  input: unknown, existing?: string) {
  const config = definition ?? defaultRecordName;
  if (config.type === "TEXT") {
    const name = typeof input === "string" ? input.trim() : "";
    if (!name || name.length > 100) throw Error(config.label + " is required and must be at most 100 characters");
    return name;
  }
  if (existing !== undefined) return existing;
  const key = recordNumberKey(object);
  const start = config.start ?? 1;
  const [row] = await db.$queryRaw<{ number: bigint }[]>`
    INSERT INTO "BusinessSetting" ("id", "key", "value")
    VALUES (${key}, ${key}, to_jsonb(${start}::bigint))
    ON CONFLICT ("key") DO UPDATE
      SET "value" = to_jsonb(("BusinessSetting"."value" #>> '{}')::bigint + 1)
    RETURNING ("value" #>> '{}')::bigint AS number
  `;
  return formatRecordNumber(config.format ?? "{0000}", row.number);
}
