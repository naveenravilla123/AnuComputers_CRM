export type TableColumn = { key: string; label: string };
export const maxTableColumns = 12;

export function parseTableColumns(value: unknown, available: TableColumn[]): string[] | null {
  if (!Array.isArray(value) || !value.length || value.length > maxTableColumns) return null;
  const allowed = new Set(available.map(column => column.key));
  if (!value.every(key => typeof key === "string" && allowed.delete(key))) return null;
  return value;
}

export function resolveTableColumns(available: TableColumn[], defaults: string[], configured?: string[] | null) {
  const byKey = new Map(available.map(column => [column.key, column]));
  const select = (keys: string[]) => keys.flatMap(key => {
    const column = byKey.get(key);
    return column ? [column] : [];
  });
  const selected = select(configured ?? defaults);
  const fallback = select(defaults);
  return selected.length ? selected : fallback.length ? fallback : available.slice(0, 1);
}

export const tableColumnDefaults: Record<string, string[]> = {
  Customer: ["name", "phone", "email", "source"],
  Lead: ["name", "phone", "interest", "source", "stage"],
};


export function formatTableCell(value: unknown) {
  if (value == null || value === "") return "—";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value)) {
    const date = new Date(value);
    if (Number.isFinite(date.getTime())) return date.toLocaleString();
  }
  return String(value);
}

export function relatedColumnKey(entity: string, relation: string) {
  return "setup.relatedColumns." + entity + "." + relation;
}
