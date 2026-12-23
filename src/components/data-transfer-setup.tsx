"use client";

import { useEffect, useState } from "react";
import { csvSizeLimit, importLimit } from "@/lib/crm-csv";

type Result = {
  total: number;
  valid: number;
  issues: { line: number; message: string }[];
  imported?: number;
};

const primary = "rounded-lg bg-indigo-600 px-4 py-2 font-semibold text-white";
const secondary = "rounded-lg border border-slate-300 bg-white px-4 py-2 font-medium text-slate-800";

export default function DataTransferSetup() {
  const [entity, setEntity] = useState("Customer");
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"preview" | "import" | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [objects, setObjects] = useState<{ key: string; label: string }[]>([]);
  const base = "/api/setup/data-transfer?entity=" + encodeURIComponent(entity);
  const label = objects.find(object => object.key === entity)?.label ?? "records";

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/setup/data-transfer", { signal: controller.signal, cache: "no-store" }).then(async response => {
      const body = await response.json();
      if (!response.ok) throw Error(body.error);
      if (!controller.signal.aborted) setObjects(body.objects);
    }).catch(reason => {
      if (!controller.signal.aborted) setError(reason.message);
    });
    return () => controller.abort();
  }, []);

  async function download(mode: "template" | "export") {
    setDownloading(true);
    setError("");
    try {
      const response = await fetch(base + "&mode=" + mode);
      if (!response.ok) throw Error((await response.json()).error);
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = response.headers.get("content-disposition")?.match(/filename="([^"]+)"/)?.[1] ?? "records.csv";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "CSV download failed.");
    } finally {
      setDownloading(false);
    }
  }

  async function upload(mode: "preview" | "import") {
    if (!file || busy) return;
    setBusy(mode);
    setError("");
    setResult(null);
    try {
      const response = await fetch(base + "&mode=" + mode, {
        method: "POST", headers: { "Content-Type": "text/csv; charset=utf-8" }, body: file,
      });
      const data = await response.json();
      if (data.error) throw Error(data.error);
      if (!response.ok && !Array.isArray(data.issues)) throw Error("Unable to process the CSV.");
      setResult(data);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to process the CSV.");
    } finally {
      setBusy(null);
    }
  }

  return <section className="space-y-5 rounded-xl border bg-white p-4 sm:p-6">
    <div className="flex flex-wrap items-end gap-3">
      <label className="min-w-48 text-sm font-semibold">Object
        <select className="mt-1 block w-full rounded-lg border px-3 py-2" value={entity}
          disabled={!objects.length || !!busy || downloading}
          onChange={event => {
            setEntity(event.target.value);
            setFile(null);
            setResult(null);
            setError("");
          }}>
          {objects.map(object => <option key={object.key} value={object.key}>{object.label}</option>)}
        </select>
      </label>
      <button type="button" className={secondary} disabled={!objects.length || downloading || !!busy} onClick={() => void download("template")}>Download template</button>
      <button type="button" className={secondary} disabled={!objects.length || downloading || !!busy} onClick={() => void download("export")}>Export {label}</button>
    </div>

    <div className="space-y-3 border-t border-slate-200 pt-5">
      <h3 className="font-semibold">Import {label}</h3>
      <p className="text-sm text-slate-600">
        Upload a UTF-8 CSV with up to {importLimit} rows and a file size of 512 KB or less. The template includes your CRM custom fields.
        Import creates records. Leave the ID blank to generate one, or keep source IDs when migrating related records.
        Use record IDs in lookup columns and import parent records before their related records.
        Auto Number objects assign a new record name on import. For Branch and Staff, a blank Business ID uses the current company.
      </p>
      <label className="text-sm font-semibold">CSV file
        <input type="file" key={entity} accept=".csv,text/csv" disabled={!!busy} className="mt-1 block max-w-full text-sm"
          onChange={event => {
            const selected = event.target.files?.[0] ?? null;
            const tooLarge = !!selected && selected.size > csvSizeLimit;
            setFile(tooLarge ? null : selected);
            setResult(null);
            setError(tooLarge ? "CSV file exceeds 512 KB." : "");
          }}/>
      </label>
      <div className="flex flex-wrap gap-3">
        <button type="button" className={secondary} disabled={!objects.length || !file || !!busy || downloading} onClick={() => void upload("preview")}>
          {busy === "preview" ? "Checking rows…" : "Preview import"}
        </button>
        {result && result.imported === undefined && result.valid > 0 && !result.issues.length &&
          <button type="button" className={primary} disabled={!objects.length || !!busy || downloading} onClick={() => void upload("import")}>
            Import {result.valid} {label.toLowerCase()}
          </button>}
      </div>
    </div>

    {busy === "import" && <p role="status">Importing records…</p>}
    {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-800">{error}</p>}
    {result && <div className="space-y-2 rounded-lg bg-slate-50 p-3">
      <p role="status" className="text-sm font-medium">
        {result.imported !== undefined && !result.issues.length
          ? `Imported ${result.imported} records.`
          : `${result.valid} of ${result.total} rows passed validation.`}
        {!!result.issues.length && " No records imported."}
      </p>
      {!!result.issues.length && <ul className="max-h-60 list-disc space-y-1 overflow-auto pl-5 text-sm text-red-800">
        {result.issues.map(issue => <li key={issue.line}>Line {issue.line}. {issue.message}</li>)}
      </ul>}
    </div>}
  </section>;
}
