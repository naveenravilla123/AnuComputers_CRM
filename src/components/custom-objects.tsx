"use client";

import { Pencil, Plus } from "lucide-react";
import RecordDialog from "./record-dialog";
import { useEffect, useState } from "react";
import { closeCrmRecord, navigateSetup, openCrmRecord, useCrmUrl } from "@/lib/crm-navigation";
import { recordSystemFields } from "@/lib/setup-metadata";
import { objectManagerCatalog } from "@/lib/object-manager-catalog";
import { fieldLabel } from "@/lib/setup-metadata";

import { workspaceNavigationChanged } from "./use-workspace-navigation";
import { customLayoutFields, defaultCustomLayout } from "@/lib/custom-object-layout";
import { resolveLayout } from "@/lib/record-layout";
import TableColumnsSetup from "./table-columns-setup";
import { useTableColumns } from "./use-table-columns";
import { formatTableCell, resolveTableColumns } from "@/lib/table-columns";
import StandardRecords, { RecordDetails } from "./standard-records";
import MetadataFields from "./metadata-fields";
import {editableStandardFields} from "@/lib/standard-field-overrides";
import { customFieldTypes, customObjectStandardFields, normalizeFieldType, type ObjectField as Field } from "@/lib/custom-object-fields";
type Values = Record<string, string | number | boolean>;
type CustomObject = { key: string; definition: { name: string; lookup: string | null; fields?: Field[] } };
type RecordRow = { id: string; record: {
  name: string;
  createdAt?: string | null;
  updatedAt?: string | null;
  values?: Values;
  lookupId: string | null;
  createdBy: string | null;
  lastModifiedBy: string | null;
  owner: string | null;
} };

function useRecords(object: string, revision: number) {
  const [data, setData] = useState<{ objects: CustomObject[]; records: RecordRow[]; layout?: unknown }>({ objects: [], records: [] });
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setData(previous => ({ ...previous, records: [], layout: undefined }));
    setError("");
    setLoaded(false);
    fetch("/api/setup/custom-objects" + (object ? "?object=" + encodeURIComponent(object) : ""), {
      signal: controller.signal,
    }).then(async response => {
      const result = await response.json();
      if (!response.ok) throw Error(result.error);
      if (!controller.signal.aborted) setData(result);
    }).catch(error => {
      if (!controller.signal.aborted) setError(error.message);
    }).finally(() => {
      if (!controller.signal.aborted) setLoaded(true);
    });
    return () => controller.abort();
  }, [object, revision]);
  return { ...data, error, loaded };
}

function displayType(key: string, type: string) {
  if (type === "String") return key === "id" ? "ID" : key.endsWith("Id") ? "Record ID" : /email/i.test(key) ? "Email" : /phone/i.test(key) ? "Phone" : "Text";
  return ({ DateTime: "Date/Time", Decimal: "Decimal", Int: "Number", Boolean: "Checkbox", Json: "JSON" } as Record<string, string>)[type] ?? type;
}

const input = "block w-full rounded border p-2";
const button = "rounded bg-indigo-600 px-3 py-2 text-white disabled:opacity-50";

type StandardField = { id: string; entity: string; key: string; label: string; type: string; required: boolean; options: string[] };
type Props = {
  workspaceObject?: string;
  settings: {key:string;value:unknown}[];
  standardFields: StandardField[];
  editableObjects: string[];
  fieldTypes: string[];
  onFieldSave: (payload: Record<string, unknown>) => Promise<boolean | undefined>;
  busy: boolean;
};
const emptyField = { key: "", label: "", type: "TEXT", required: false, options: "", target: "" };

export function CustomObjectWorkspace({ object }: { object: string }) {
  return <CustomObjects workspaceObject={object} settings={[]} standardFields={[]} editableObjects={[]}
    fieldTypes={[]} onFieldSave={async () => false} busy={false}/>;
}

