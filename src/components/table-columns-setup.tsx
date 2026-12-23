"use client";

import { useState } from "react";
import { maxTableColumns, tableColumnDefaults } from "@/lib/table-columns";
import { tableColumnsChanged, useTableColumns, type TableColumnSettings } from "./use-table-columns";

export default function TableColumnsSetup({ entity, parent, relation }: { entity: string; parent?: string; relation?: string }) {
  const state = useTableColumns(entity, parent, relation);
  if (!state?.settings) return <p role={state?.error ? "alert" : "status"}>{state?.error || "Loading fields…"}</p>;
  return <ColumnEditor key={JSON.stringify([entity, parent, relation])} entity={entity} settings={state.settings} parent={parent} relation={relation}/>;
}

function ColumnEditor({ entity, settings, parent, relation }: { entity: string; settings: TableColumnSettings; parent?: string; relation?: string }) {
  const { available } = settings;
  const defaults = settings.defaults ?? tableColumnDefaults[entity] ?? available.slice(0, 4).map(column => column.key);
  const [selected, setSelected] = useState(settings.keys ?? defaults);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const known = new Map(available.map(column => [column.key, column]));
  const keys = selected.filter(key => known.has(key));

  async function save(next: string[] | null) {
    setBusy(true);
    setNotice("");
    setError("");
    try {
      const response = await fetch("/api/setup/table-columns?" + new URLSearchParams({ entity, ...(parent && relation && { parent, relation }) }), {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ keys: next }),
      });
      if (!response.ok) throw Error((await response.json()).error);
      setSelected(next ?? defaults);
      setNotice(next === null ? "Default columns restored." : "Table columns saved.");
      window.dispatchEvent(new Event(tableColumnsChanged));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to save columns.");
    } finally {
      setBusy(false);
    }
  }

  return <section className="space-y-4 rounded-xl border bg-white p-4">
    <p className="text-sm text-slate-600">Choose the fields to show and the order they appear in. Record actions stay in their own column.</p>
    <fieldset disabled={busy} className="grid gap-4 md:grid-cols-2">
      <div><h4 className="mb-2 font-semibold">Available fields</h4>
        <ul className="space-y-1">{available.filter(column => !keys.includes(column.key)).map(column =>
          <li key={column.key}><button type="button" className="rounded border px-2 py-1" disabled={keys.length >= maxTableColumns}
            onClick={() => setSelected([...keys, column.key])}>Add {column.label}</button></li>)}</ul>
      </div>
      <div><h4 className="mb-2 font-semibold">Selected columns</h4>
        <ol className="divide-y rounded border">{keys.map((key, index) => {
          const label = known.get(key)?.label;
          return <li key={key} className="flex flex-wrap items-center gap-2 p-2">
            <span className="mr-auto">{label}</span>
            {([-1, 1] as const).map(direction => <button type="button" key={direction}
              aria-label={`Move ${label} ${direction < 0 ? "up" : "down"}`}
              disabled={index + direction < 0 || index + direction >= keys.length}
              className="rounded border px-2 py-1"
              onClick={() => {
                const reordered = [...keys];
                [reordered[index], reordered[index + direction]] = [reordered[index + direction], key];
                setSelected(reordered);
              }}>{direction < 0 ? "↑" : "↓"}</button>)}
            <button type="button" className="rounded border px-2 py-1" aria-label={`Remove ${label}`}
              onClick={() => setSelected(keys.filter(item => item !== key))}>Remove</button>
          </li>;
        })}</ol>
      </div>
    </fieldset>
    <div className="flex flex-wrap gap-3">
      <button type="button" className="rounded bg-indigo-600 px-4 py-2 text-white" disabled={busy || !keys.length}
        onClick={() => void save(keys)}>Save columns</button>
      <button type="button" className="rounded border px-4 py-2" disabled={busy} onClick={() => void save(null)}>Restore defaults</button>
    </div>
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert" className="text-red-700">{error}</p>}
  </section>;
}
