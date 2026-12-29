"use client";

import {canEditStaffField,canReadStaffField,type StaffAccess} from "@/lib/staff-field-access";
import { Pencil, Plus } from "lucide-react";
import RecordDialog from "./record-dialog";
import { useEffect, useState } from "react";
import { navigateModule, closeCrmRecord, navigateSetup, openCrmRecord, useCrmUrl } from "@/lib/crm-navigation";
import { recordSystemFields } from "@/lib/setup-metadata";
import { objectManagerCatalog } from "@/lib/object-manager-catalog";
import { fieldLabel } from "@/lib/setup-metadata";

import { workspaceNavigationChanged } from "./use-workspace-navigation";
import { defaultRecordName, standardRecordNameKeys, type RecordName } from "@/lib/record-name";
import { defaultCustomLayout } from "@/lib/custom-object-layout";
import TableColumnsSetup from "./table-columns-setup";
import { tableColumnsChanged, useTableColumns } from "./use-table-columns";
import { formatTableCell, resolveTableColumns } from "@/lib/table-columns";
import StandardRecords from "./standard-records";
import RecordPage from "./record-page";
import MetadataFields from "./metadata-fields";
import {editableStandardFields,serviceCaseLabelOnly,serviceCaseRequirements} from "@/lib/standard-field-overrides";
import { customFieldTypes, customObjectStandardFields, normalizeFieldType, type ObjectField as Field } from "@/lib/custom-object-fields";
type Values = Record<string, string | number | boolean>;
type CustomObject = { key: string; definition: { name: string; lookup: string | null; fields?: Field[]; recordName?: RecordName } };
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

function useRecords(object: string, revision: number, id?: string, activeRecord?: string | null) {
  const [data, setData] = useState<{ objects: CustomObject[]; records: RecordRow[]; layout?: unknown }>({ objects: [], records: [] });
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setData(previous => ({ ...previous, records: [], layout: undefined }));
    setError("");
    setLoaded(false);
    fetch("/api/setup/custom-objects?" + new URLSearchParams({ ...(object && { object }), ...(id && { id }) }), {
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
  }, [object, revision, id, activeRecord]);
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
  staffAccess?: StaffAccess;
  workspaceRecord?: string;
  settings: {key:string;value:unknown}[];
  standardFields: StandardField[];
  editableObjects: string[];
  fieldTypes: string[];
  onFieldSave: (payload: Record<string, unknown>) => Promise<boolean | undefined>;
  busy: boolean;
};
const emptyField = { key: "", label: "", type: "TEXT", required: false, options: "", target: "" };

export function CustomObjectWorkspace({ object, record, staffAccess }: { object: string; record?: string; staffAccess?:StaffAccess }) {
  return <CustomObjects workspaceObject={object} workspaceRecord={record} staffAccess={staffAccess} settings={[]} standardFields={[]} editableObjects={[]}
    fieldTypes={[]} onFieldSave={async () => false} busy={false}/>;
}