export default function CustomObjects({ workspaceObject, settings, standardFields, editableObjects, fieldTypes, onFieldSave, busy: setupBusy }: Props) {
  const route = useCrmUrl();
  const shortcut = workspaceObject ? null : route.get("customObject");
  const [objectSection, setObjectSection] = useState<"fields"|"records"|"columns">("fields");
  const [openRecord, setOpenRecord] = useState("");
  const [standard, setStandard] = useState("");
  const [query, setQuery] = useState("");
  const [fieldQuery, setFieldQuery] = useState("");
  const [renameLabel,setRenameLabel]=useState<string|null>(null);
  const [newObject, setNewObject] = useState(false);
  const [editingField,setEditingField]=useState(false);
  const [fieldKeyEdited,setFieldKeyEdited]=useState(false);
  const [standardDraft,setStandardDraft]=useState<{key:string;label:string;required:boolean}|null>(null);
  const [fieldDraft, setFieldDraft] = useState<typeof emptyField | null>(null);
  const [object, setObject] = useState(workspaceObject ?? "");
  useEffect(() => {
    if (!shortcut) return;
    const standardKey = shortcut.startsWith("standard:") ? shortcut.slice(9) : "";
    const customKey = shortcut.startsWith("custom:") ? shortcut.slice(7) : shortcut;
    if (standardKey && Object.prototype.hasOwnProperty.call(objectManagerCatalog, standardKey)) {
      setStandard(standardKey);
      setObject("");
    } else if (/^[a-z][a-z0-9_]{0,39}$/.test(customKey)) {
      setStandard("");
      setObject(customKey);
    } else return;
    setOpenRecord("");
    setObjectSection("records");
  }, [shortcut]);
  const [revision, setRevision] = useState(0);
  const [definition, setDefinition] = useState({ key: "", name: "", lookup: "" });
  const [keyEdited, setKeyEdited] = useState(false);
  const [draft, setDraft] = useState<{ id?: string; name: string; lookupId: string; values: Values }>({ name: "", lookupId: "", values: {} });
  const [createOpen, setCreateOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const data = useRecords(object, revision);
  const customColumns = useTableColumns(object ? "custom:" + object : "")?.settings;
  const current = data.objects.find(item => item.key === object);
  const recordId = workspaceObject
    ? route.get("object") === `custom:${workspaceObject}` ? route.get("record") : null
    : openRecord;
  const selectedRecord = data.records.find(row => row.id === recordId);
  const layoutFields = current ? customLayoutFields(current.definition) : [];
  const layoutSections = current ? data.layout ?? defaultCustomLayout(current.definition).sections : undefined;

  const related = useRecords(current?.definition.lookup ?? "", revision);
  const resetRecord = () => setDraft({ name: "", lookupId: "", values: {} });

  async function save(payload: { action: string; [key: string]: unknown }) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/setup/custom-objects", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
      });
      const result = await response.json();
      if (!response.ok) throw Error(result.error);
      if (result.object) {
        setObject(result.object);
        setObjectSection("fields");
        setNewObject(false);
        setDefinition({ key: "", name: "", lookup: "" });
        setKeyEdited(false);
      }
      if(result.deleted) {
        setObject("");
        if (shortcut) navigateSetup("Object Manager");
      }
      if (["define", "rename", "deleteObject"].includes(payload.action)) {
        window.dispatchEvent(new Event(workspaceNavigationChanged));
      }
      setRenameLabel(null);
      setCreateOpen(false);
      resetRecord();
      setFieldDraft(null);
      setRevision(value => value + 1);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Unable to save");
    } finally {
      setBusy(false);
    }
  }

  const editRecord = ({ id, record }: RecordRow) => {
    setError("");
    setDraft({ id, name: record.name, lookupId: record.lookupId ?? "", values: record.values ?? {} });
  };

  const closeEditor = () => { setCreateOpen(false); resetRecord(); setError(""); };
  const editorTitle = (current: CustomObject) => (draft.id ? "Edit " : "New ") + current.definition.name;
  const submitRecord: React.FormEventHandler<HTMLFormElement> = event => {
    event.preventDefault();
    void save({ action: "save", object, ...draft });
  };
  const recordFields = (current: CustomObject) => <MetadataFields sections={layoutSections} fields={[
          {key:"name",label:"Record Name",type:"TEXT",required:true},
          ...(current.definition.lookup ? [{key:"lookupId",label:"Related record",type:"TEXT",required:false}] : []),
          ...(current.definition.fields ?? []).map(field=>({
            ...field, type:normalizeFieldType(field.type), required:!!field.required,
            options:field.type==="LOOKUP" ? [field.target] : field.options,
          })),
        ]} values={{ ...draft.values, name:draft.name, lookupId:draft.lookupId }}
          onChange={(key,value)=>setDraft(previous=>key==="name"||key==="lookupId"
            ? { ...previous, [key]:String(value) }
            : { ...previous, values:{...previous.values,[key]:value} })}
          renderCustomField={field=>field.key==="name"
            ? <label>Record Name *<input className={input} required maxLength={100} value={draft.name}
              onChange={event=>setDraft(previous=>({...previous,name:event.target.value}))}/></label>
            : field.key==="lookupId" ? <label>Related record<select className={input} value={draft.lookupId}
              onChange={event=>setDraft(previous=>({...previous,lookupId:event.target.value}))}>
              <option value="">None</option>
              {related.records.map(row=><option key={row.id} value={row.id}>{row.record.name}</option>)}
            </select></label> : null}/>;

  const renderRecords = (current: CustomObject) => <>
      {workspaceObject ? recordId && <button type="button" onClick={() => { resetRecord(); closeCrmRecord(); }}>← Back to records</button>
        : <h4 className="border-t pt-4 font-semibold">Records</h4>}
      {workspaceObject && !recordId && <header className="flex items-center justify-between gap-3">
        <h2 className="font-semibold">Records</h2>
        <button type="button" className={`${button} inline-flex items-center gap-2`} onClick={() => { closeEditor(); setCreateOpen(true); }}>
          <Plus size={16} aria-hidden="true"/>New {current.definition.name}
        </button>
      </header>}
      {workspaceObject && recordId && data.loaded && !selectedRecord && !data.error && <p role="status">Record unavailable.</p>}
      {selectedRecord && <section className="space-y-3 rounded border p-4">
        <div className="flex justify-between gap-3">
          <h5 className="font-semibold">{selectedRecord.record.name}</h5>
          {workspaceObject ? <button type="button" className={button} onClick={() => editRecord(selectedRecord)}>Edit record</button>
            : <button type="button" onClick={() => setOpenRecord("")}>Close Details</button>}
        </div>
        {resolveLayout(layoutSections, layoutFields.map(field=>field.key), "Record information",
          { hideUnplaced:true, required:["name"] }).map((section,index)=><fieldset className="rounded border p-3" key={index}>
          <legend className="px-2 font-semibold">{section.name}</legend>
          <RecordDetails columns={section.columns} fields={section.fields.map(key=>{
            const record = selectedRecord.record;
            const value = key==="lookupId"
              ? related.records.find(row=>row.id===record.lookupId)?.record.name ?? (record.lookupId ? "Related record unavailable" : null)
              : record.values?.[key] ?? record[key as keyof RecordRow["record"]];
            return {label:layoutFields.find(field=>field.key===key)?.label ?? key,value};
          })}/>
        </fieldset>)}
        <RelatedLists object={object} id={selectedRecord.id} revision={revision}/>
      </section>}
      {workspaceObject ? (createOpen || draft.id) && <RecordDialog label={editorTitle(current)} onSubmit={submitRecord}
        actions={<><button type="button" className="rounded border px-3 py-2" disabled={busy} onClick={closeEditor}>Cancel</button>
          <button type="submit" className={button} disabled={busy}>{busy ? "Saving…" : "Save"}</button></>}>
        <h2 className="text-lg font-semibold">{editorTitle(current)}</h2>
        {error && <p role="alert" className="text-red-700">{error}</p>}
        {recordFields(current)}
      </RecordDialog> : <form className="space-y-2" onSubmit={submitRecord}>
        {recordFields(current)}
        <button className={button} disabled={busy}>{draft.id ? "Save record" : "Create record"}</button>
        {draft.id && <button type="button" className="ml-2" onClick={resetRecord}>Cancel edit</button>}
      </form>}
      {(!workspaceObject || !recordId) && <CustomRecordTable rows={data.records} columns={resolveTableColumns(customColumns?.available ??
        [{key:"name",label:"Name"},{key:"owner",label:"Owner"},{key:"createdBy",label:"Created By"},{key:"lastModifiedBy",label:"Last Modified By"}],
        ["name","owner","createdBy","lastModifiedBy"], customColumns?.keys)}
        onOpen={id => {
          if (workspaceObject) {
            resetRecord();
            openCrmRecord({ entity: `custom:${workspaceObject}`, id });
          } else setOpenRecord(id);
        }} onEdit={editRecord}/>}
  </>;

  if (workspaceObject) return <section className="space-y-4 rounded-xl border bg-white p-5">
    {data.error && <p role="alert">{data.error}</p>}
    {!data.loaded && <p role="status">Loading records…</p>}
    {data.loaded && !current && !data.error && <p role="status">Custom object unavailable.</p>}
    {current && renderRecords(current)}
  </section>;

  const directory = [
    ...Object.keys(objectManagerCatalog).map(key => ({ key, label: fieldLabel(key), custom: false })),
    ...data.objects.map(item => ({ key: item.key, label: item.definition.name, custom: true })),
  ].sort((a,b) => a.label.localeCompare(b.label));
  const standardOverrides=(settings.find(item=>item.key==="setup.standardFields."+standard)?.value ?? {}) as Record<string,{label:string;required:boolean}>;
  const objectFields = standard
    ? [...objectManagerCatalog[standard].map(item => ({ ...item, label: standardOverrides[item.key]?.label ?? (recordSystemFields.find(field => field.key === item.key)?.label ?? fieldLabel(item.key)), required: standardOverrides[item.key]?.required ?? item.required, custom: false })),
      ...customObjectStandardFields.filter(item => !["Id", "Name"].includes(item.key) && !objectManagerCatalog[standard].some(field => field.key === item.storage))
        .map(item => ({...item, required: false, custom: false})),
      ...standardFields.filter(item => item.entity === standard).map(item => ({ ...item, type: item.type === "LOOKUP" ? "Lookup ? " + item.options?.[0] : item.type, custom: true }))]
    : current ? [
      ...customObjectStandardFields.map(item => ({ ...item, required: item.key === "Name", custom: false })),
      ...(current.definition.lookup ? [{ key: "lookupId", label: "Related record",
        type: "Lookup → " + current.definition.lookup, required: false, custom: true }] : []),
      ...(current.definition.fields ?? []).map(item => ({ ...item, type: item.type === "LOOKUP" ? "Lookup ? " + item.target : normalizeFieldType(item.type), custom: true })),
    ] : [];

  return <section className="space-y-4 rounded-xl border bg-white p-4">
    {(error || data.error || related.error) && <p role="alert">{error || data.error || related.error}</p>}
    {!standard && !object && !newObject && <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label>Find an object <input className={input} value={query} onChange={event => setQuery(event.target.value)} /></label>
        <button className={button} type="button" onClick={() => setNewObject(true)}>New Object</button>
      </div>
      <table className="w-full min-w-[640px] text-left text-sm">
        <thead><tr><th className="p-2">Label</th><th>API Name</th><th>Type</th></tr></thead>
        <tbody>{directory.filter(item => (item.key + " " + item.label).toLowerCase().includes(query.trim().toLowerCase())).map(item =>
          <tr className="border-t" key={String(item.custom) + item.key}>
            <td className="p-2"><button type="button" className="font-medium text-indigo-700 hover:underline" onClick={() => {
              setFieldQuery("");setFieldDraft(null);setObjectSection("fields");
              if (item.custom) setObject(item.key); else setStandard(item.key);
            }}>{item.label}</button></td>
            <td>{item.key}</td><td>{item.custom ? "Custom" : "Standard"}</td>
          </tr>)}</tbody>
      </table>
    </>}
    {(standard || current || newObject) && <button type="button" className="text-indigo-700 hover:underline" disabled={busy || setupBusy}
      onClick={() => { if (shortcut) navigateSetup("Object Manager");setStandard("");setObject("");setNewObject(false);setFieldDraft(null);setRenameLabel(null);setOpenRecord("");resetRecord(); }}>← All Objects</button>}
    {(standard || current) && <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-xl font-semibold">{standard ? fieldLabel(standard) : current?.definition.name}</h3>
        {current && <div className="flex gap-2">
          <button type="button" className="rounded border px-3 py-2" disabled={busy}
            onClick={() => setRenameLabel(current.definition.name)}>Edit Object</button>
          <button type="button" className="rounded border px-3 py-2 text-red-700" disabled={busy} onClick={() => {
            const confirmKey = window.prompt("Permanently delete this object and its records? Enter the object API name: " + object);
            if (confirmKey === object) void save({ action: "deleteObject", object, name: current.definition.name, confirmKey });
          }}>Delete Object</button>
        </div>}
      </div>
      {standard && <p className="text-sm text-slate-600">Standard fields cannot be deleted. Editable fields can have their labels and required settings changed; CRM-required fields remain required.</p>}
      {current && renameLabel !== null && <form className="space-y-2 rounded border p-3" onSubmit={event => {
        event.preventDefault();
        void save({ action: "rename", object, name: renameLabel });
      }}>
        <label>Object label <input className={input} required maxLength={100} value={renameLabel}
          onChange={event=>setRenameLabel(event.target.value)} /></label>
        <button className={button} disabled={busy}>Save Object</button>
        <button type="button" className="ml-3" onClick={()=>setRenameLabel(null)}>Cancel</button>
      </form>}
      <nav className="flex flex-wrap gap-2 border-b pb-2" aria-label="Object sections">
        <button type="button" className={objectSection === "fields" ? button : "rounded border px-3 py-2"}
          aria-pressed={objectSection === "fields"} onClick={()=>setObjectSection("fields")}>Fields &amp; Relationships</button>
        <button type="button" className={objectSection === "records" ? button : "rounded border px-3 py-2"}
          aria-pressed={objectSection === "records"} onClick={()=>setObjectSection("records")}>Records</button>
        <button type="button" className={objectSection === "columns" ? button : "rounded border px-3 py-2"}
          aria-pressed={objectSection === "columns"} onClick={()=>setObjectSection("columns")}>Table Columns</button>
      </nav>
      {objectSection === "columns" && <TableColumnsSetup entity={standard || "custom:" + object}/>}
      {objectSection === "fields" && <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h4 className="font-semibold">Fields &amp; Relationships</h4>
        {(current || editableObjects.includes(standard)) && <button type="button" className={button}
          onClick={() => {setEditingField(false);setFieldKeyEdited(false);setFieldDraft(current ? { ...emptyField, key: "", type: "TEXT" } : { ...emptyField });}}>New Field</button>}
      </div>
      {standardDraft && <form className="space-y-2 rounded border p-3" onSubmit={async event=>{event.preventDefault();if(await onFieldSave({action:"standardField",entity:standard,...standardDraft}))setStandardDraft(null)}}><h5 className="font-semibold">Edit standard field</h5><label>Field label <input className={input} required maxLength={100} value={standardDraft.label} onChange={event=>setStandardDraft({...standardDraft,label:event.target.value})}/></label><label className="block"><input type="checkbox" checked={standardDraft.required} disabled={editableStandardFields[standard]?.[standardDraft.key]===true} onChange={event=>setStandardDraft({...standardDraft,required:event.target.checked})}/> Required</label>{editableStandardFields[standard]?.[standardDraft.key]===true&&<p className="text-sm text-slate-600">This field is required by the CRM and cannot be optional.</p>}<button className={button} disabled={setupBusy}>Save field</button><button type="button" className="ml-3" onClick={()=>setStandardDraft(null)}>Cancel</button></form>}
      {fieldDraft && <form className="space-y-2 rounded border p-3" onSubmit={async event => {
        event.preventDefault();
        if (current) {
          await save({ action: editingField ? "editField" : "addField", object, name: current.definition.name,
            field: { key: fieldDraft.key, label: fieldDraft.label, type: fieldDraft.type, required: fieldDraft.required, options: fieldDraft.options.split("\n"), target: fieldDraft.target } });
        } else if (await onFieldSave({ action: "field", entity: standard, ...fieldDraft })) setFieldDraft(null);
      }}>
        <label>Field label <input required className={input} value={fieldDraft.label} onChange={event => setFieldDraft({ ...fieldDraft, label: event.target.value, ...(!editingField && !fieldKeyEdited ? {key: (event.target.value.toLowerCase().replace(/[^a-z0-9]+/g,"_").replace(/^[^a-z]+|_+$/g,"").slice(0,37) || "") + "__c"} : {}) })} /></label>
        <label>API name <input readOnly={editingField} required pattern={editingField ? undefined : "[a-z][a-z0-9_]{0,36}__c"} className={input} value={fieldDraft.key}
          onChange={event => {setFieldKeyEdited(true);setFieldDraft({ ...fieldDraft, key: event.target.value });}} /></label>
        <label>Type <select className={input} value={fieldDraft.type} onChange={event => setFieldDraft({ ...fieldDraft, type: event.target.value })}>
          {(current ? customFieldTypes : fieldTypes).map(type => <option key={type}>{type}</option>)}</select></label>
        {fieldDraft.type === "LOOKUP" && <label>Related object <select required className={input} value={fieldDraft.target} onChange={event => setFieldDraft({ ...fieldDraft, target: event.target.value })}><option value="">Select an object</option><optgroup label="Standard objects">{Object.keys(objectManagerCatalog).map(key => <option key={key} value={key}>{fieldLabel(key)}</option>)}</optgroup><optgroup label="Custom objects">{data.objects.map(item => <option key={item.key} value={item.key}>{item.definition.name}</option>)}</optgroup></select></label>}
        {fieldDraft.type === "PICKLIST" && <label>Options (one per line) <textarea required className={input} value={fieldDraft.options}
          onChange={event => setFieldDraft({ ...fieldDraft, options: event.target.value })} /></label>}
        {<label className="block"><input type="checkbox" checked={fieldDraft.required}
          onChange={event => setFieldDraft({ ...fieldDraft, required: event.target.checked })} /> Required</label>}
        <button className={button} disabled={setupBusy || busy}>Save Field</button>
        <button type="button" className="ml-3" onClick={() => setFieldDraft(null)}>Cancel</button>
      </form>}
      <label>Find a field <input className={input} value={fieldQuery} onChange={event => setFieldQuery(event.target.value)} /></label>
      <div className="overflow-x-auto"><table className="w-full min-w-[640px] text-left text-sm">
        <thead><tr>{["Field Label","API Name","Data Type","Origin","Required",...((current || editableObjects.includes(standard))?["Actions"]:[])].map(label => <th key={label} className="p-2">{label}</th>)}</tr></thead>
        <tbody>{objectFields.filter(item => [item.label,item.key,item.type].join(" ").toLowerCase().includes(fieldQuery.trim().toLowerCase())).map(item =>
          <tr key={item.key} className="border-t">
            <td className="p-2">{item.label}</td><td className="p-2">{item.key}</td><td className="p-2">{displayType(item.key, item.type)}</td>
            <td className="p-2">{item.custom ? "Custom" : "Standard"}</td><td className="p-2">{item.required ? "Yes" : "No"}</td>
            {current && <td className="p-2">{(() => {
              const existing = current.definition.fields?.find(field => field.key === item.key);
              if (!existing || !item.custom) return null;
              return <div className="flex gap-2">
                <button type="button" className="text-indigo-700" disabled={busy} onClick={() => {
                  setEditingField(true);
                  setFieldDraft({ key: existing.key, label: existing.label, type: normalizeFieldType(existing.type),
                    required: existing.required ?? false, options: (existing.options ?? []).join("\n"), target: existing.target ?? "" });
                }}>Edit</button>
                <button type="button" className="text-red-700" disabled={busy} onClick={() => {
                  if (window.confirm("Permanently delete this field and its values from all records?")) {
                    void save({ action: "deleteField", object, name: current.definition.name, fieldKey: existing.key });
                  }
                }}>Delete</button>
              </div>;
            })()}</td>}
            {editableObjects.includes(standard) && <td className="p-2">{!item.custom ? (Object.prototype.hasOwnProperty.call(editableStandardFields[standard]??{},item.key) ? <button type="button" className="text-indigo-700" onClick={()=>{setFieldDraft(null);setStandardDraft({key:item.key,label:item.label,required:!!item.required})}}>Edit</button> : <span className="text-slate-500">Managed by CRM</span>) : (() => {
              const existing = standardFields.find(field => field.entity === standard && field.key === item.key);
              if (!existing) return null;
              return <div className="flex gap-2">
                <button type="button" className="text-indigo-700" onClick={() => {
                  setEditingField(true);
                  setFieldDraft({ key: existing.key, label: existing.label, type: existing.type,
                    required: existing.required, options: (existing.options ?? []).join("\n"), target: existing.type === "LOOKUP" ? existing.options?.[0] ?? "" : "" });
                }}>Edit</button>
                <button type="button" className="text-red-700" disabled={setupBusy} onClick={() => {
                  if (window.confirm("Permanently delete this custom field and its values from all records?")) void onFieldSave({ action: "deleteField", id: existing.id });
                }}>Delete</button>
              </div>;
            })()}</td>}
          </tr>)}</tbody>
      </table></div>
      </>}
    </>}
    {standard && objectSection === "records" && <StandardRecords key={standard} entity={standard} customFields={standardFields.filter(item => item.entity === standard)} />}
    {newObject && <div>
      <h3 className="text-xl font-semibold">New Custom Object</h3>
      <form className="mt-3 space-y-2" onSubmit={event => {
        event.preventDefault();
        void save({ action: "define", object: definition.key, name: definition.name, lookup: definition.lookup });
      }}>
        <label>Object label <input className={input} required maxLength={100} value={definition.name}
          onChange={event => {
            const name = event.target.value;
            const key = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^[^a-z]+|_+$/g, "").slice(0,37) + "__c";
            setDefinition({ ...definition, name, key: keyEdited ? definition.key : key });
          }} /></label>
        <label>Object key <input className={input} required pattern="[a-z][a-z0-9_]{0,36}__c" value={definition.key}
          onChange={event => {setKeyEdited(true);setDefinition({ ...definition, key: event.target.value });}} /></label>
        <label>Lookup object <select className={input} value={definition.lookup}
          onChange={event => setDefinition({ ...definition, lookup: event.target.value })}>
          <option value="">None</option>
          {data.objects.map(item => <option key={item.key} value={item.key}>{item.definition.name}</option>)}
        </select></label>
        <section className="rounded-lg bg-slate-50 p-4">
          <h4 className="font-semibold">Standard fields added automatically</h4>
          <ul className="mt-2 grid gap-2 text-sm sm:grid-cols-2 lg:grid-cols-3">
            {customObjectStandardFields.map(field => <li key={field.key} className="rounded border bg-white px-3 py-2">
              {field.label}<span className="ml-2 text-xs text-slate-500">{field.key}</span>
            </li>)}
          </ul>
        </section>
        <button className={button} disabled={busy}>Create object</button>
      </form>
    </div>}
    {current && objectSection === "records" && renderRecords(current)}
  </section>;
}

