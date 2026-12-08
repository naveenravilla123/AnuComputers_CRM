"use client";

import { useState } from "react";
import type { SecurityFieldCatalog } from "@/lib/security-field-catalog";
import { fieldLabel } from "@/lib/setup-metadata";
import PermissionMatrix from "./permission-matrix";

type Props = {
  catalog: string[];
  fieldCatalog: SecurityFieldCatalog;
  permissions: string[];
  fieldPermissions: string[];
  onObjects: (grants: string[]) => void;
  onFields: (grants: string[]) => void;
  readOnly?: boolean;
};

export default function AccessEditor({ catalog, fieldCatalog, permissions, fieldPermissions, onObjects, onFields, readOnly }: Props) {
  const [section, setSection] = useState<"objects" | "fields">("objects");
  const [selected, setSelected] = useState("");
  const objects = Object.keys(fieldCatalog);
  const entity = selected || objects[0] || "";
  const current = fieldCatalog[entity] ?? [];
  const selectedGrants = new Set(fieldPermissions);

  function change(key: string, action: "READ" | "EDIT", enabled: boolean) {
    const read = entity + ":" + key + ":READ";
    const edit = entity + ":" + key + ":EDIT";
    if (enabled) {
      selectedGrants.add(read);
      if (action === "EDIT") selectedGrants.add(edit);
    } else {
      selectedGrants.delete(edit);
      if (action === "READ") selectedGrants.delete(read);
    }
    onFields([...selectedGrants]);
  }

  return <section className="space-y-3">
    <nav aria-label="Access settings" className="flex flex-wrap gap-2 border-b pb-2">
      {(["objects", "fields"] as const).map(item => <button type="button" key={item}
        className={"rounded-lg border px-3 py-2 " + (section === item ? "bg-indigo-50 text-indigo-700" : "")}
        aria-pressed={section === item} onClick={() => setSection(item)}>
        {item === "objects" ? "Object Permissions" : "Field Permissions"}
      </button>)}
    </nav>
    {section === "objects" ? <PermissionMatrix catalog={catalog} value={permissions} onChange={onObjects} readOnly={readOnly}/>
      : <div className="space-y-3">
        <label>Object<select className="mt-1 block w-full rounded-lg border px-3 py-2" value={entity} onChange={event=>setSelected(event.target.value)}>
          {objects.map(object => <option key={object} value={object}>{fieldLabel(object)}</option>)}
        </select></label>
        <p className="text-sm text-slate-600">Field access applies when the user also has the corresponding object access.</p>
        <div className="max-h-96 overflow-auto rounded-lg border"><table className="w-full text-left text-sm">
          <thead className="sticky top-0 bg-slate-50"><tr><th scope="col" className="p-3">Field</th><th scope="col" className="p-3">Read</th><th scope="col" className="p-3">Edit</th></tr></thead>
          <tbody>{current.map(field => {
            const label = field.label === field.key ? fieldLabel(field.key) : field.label;
            return <tr key={field.key} className="border-t"><th scope="row" className="p-3 font-medium">{label}</th>
              {(["READ", "EDIT"] as const).map(action => <td className="p-3" key={action}>
                {action === "EDIT" && !field.editable ? "—" : <input type="checkbox" aria-label={label + " " + action.toLowerCase()}
                  disabled={readOnly} checked={selectedGrants.has(entity + ":" + field.key + ":" + action)}
                  onChange={event=>change(field.key, action, event.target.checked)}/>}
              </td>)}
            </tr>;
          })}</tbody>
        </table></div>
      </div>}
  </section>;
}