export default function CustomObjects({ workspaceObject, workspaceRecord, staffAccess, settings, standardFields, editableObjects, fieldTypes, onFieldSave, busy: setupBusy }: Props) {
  const route = useCrmUrl();
  const shortcut = workspaceObject ? null : route.get("customObject");
  const [objectSection, setObjectSection] = useState<"fields"|"records"|"columns">("fields");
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
    setObjectSection("records");
  }, [shortcut]);
  const [revision, setRevision] = useState(0);
  const [definition, setDefinition] = useState({ key: "", name: "", lookup: "" });
  const [newRecordName, setNewRecordName] = useState<RecordName>(defaultRecordName);
  const [recordNameLabel, setRecordNameLabel] = useState<string | null>(null);
  const [keyEdited, setKeyEdited] = useState(false);
  const [draft, setDraft] = useState<{ id?: string; name: string; lookupId: string; values: Values }>({ name: "", lookupId: "", values: {} });
  const [createOpen, setCreateOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const data = useRecords(object, revision, workspaceRecord, workspaceRecord ? undefined : route.get("record"));
  const customColumns = useTableColumns(object ? "custom:" + object : "")?.settings;
  const current = data.objects.find(item => item.key === object);
  const recordId = workspaceRecord;
  const selectedRecord = data.records.find(row => row.id === recordId);
  const layoutSections = current ? data.layout ?? defaultCustomLayout(current.definition).sections : undefined;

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
        setNewRecordName(defaultRecordName);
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
      setRecordNameLabel(null);
      if (payload.action === "recordNameLabel") window.dispatchEvent(new Event(tableColumnsChanged));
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

  const entity="custom:"+object;
  const canCreate=!staffAccess||staffAccess.permissions.includes(entity+":CREATE");
  const canEdit=!staffAccess||staffAccess.permissions.includes(entity+":EDIT");
  const canDelete=!!staffAccess&&staffAccess.permissions.includes(entity+":DELETE");
  const canWriteField=(key:string)=>!staffAccess||canEditStaffField(staffAccess,entity,key);
  const canReadField=(key:string)=>!staffAccess||canReadStaffField(staffAccess,entity,key);
  const editRecord = ({ id, record }: RecordRow) => {
    setError("");
    setDraft({ id, name: record.name??"", lookupId: record.lookupId ?? "", values: record.values ?? {} });
  };

  const closeEditor = () => { setCreateOpen(false); resetRecord(); setError(""); };
  const editorTitle = (current: CustomObject) => (draft.id ? "Edit " : "New ") + current.definition.name;
  const submitRecord: React.FormEventHandler<HTMLFormElement> = event => {
    event.preventDefault();
    const payload=staffAccess?{
      ...(draft.id&&{id:draft.id}),
      ...(canWriteField("name")&&{name:draft.name}),
      ...(canWriteField("lookupId")&&{lookupId:draft.lookupId}),
      values:Object.fromEntries(Object.entries(draft.values).filter(([key])=>canWriteField(key))),
    }:draft;
    void save({ action: "save", object, ...payload });
  };
  const recordFields = (current: CustomObject) => <MetadataFields sections={layoutSections} fields={[
          {key:"name",label:current.definition.recordName?.label ?? "Record Name",type:"TEXT",required:true},
          ...(current.definition.lookup ? [{key:"lookupId",label:"Related record",type:"LOOKUP",required:false,options:[current.definition.lookup]}] : []),
          ...(current.definition.fields ?? []).map(field=>({
            ...field, type:normalizeFieldType(field.type), required:!!field.required,
            options:field.type==="LOOKUP" ? [field.target] : field.options,
          })),
        ].filter(field=>canReadField(field.key)).map(field=>({...field,editable:canWriteField(field.key)}))} values={{ ...draft.values, name:draft.name, lookupId:draft.lookupId }}
          onChange={(key,value)=>setDraft(previous=>key==="name"||key==="lookupId"
            ? { ...previous, [key]:String(value) }
            : { ...previous, values:{...previous.values,[key]:value} })}
          renderCustomField={field=>field.key==="name"
            ? <label>{field.label}<input className={input} required={current.definition.recordName?.type !== "AUTO_NUMBER"}
              readOnly={!canWriteField("name")||current.definition.recordName?.type === "AUTO_NUMBER"} placeholder={current.definition.recordName?.type === "AUTO_NUMBER" ? "Assigned on save" : undefined}
              maxLength={100} value={draft.name}
              onChange={event=>setDraft(previous=>({...previous,name:event.target.value}))}/></label>
            : null}/>;

  const renderRecords = (current: CustomObject) => <>
      {!workspaceObject && <h4 className="border-t pt-4 font-semibold">Records</h4>}
      {workspaceObject && !recordId && <header className="flex items-center justify-between gap-3">
        <h2 className="font-semibold">Records</h2>
        {canCreate&&<button type="button" className={`${button} inline-flex items-center gap-2`} onClick={() => { closeEditor(); setCreateOpen(true); }}>
          <Plus size={16} aria-hidden="true"/>New {current.definition.name}
        </button>}
      </header>}
      {workspaceObject && !recordId && !staffAccess && <details><summary className="cursor-pointer text-sm">Configure list columns</summary>
        <TableColumnsSetup entity={"custom:" + object}/></details>}
      {recordId && <RecordPage record={{ entity: "custom:" + object, id: recordId }} revision={revision}
        onClose={closeCrmRecord} onEdit={canEdit&&selectedRecord ? () => editRecord(selectedRecord) : undefined}/>}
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
        [{key:"name",label:current.definition.recordName?.label ?? "Record Name"},{key:"owner",label:"Owner"},{key:"createdBy",label:"Created By"},{key:"lastModifiedBy",label:"Last Modified By"}],
        ["name","owner","createdBy","lastModifiedBy"], customColumns?.keys).filter(column=>canReadField(column.key.replace(/^field:/,"")))}
        onOpen={id => {
          resetRecord();
          openCrmRecord({ entity: "custom:" + object, id });
        }} onEdit={canEdit?editRecord:undefined} onDelete={canDelete?row=>{
          if(window.confirm("Delete this record?"))void save({action:"deleteRecord",object,id:row.id});
        }:undefined}/>}
  </>;

  if (workspaceObject) return <section className="space-y-4 rounded-xl border bg-white p-5">
    {data.error && <p role="alert">{data.error}</p>}
    {!data.loaded && <p role="status">Loading records…</p>}
    {data.loaded && !current && !data.error && <p role="status">Custom object unavailable.</p>}
    {current && !recordId && (/^amc(?:__c)?$/i.test(current.key)||/^amc$/i.test(current.definition.name.trim()))&&
      <button type="button" className="rounded border px-3 py-2 text-indigo-700" onClick={()=>navigateModule("Service Cases")}>Open Service Cases</button>}
    {current && renderRecords(current)}
  </section>;

  const directory = [
    ...Object.keys(objectManagerCatalog).map(key => ({ key, label: fieldLabel(key), custom: false })),
    ...data.objects.map(item => ({ key: item.key, label: item.definition.name, custom: true })),
  ].sort((a,b) => a.label.localeCompare(b.label));
  const standardOverrides=(settings.find(item=>item.key==="setup.standardFields."+standard)?.value ?? {}) as Record<string,{label:string;required:boolean}>;
  const serviceRequirements=serviceCaseRequirements(standardOverrides);
  const objectFields = standard
    ? [...objectManagerCatalog[standard].map(item => ({ ...item, label: standardOverrides[item.key]?.label ?? (recordSystemFields.find(field => field.key === item.key)?.label ?? fieldLabel(item.key)), required: standard==="ServiceCase"&&Object.hasOwn(serviceRequirements,item.key) ? serviceRequirements[item.key as keyof typeof serviceRequirements] : standardOverrides[item.key]?.required ?? item.required, custom: false })),
      ...customObjectStandardFields.filter(item => !["Id", "Name"].includes(item.key) && !objectManagerCatalog[standard].some(field => field.key === item.storage))
        .map(item => ({...item, required: false, custom: false})),
      ...standardFields.filter(item => item.entity === standard).map(item => ({ ...item, type: item.type === "LOOKUP" ? "Lookup ? " + item.options?.[0] : item.type, custom: true }))]
    : current ? [
      ...customObjectStandardFields.map(item => ({ ...item, ...(item.key === "Name" && current.definition.recordName ? { label: current.definition.recordName.label, type: current.definition.recordName.type === "AUTO_NUMBER" ? "Auto Number" : "TEXT" } : {}), required: item.key === "Name", custom: false })),
      ...(current.definition.lookup ? [{ key: "lookupId", label: "Related record",
        type: "Lookup → " + current.definition.lookup, required: false, custom: true }] : []),
      ...(current.definition.fields ?? []).map(item => ({ ...item, type: item.type === "LOOKUP" ? "Lookup ? " + item.target : normalizeFieldType(item.type), custom: true })),
    ] : [];

  return <section className="space-y-4 rounded-xl border bg-white p-4">
    {(error || data.error) && <p role="alert">{error || data.error}</p>}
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
            <td>{item.key}</td><td>{item.custom ? "Custom" : (standard && recordSystemFields.some(field=>field.key===item.key)||["Id","CreatedDate","CreatedById","LastModifiedDate","LastModifiedById","OwnerId"].includes(item.key)) ? "System" : "Standard"}</td>
          </tr>)}</tbody>
      </table>
    </>}
    {(standard || current || newObject) && <button type="button" className="text-indigo-700 hover:underline" disabled={busy || setupBusy}
      onClick={() => { if (shortcut) navigateSetup("Object Manager");setStandard("");setObject("");setNewObject(false);setFieldDraft(null);setRenameLabel(null);setRecordNameLabel(null);resetRecord(); }}>← All Objects</button>}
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
      {standard && <p className="text-sm text-slate-600">Use Edit to change a standard field label or its Required setting. CRM-required fields stay required. Workflow and audit values are managed by the CRM.</p>}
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
      {standardDraft && <form className="space-y-2 rounded border p-3" onSubmit={async event=>{event.preventDefault();if(await onFieldSave({action:"standardField",entity:standard,...standardDraft})){setStandardDraft(null);window.dispatchEvent(new Event(tableColumnsChanged))}}}><h5 className="font-semibold">Edit standard field</h5><label>Field label <input className={input} required maxLength={100} value={standardDraft.label} onChange={event=>setStandardDraft({...standardDraft,label:event.target.value})}/></label><label className="block"><input type="checkbox" checked={standardDraft.required} disabled={!Object.hasOwn(editableStandardFields[standard]??{},standardDraft.key)||editableStandardFields[standard]?.[standardDraft.key]===true} onChange={event=>setStandardDraft({...standardDraft,required:event.target.checked})}/> Required</label>{editableStandardFields[standard]?.[standardDraft.key]===true&&<p className="text-sm text-slate-600">This field is required by the CRM and cannot be optional.</p>}<button className={button} disabled={setupBusy}>Save field</button><button type="button" className="ml-3" onClick={()=>setStandardDraft(null)}>Cancel</button></form>}
      {current && recordNameLabel !== null && <form className="space-y-2 rounded border p-3" onSubmit={event => {
        event.preventDefault();
        void save({ action: "recordNameLabel", object, name: recordNameLabel });
      }}>
        <label>Record Name label<input className={input} required maxLength={100} value={recordNameLabel}
          onChange={event => setRecordNameLabel(event.target.value)}/></label>
        <button className={button} disabled={busy}>Save label</button>
        <button type="button" className="ml-3" onClick={() => setRecordNameLabel(null)}>Cancel</button>
      </form>}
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
        <thead><tr>{["Field Label","API Name","Data Type","Origin","Required",...((current || standard)?["Actions"]:[])].map(label => <th key={label} className="p-2">{label}</th>)}</tr></thead>
        <tbody>{objectFields.filter(item => [item.label,item.key,item.type].join(" ").toLowerCase().includes(fieldQuery.trim().toLowerCase())).map(item =>
          <tr key={item.key} className="border-t">
            <td className="p-2">{item.label}</td><td className="p-2">{item.key}</td><td className="p-2">{displayType(item.key, item.type)}</td>
            <td className="p-2">{item.custom ? "Custom" : (standard && recordSystemFields.some(field=>field.key===item.key)||["Id","CreatedDate","CreatedById","LastModifiedDate","LastModifiedById","OwnerId"].includes(item.key)) ? "System" : "Standard"}</td><td className="p-2">{item.required ? "Yes" : "No"}</td>
            {current && <td className="p-2">{(() => {
              const existing = current.definition.fields?.find(field => field.key === item.key);
              if (item.key === "Name" && !item.custom) return <button type="button" className="text-indigo-700" onClick={() => setRecordNameLabel(item.label)}>Edit label</button>;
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
            {standard && <td className="p-2">{!item.custom ? ((standardRecordNameKeys[standard]===item.key||Object.hasOwn(editableStandardFields[standard]??{},item.key)||(standard==="ServiceCase"&&serviceCaseLabelOnly.includes(item.key))) ? <button type="button" className="text-indigo-700" onClick={()=>{setFieldDraft(null);setStandardDraft({key:item.key,label:item.label,required:!!item.required})}}>Edit</button> : <span className="text-slate-500">Managed by CRM</span>) : (() => {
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
        void save({ action: "define", object: definition.key, name: definition.name, lookup: definition.lookup, recordName: newRecordName });
      }}>
        <label>Object label <input className={input} required maxLength={100} value={definition.name}
          onChange={event => {
            const name = event.target.value;
            const key = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^[^a-z]+|_+$/g, "").slice(0,37) + "__c";
            setDefinition({ ...definition, name, key: keyEdited ? definition.key : key });
          }} /></label>
        <label>Object key <input className={input} required pattern="[a-z][a-z0-9_]{0,36}__c" value={definition.key}
          onChange={event => {setKeyEdited(true);setDefinition({ ...definition, key: event.target.value });}} /></label>
        <fieldset className="space-y-2 rounded border p-3">
          <legend>Record Name (API name: Name)</legend>
          <label>Field label<input className={input} required maxLength={100} value={newRecordName.label}
            onChange={event => setNewRecordName({ ...newRecordName, label: event.target.value })}/></label>
          <label>Data type<select className={input} value={newRecordName.type} onChange={event => setNewRecordName({
            ...newRecordName, type: event.target.value === "AUTO_NUMBER" ? "AUTO_NUMBER" : "TEXT",
            format: newRecordName.format ?? "REC-{0000}", start: newRecordName.start ?? 1,
          })}><option value="TEXT">Text</option><option value="AUTO_NUMBER">Auto Number</option></select></label>
          {newRecordName.type === "AUTO_NUMBER" && <>
            <label>Display format<input className={input} required maxLength={80} value={newRecordName.format}
              onChange={event => setNewRecordName({ ...newRecordName, format: event.target.value })}/></label>
            <p className="text-sm text-slate-600">Use a counter placeholder such as AMC-{"{0000}"}.</p>
            <label>Starting number<input className={input} type="number" required min={1} max={1000000000}
              value={newRecordName.start} onChange={event => setNewRecordName({ ...newRecordName, start: Number(event.target.value) })}/></label>
          </>}
        </fieldset>
        <label>Lookup object <select className={input} value={definition.lookup}
          onChange={event => setDefinition({ ...definition, lookup: event.target.value })}>
          <option value="">None</option>
          {data.objects.map(item => <option key={item.key} value={item.key}>{item.definition.name}</option>)}
        </select></label>
        <section className="rounded-lg bg-slate-50 p-4">
          <h4 className="font-semibold">Standard fields added automatically</h4>
          <ul className="mt-2 grid gap-2 text-sm sm:grid-cols-2 lg:grid-cols-3">
            {customObjectStandardFields.filter(field => field.key !== "Name").map(field => <li key={field.key} className="rounded border bg-white px-3 py-2">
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

function CustomRecordTable({ rows, columns, onOpen, onEdit, onDelete }: {
  rows: RecordRow[]; columns: {key:string;label:string}[]; onOpen: (id:string)=>void; onEdit?: (row:RecordRow)=>void; onDelete?: (row:RecordRow)=>void;
}) {
  return <div className="overflow-x-auto rounded border"><table className="w-full min-w-[640px] text-left text-sm">
    <thead className="bg-slate-50"><tr>{columns.map(column=><th key={column.key} scope="col" className="p-2">{column.label}</th>)}
      <th scope="col" className="p-2">Actions</th></tr></thead>
    <tbody>{rows.map(row=><tr key={row.id} className="border-t">
      {columns.map(({key})=><td key={key} className="p-2">{key==="name"
        ? row.record.name&&<button type="button" className="font-medium text-indigo-700" onClick={()=>onOpen(row.id)}>{row.record.name}</button>
        : formatTableCell(key.startsWith("field:") ? row.record.values?.[key.slice(6)] : row.record[key as keyof RecordRow["record"]])}</td>)}
      <td className="space-x-3 p-2">{(!row.record.name||!columns.some(column=>column.key==="name"))&&<button type="button" className="text-indigo-700" onClick={()=>onOpen(row.id)}>Open</button>}
        {onEdit&&<button type="button" className="text-indigo-700" aria-label={`Edit ${row.record.name||"record"}`} title="Edit record" onClick={()=>onEdit(row)}><Pencil size={16} aria-hidden="true"/></button>}{onDelete&&<button type="button" className="text-red-700" onClick={()=>onDelete(row)}>Delete</button>}</td>
    </tr>)}</tbody>
  </table>{!rows.length&&<p className="p-3 text-slate-500">No records found.</p>}</div>;
}