function CustomRecordTable({ rows, columns, onOpen, onEdit }: {
  rows: RecordRow[]; columns: {key:string;label:string}[]; onOpen: (id:string)=>void; onEdit: (row:RecordRow)=>void;
}) {
  return <div className="overflow-x-auto rounded border"><table className="w-full min-w-[640px] text-left text-sm">
    <thead className="bg-slate-50"><tr>{columns.map(column=><th key={column.key} scope="col" className="p-2">{column.label}</th>)}
      <th scope="col" className="p-2">Actions</th></tr></thead>
    <tbody>{rows.map(row=><tr key={row.id} className="border-t">
      {columns.map(({key})=><td key={key} className="p-2">{key==="name"
        ? <button type="button" className="font-medium text-indigo-700" onClick={()=>onOpen(row.id)}>{row.record.name}</button>
        : formatTableCell(key.startsWith("field:") ? row.record.values?.[key.slice(6)] : row.record[key as keyof RecordRow["record"]])}</td>)}
      <td className="space-x-3 p-2">{!columns.some(column=>column.key==="name")&&<button type="button" className="text-indigo-700" onClick={()=>onOpen(row.id)}>Open</button>}
        <button type="button" className="text-indigo-700" aria-label={`Edit ${row.record.name}`} title="Edit record" onClick={()=>onEdit(row)}><Pencil size={16} aria-hidden="true"/></button></td>
    </tr>)}</tbody>
  </table>{!rows.length&&<p className="p-3 text-slate-500">No records found.</p>}</div>;
}

