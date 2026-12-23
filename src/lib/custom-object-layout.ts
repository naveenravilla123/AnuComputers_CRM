import { customObjectStandardFields, type ObjectField } from "./custom-object-fields";
import type { RecordName } from "./record-name";
import type { Layout } from "./setup-metadata";

export type CustomLayoutDefinition = { name: string; lookup?: string | null; fields?: ObjectField[]; recordName?: RecordName };

export function customLayoutFields(definition: CustomLayoutDefinition) {
  return [
    ...customObjectStandardFields.filter(field => field.storage !== "id").map(field => ({
      key: field.storage, label: field.storage === "name" ? definition.recordName?.label ?? field.label : field.label, kind: field.storage === "name" ? "Standard" : "System", required: field.storage === "name",
    })),
    ...(definition.lookup ? [{ key: "lookupId", label: "Related record", kind: "Standard", required: false }] : []),
    ...(definition.fields ?? []).map(field => ({ key: field.key, label: field.label, kind: "Custom", required: !!field.required })),
  ];
}

export function defaultCustomLayout(definition: CustomLayoutDefinition): Layout {
  const system = customObjectStandardFields.filter(field => field.storage !== "id" && field.storage !== "name")
    .map(field => field.storage as string);
  return {
    id: "default",
    name: "Default layout",
    sections: [
      { name: "Record information", columns: 2, fields: customLayoutFields(definition).filter(field => !system.includes(field.key)).map(field => field.key) },
      { name: "System information", columns: 2, fields: system },
    ],
  };
}

export function customValidationKeys(definition: CustomLayoutDefinition) {
  return customLayoutFields(definition).filter(field => field.kind !== "System").map(field => field.key);
}
