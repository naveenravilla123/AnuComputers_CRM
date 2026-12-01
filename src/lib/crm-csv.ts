export const transferEntities = ["Customer", "Lead"] as const;
export type TransferEntity = typeof transferEntities[number];
export const transferColumns = {
  Customer: ["name", "phone", "email", "address", "source"],
  Lead: ["name", "phone", "interest", "source", "stage"],
} as const;
export const importLimit = 200;
export const csvSizeLimit = 512 * 1024;

export type CsvRow = { line: number; cells: string[] };

export function parseCsv(input: string): CsvRow[] {
  const rows: CsvRow[] = [];
  const csv = input.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  let line = 1;
  let rowLine = 1;
  let cells: string[] = [];
  let cell = "";
  let state: "start" | "text" | "quoted" | "closed" = "start";

  function endCell() {
    cells.push(cell);
    cell = "";
    state = "start";
  }

  function endRow() {
    endCell();
    if (cells.some(value => value.trim()) || rows.length === 0) rows.push({ line: rowLine, cells });
    if (rows.length > importLimit + 1) throw Error(`Import up to ${importLimit} data rows at a time.`);
    cells = [];
    rowLine = line + 1;
  }

  for (const char of csv) {
    if (state === "quoted") {
      if (char === '"') state = "closed";
      else cell += char;
    } else if (state === "closed" && char === '"') {
      cell += '"';
      state = "quoted";
    } else if (char === ",") endCell();
    else if (char === "\n") endRow();
    else if (char === '"' && state === "start") state = "quoted";
    else if (char === '"' || state === "closed") throw Error(`Invalid CSV quoting on line ${line}.`);
    else {
      cell += char;
      state = "text";
    }
    if (char === "\n") line++;
  }

  if (state === "quoted") throw Error(`Unclosed quote on line ${rowLine}.`);
  if (cell || cells.length || state === "closed") endRow();
  return rows;
}

const formulaPrefix = /^(?:\s*[=+@-]|[\t\r\n])/;

export function csvCell(value: unknown): string {
  const raw = value == null ? "" : String(value);
  const safe = formulaPrefix.test(raw) || raw.startsWith("'") ? "'" + raw : raw;
  return '"' + safe.replaceAll('"', '""') + '"';
}

export function csvValue(value: string): string {
  if (value.startsWith("'") && (value.startsWith("''") || formulaPrefix.test(value.slice(1)))) return value.slice(1);
  return value;
}

export function encodeCsv(headers: readonly string[], records: unknown[][]): string {
  return "\uFEFF" + [headers, ...records].map(row => row.map(csvCell).join(",")).join("\r\n");
}

export function duplicateKey(entity: TransferEntity, row: { name: string; phone?: string | null; interest?: string | null }) {
  const phone = row.phone?.trim() ?? "";
  const normalized = phone.replace(/[()\s-]/g, "").replace(/^\+/, "");
  if (entity === "Customer") return normalized;
  return JSON.stringify([row.name.trim().toLowerCase(), normalized, row.interest?.trim().toLowerCase() ?? ""]);
}