function RelatedLists({object,id,revision}:{object:string;id:string;revision:number}) {
  const [lists,setLists] = useState<{object:string;label:string;field:string;records:{id:string;name:string}[];truncated:boolean}[]>([]);
  const [error,setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    setLists([]); setError("");
    fetch("/api/setup/custom-objects?" + new URLSearchParams({object,parentId:id}), {signal:controller.signal}).then(async response => {
      const result = await response.json(); if (!response.ok) throw Error(result.error); setLists(result.relatedLists ?? []);
    }).catch(reason => { if (!controller.signal.aborted) setError(reason.message); });
    return () => controller.abort();
  }, [object,id,revision]);
  return <div className="space-y-2"><h6 className="font-semibold">Related records</h6>{error && <p role="alert">{error}</p>}{lists.map(list => <section key={list.object+":"+list.field} className="rounded border p-3"><h6 className="font-medium">{list.label} ? {list.field} ({list.records.length}{list.truncated ? "+" : ""})</h6>{list.records.length ? <ul>{list.records.map(record => <li key={record.id}>{record.name}</li>)}</ul> : <p className="text-sm text-slate-500">No related records</p>}{list.truncated && <p className="text-sm">Showing the first 200 records.</p>}</section>)}{!lists.length && !error && <p className="text-sm text-slate-500">No incoming lookup relationships.</p>}</div>;
}
