"use client";

import { useEffect, useState } from "react";
import type { SecurityFieldCatalog } from "@/lib/security-field-catalog";
import AccessEditor from "./access-editor";

type Access = { name: string; role: string; permissions: string[]; fieldPermissions: string[] };
type Profile = { id: string; value: Access };
type Data = { profiles: Profile[]; roleProfiles: Profile[]; catalog: string[]; fieldCatalog: SecurityFieldCatalog; technicianService: Pick<Access,"permissions"|"fieldPermissions"> };
type Draft = Access & { id: string; mode: "custom" | "role" | "clone" | "new" | "admin" };

const field = "mt-1 block w-full rounded-lg border p-2";
const secondary = "rounded-lg border px-3 py-2 text-indigo-700";

export default function CustomProfiles() {
  const [data, setData] = useState<Data>();
  const [draft, setDraft] = useState<Draft>();
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  async function load(signal?: AbortSignal) {
    const response = await fetch("/api/setup/custom-profiles", { signal, cache: "no-store" });
    const result = await response.json();
    if (!response.ok) throw Error(result.error);
    if (!signal?.aborted) setData(result);
  }
  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal).catch(error => {
      if (!controller.signal.aborted) setError(error.message);
    });
    return () => controller.abort();
  }, []);

  async function save() {
    if (!draft || draft.mode === "admin" || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/setup/custom-profiles", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...draft, action: draft.mode === "role" ? "role" : "save", create: draft.mode === "clone" || draft.mode === "new" }),
      });
      if (!response.ok) throw Error((await response.json()).error);
      setDraft(undefined);
      setNotice("Profile saved.");
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to save profile.");
    } finally {
      setBusy(false);
    }
  }

  if (!data) return <p role={error ? "alert" : "status"}>{error || "Loading profiles…"}</p>;
  const admin: Access = {
    name: "System Administrator", role: "", permissions: data.catalog,
    fieldPermissions: Object.entries(data.fieldCatalog).flatMap(([object, fields]) => fields.flatMap(field =>
      (field.editable ? ["READ", "EDIT"] : ["READ"]).map(action => [object, field.key, action].join(":")))),
  };
  function clone(source: Access) {
    setError("");
    setDraft({ ...source, ...(!source.role && { permissions: [], fieldPermissions: [] }), id: "", role: source.role || data?.roleProfiles[0]?.id || "", name: "", mode: "clone" });
  }

  return <section className="space-y-4 rounded-xl border bg-white p-4 sm:p-5">
    {error && <p role="alert" className="text-red-700">{error}</p>}
    {notice && <p role="status" className="text-green-700">{notice}</p>}
    {draft ? <form className="space-y-4" onSubmit={event => { event.preventDefault(); void save(); }}>
      <h3 className="text-lg font-semibold">{draft.mode === "clone" ? "Clone profile" : draft.mode === "new" ? "New custom profile" : draft.name}</h3>
      {draft.mode === "admin" && <p className="text-sm text-slate-600">The built-in administrator can access all records and CRM Setup. To give staff selected permissions, clone this profile and configure its object and field access.</p>}
      {(draft.mode === "clone" || draft.mode === "new" || draft.mode === "custom") && <div className="grid gap-3 sm:grid-cols-2">
        <label>Profile name<input required maxLength={100} className={field} value={draft.name}
          onChange={event=>setDraft({ ...draft, name: event.target.value })}/></label>
        <label>Profile key<input required pattern="[a-z][a-z0-9\\-]{0,39}" readOnly={draft.mode === "custom"} className={field}
          value={draft.id} onChange={event=>setDraft({ ...draft, id: event.target.value })}/></label>
        <label>Staff role<select className={field} disabled={draft.mode === "custom"} value={draft.role}
          onChange={event=>setDraft({ ...draft, role: event.target.value })}>
          {data.roleProfiles.map(profile=><option key={profile.id} value={profile.id}>{profile.value.name}</option>)}
        </select></label>
      </div>}
      {draft.role==="TECHNICIAN"&&draft.mode!=="admin"&&<button type="button" className={secondary} disabled={busy} onClick={()=>
        setDraft({...draft,permissions:[...new Set([...draft.permissions,...data.technicianService.permissions])],
          fieldPermissions:[...new Set([...draft.fieldPermissions,...data.technicianService.fieldPermissions])]})}>
        Add Service Case permissions
      </button>}
      <AccessEditor key={draft.mode} catalog={data.catalog} fieldCatalog={data.fieldCatalog}
        permissions={draft.permissions} fieldPermissions={draft.fieldPermissions} readOnly={draft.mode === "admin" || busy}
        onObjects={permissions=>setDraft({ ...draft, permissions })} onFields={fieldPermissions=>setDraft({ ...draft, fieldPermissions })}/>
      <div className="sticky bottom-0 flex flex-wrap justify-end gap-3 border-t bg-white py-3">
        <button type="button" className={secondary} disabled={busy} onClick={()=>{setDraft(undefined);setError("");}}>Back to profiles</button>
        {draft.mode === "admin"
          ? <button type="button" className="setup-primary" onClick={()=>clone(admin)}>Clone administrator</button>
          : <button className="setup-primary" disabled={busy}>{busy ? "Saving…" : "Save profile"}</button>}
      </div>
    </form> : <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-lg font-semibold">Profiles</h3>
        <button type="button" className="setup-primary" onClick={() => {
          setError("");
          setDraft({ id: "", name: "", role: data.roleProfiles[0]?.id ?? "", permissions: [], fieldPermissions: [], mode: "new" });
        }}>New custom profile</button>
      </div>
      <input aria-label="Search profiles" placeholder="Search profiles" className={field} value={query} onChange={event=>setQuery(event.target.value)}/>
      <div className="overflow-x-auto rounded-lg border"><table className="w-full min-w-[480px] text-left text-sm">
        <thead className="bg-slate-50"><tr>{["Profile", "Type", "Role", "Actions"].map(label=><th key={label} scope="col" className="p-3">{label}</th>)}</tr></thead>
        <tbody>{[{ id: "admin", value: admin, mode: "admin" as const },
          ...data.roleProfiles.map(row=>({ ...row, mode: "role" as const })),
          ...data.profiles.map(row=>({ ...row, mode: "custom" as const }))]
          .filter(row=>row.value.name.toLowerCase().includes(query.trim().toLowerCase())).map(row=><tr key={row.mode + row.id} className="border-t">
            <td className="p-3 font-medium">{row.value.name}</td><td className="p-3">{row.mode === "custom" ? "Custom" : "Standard"}</td>
            <td className="p-3">{row.value.role || "Administrator"}</td><td className="space-x-3 p-3">
              <button type="button" className="text-indigo-700" onClick={()=>{setError("");setDraft({ id:row.id, mode:row.mode, ...row.value });}}>{row.mode === "admin" ? "View" : "Edit"}</button>
              <button type="button" className="text-indigo-700" onClick={()=>clone(row.value)}>Clone</button>
            </td>
          </tr>)}</tbody>
      </table></div>
    </>}
  </section>;
}
