"use client";

import { formatTableCell, resolveTableColumns, tableColumnDefaults } from "@/lib/table-columns";
import { useTableColumns } from "./use-table-columns";
import { objectManagerCatalog } from "@/lib/object-manager-catalog";
import { openCrmRecord } from "@/lib/crm-navigation";
import { recordPageObjects } from "@/lib/record-pages";
import { useEffect, useState } from "react";
import { customObjectStandardFields } from "@/lib/custom-object-fields";
import { layoutColumns } from "@/lib/record-layout";
import { fieldLabel } from "@/lib/setup-metadata";

type RecordData = Record<string, unknown>;
type ResponseData = {
  rows: RecordData[];
  hasMore: boolean;
  tracking: boolean;
  audit: RecordData | null;
  customValues: RecordData;
};

export function RecordDetails({ fields, columns }: { fields: { label: string; value: unknown }[]; columns?: number }) {
  return <dl className={columns ? layoutColumns(columns) : "grid gap-3 sm:grid-cols-2 lg:grid-cols-3"}>
    {fields.map(({ label, value }, index) => <div key={index} className="min-w-0 rounded border p-3">
      <dt className="text-sm font-medium text-slate-600">{label}</dt>
      <dd className="mt-1 break-words whitespace-pre-wrap">{value === null || value === undefined || value === ""
        ? "—" : typeof value === "boolean" ? (value ? "Yes" : "No")
        : typeof value === "object" ? JSON.stringify(value, null, 2) : String(value)}</dd>
    </div>)}
  </dl>;
}

export default function StandardRecords({ entity, customFields }: {
  entity: string;
  customFields: { key: string; label: string }[];
}) {
  const [selected, setSelected] = useState("");
  const [query, setQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const [revision, setRevision] = useState(0);
  const [data, setData] = useState<ResponseData | null>(null);
  const [error, setError] = useState("");
  const [enabling, setEnabling] = useState(false);
  const [scriptError, setScriptError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    setError("");
    const params = new URLSearchParams({ entity, q: query, offset: String(offset) });
    if (selected) params.set("id", selected);
    fetch("/api/setup/standard-records?" + params, { signal: controller.signal }).then(async response => {
      const value = await response.json();
      if (!response.ok) throw Error(value.error);
      if (!controller.signal.aborted) setData(value);
    }).catch(error => {
      if (!controller.signal.aborted) setError(error.message);
    });
    return () => controller.abort();
  }, [entity, selected, query, offset, revision]);

  async function enableAudit() {
    setEnabling(true);
    setScriptError("");
    try {
      const response = await fetch("/api/setup/standard-records", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "enableAudit" }),
      });
      if (!response.ok) throw Error((await response.json()).error);
      setRevision(value => value + 1);
    } catch (error) {
      setScriptError(error instanceof Error ? error.message : "Unable to enable tracking");
    } finally {
      setEnabling(false);
    }
  }

  const table = useTableColumns(entity)?.settings;
  const available = table?.available ?? (objectManagerCatalog[entity] ?? []).filter(field =>
    field.key !== "id" && !field.key.endsWith("Id") && !field.type.includes("→") && !["Json","Bytes"].includes(field.type)).map(field=>({key:field.key,label:fieldLabel(field.key)}));
  const columns = resolveTableColumns(available, tableColumnDefaults[entity] ?? available.slice(0,4).map(field=>field.key), table?.keys);
  const record = selected ? data?.rows[0] : undefined;
  const recordLabel = (row: RecordData) => String(row.name ?? row.number ?? row.sku ?? row.issue ?? row.id);

  return <section className="space-y-4 border-t pt-4">
    <h4 className="font-semibold">{selected ? "Record Details" : "Records"}</h4>
    {error && <p role="alert">{error}</p>}
    {scriptError && <p role="alert">{scriptError}</p>}
    {!data && !error && <p role="status">Loading records…</p>}
    {data && !data.tracking && <div className="rounded border border-amber-200 bg-amber-50 p-3 text-sm">
      <p>Enable or upgrade audit tracking for future standard-record changes. Existing audit history is preserved.</p>
      <button type="button" className="mt-2 rounded border bg-white px-3 py-2" disabled={enabling}
        onClick={enableAudit}>{enabling ? "Enabling…" : "Enable audit tracking"}</button>
    </div>}
    {selected ? <>
      <button type="button" className="text-indigo-700" onClick={() => setSelected("")}>← Back to Records</button>
      {record && <>
        <h5 className="text-lg font-semibold">{recordLabel(record)}</h5>
        {recordPageObjects.includes(entity) && <button type="button" className="rounded border px-3 py-2"
          onClick={() => openCrmRecord({ entity, id: selected })}>Open record page</button>}
        <RecordDetails fields={[
          ...customObjectStandardFields.filter(field => field.key !== "Name" && field.key !== "Id").map(field => ({
            label: field.label, value: data?.audit?.[field.storage] ?? record[field.storage],
          })),
          ...Object.entries(record).filter(([key]) => key !== "id" && key !== "createdAt" && key !== "updatedAt")
            .map(([key, value]) => ({ label: fieldLabel(key), value })),
          ...customFields.map(field => ({ label: field.label, value: data?.customValues[field.key] })),
        ]} />
      </>}
    </> : <>
      <label className="block text-sm">Find records <input className="ml-2 rounded border p-2" value={query}
        onChange={event => { setOffset(0); setQuery(event.target.value); }} /></label>
      {data && !data.rows.length && <p>No records found.</p>}
      {data && !!data.rows.length && <div className="overflow-x-auto rounded border"><table className="w-full text-left text-sm">
        <thead className="bg-slate-50"><tr>{columns.map(column=><th key={column.key} scope="col" className="p-2">{column.label}</th>)}
          <th scope="col" className="p-2">Actions</th></tr></thead>
        <tbody>{data.rows.map(row => <tr key={String(row.id)} className="border-t">
          {columns.map(({key})=><td key={key} className="p-2">{formatTableCell(row[key])}</td>)}
          <td className="p-2"><button type="button" className="text-indigo-700 hover:underline"
            aria-label={"Open "+recordLabel(row)}
            onClick={() => recordPageObjects.includes(entity) ? openCrmRecord({ entity, id: String(row.id) }) : setSelected(String(row.id))}>Open record</button></td>
        </tr>)}</tbody>
      </table></div>}
      {(offset > 0 || data?.hasMore) && <div className="flex gap-3">
        <button type="button" disabled={offset === 0} onClick={() => setOffset(value => value - 50)}>Previous</button>
        <button type="button" disabled={!data?.hasMore} onClick={() => setOffset(value => value + 50)}>Next</button>
      </div>}
    </>}
  </section>;
}
