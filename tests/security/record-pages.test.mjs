import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext, runInThisContext } from "node:vm";
import ts from "typescript";

function load(path, requireModule = name => { throw Error("Unexpected import " + name); }) {
  const source = readFileSync(new URL("../../" + path, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  runInThisContext(`(function(exports, require) {${compiled}\n})`)(exports, requireModule);
  return exports;
}

const metadata = load("src/lib/setup-metadata.ts");
const catalog = load("src/lib/record-pages.ts", () => metadata);
const recordLayout = load("src/lib/record-layout.ts");
const fieldAccess = load("src/lib/staff-field-access.ts");
const auditDetails = load("src/lib/record-audit-details.ts", () => load("src/lib/admin-profile.ts"));

const customFields = load("src/lib/custom-object-fields.ts", name => {
  if (name === "./object-manager-catalog") return load("src/lib/object-manager-catalog.ts");
  return load("src/lib/custom-validation.ts");
});
const customLayouts = load("src/lib/custom-object-layout.ts", () => customFields);
const layoutRuntime = load("src/lib/effective-layout.ts", () => metadata);
const customPages = load("src/lib/custom-record-pages.ts", name => ({
  "./staff-field-access":fieldAccess,
  "./custom-object-layout": customLayouts,
  "./table-columns": load("src/lib/table-columns.ts"),
  "./effective-layout": layoutRuntime,
  "./record-audit-details": auditDetails,
  "./record-layout": recordLayout,
  "./record-pages": catalog,
  "./setup-metadata": metadata,
  "./standard-records": { standardRecords: async () => ({ rows: [{ name: "Existing Customer" }] }) },
})[name]);

test("custom record page uses exact ID, assigned layout, lookup labels, audit fields and configured related tabs", async () => {
  const amc = { name: "AMC", fields: [
    { key: "customer__c", label: "Customer", target: "Customer", type: "LOOKUP" },
    { key: "secret__c", label: "Internal notes", type: "TEXT" },
  ] };
  const visit = { name: "Visit", lookup: "amc__c" };
  const definitions = [
    { key: "setup.customObject.amc__c", value: amc },
    { key: "setup.customObject.visit__c", value: visit },
  ];
  const layout = { sections: [{ name: "Contract", columns: 1, fields: ["name", "customer__c"] }] };
  const id = "f".repeat(36);
  const childKey = "child:visit__c:lookupId";
  const tab = { label: "Service visits", lists: [childKey] };
  const settings = new Map([
    ["custom.record.amc__c." + id, { name: "Annual AMC", owner: "Administrator", values: { customer__c: "customer-01", secret__c: "private" } }],
    ["setup.layoutAssignment.ADMIN.custom:amc__c", "contracts"],
    ["setup.namedLayout.custom:amc__c.contracts", layout],
    ["setup.recordPage.ADMIN.custom:amc__c", [tab]],
    ["setup.recordPage.default.custom:amc__c", []],
  ]);
  const db = { businessSetting: {
    findUnique: async ({ where }) => settings.has(where.key) ? { value: settings.get(where.key) } : null,
    findMany: async ({ where, skip, take }) => {
      if (where.value) {
        assert.deepEqual(where, { key: { startsWith: "custom.record.visit__c." }, value: { path: ["lookupId"], equals: id } });
        assert.equal(skip, 50);
        assert.equal(take, 51);
        return [{ key: "custom.record.visit__c.visit-51", value: { name: "Visit 51" } }];
      }
      if (where.key.startsWith) return definitions;
      return where.key.in.flatMap(key => settings.has(key) ? [{ key, value: settings.get(key) }] : []);
    },
  } };
  const result = await customPages.customRecordPage(db, "custom:amc__c", id, new URLSearchParams({ list: childKey, offset: "50" }));
  assert.equal(result.title, "Annual AMC");
  assert.deepEqual(result.sections[0], { name: "Contract", columns: 1, fields: [
    { label: "Record Name", value: "Annual AMC" },
    { label: "Customer", value: "Existing Customer", lookup: { entity: "Customer", id: "customer-01" } },
  ] });
  assert.ok(result.sections[1].fields.some(field => field.label === "Owner" && field.value === "Administrator"));
  assert.deepEqual(result.tabs.map(({ label, lists }) => [label, lists[0].target, lists[0].rows]), [
    ["Service visits", "custom:visit__c", [{ id: "visit-51", name: "Visit 51" }]],
  ]);
  const limited=await customPages.customRecordPage(db,"custom:amc__c",id,new URLSearchParams(),{
    role:"TECHNICIAN", permissions:["custom:amc__c:READ"],fieldPermissions:["custom:amc__c:name:READ"],
  });
  assert.equal(limited.title,"Annual AMC");
  assert.deepEqual(limited.sections.flatMap(section=>section.fields.map(field=>field.label)),["Record Name"]);
  assert.deepEqual(limited.tabs,[]);
  const objects = customPages.pageCatalog([{ ...amc, key: "amc__c" }, { ...visit, key: "visit__c" }]);
  assert.ok(objects.find(object => object.key === "Customer").relations.some(relation => relation.key === "child:amc__c:customer__c"));
});

test("generated custom default layouts include newly added fields until the default is edited", async () => {
  const entity = "custom:amc__c";
  const stored = customLayouts.defaultCustomLayout({ name: "AMC" });
  const generated = customLayouts.defaultCustomLayout({
    name: "AMC", fields: [{ key: "renewal__c", label: "Renewal date", type: "DATE" }],
  });
  const rows = [{ key: "setup.namedLayout." + entity + ".default", value: stored }];
  const db = { businessSetting: { findMany: async () => rows } };
  assert.deepEqual(await layoutRuntime.effectiveLayout(db, entity, [], undefined, undefined, generated), generated.sections);
  rows.push({ key: "setup.layout." + entity, value: stored.sections });
  assert.deepEqual(await layoutRuntime.effectiveLayout(db, entity, [], undefined, undefined, generated), stored.sections);
});

test("Customer 360 uses assigned sections and returns only authorized related fields", async () => {
  const requests = [];
  const permissions = ["Customer:READ", "SalesOrder:READ", "Quote:READ"];
  const fieldPermissions = ["Customer:name:READ", "Customer:id:READ", "Customer:createdAt:READ", "Customer:lastModifiedBy:READ", "SalesOrder:number:READ", "Quote:number:READ"];
  const prisma = {
    staff: { findMany: async ({ where }) => {
      assert.deepEqual(where.OR, [{ id: { in: ["sales-user"] } }]);
      return [{ id: "sales-user", email: "sales@example.invalid", name: "Sales User" }];
    } },
    customField: { findMany: async () => [{ key: "private_notes", label: "Private notes" }] },
    businessSetting: {
      findUnique: async ({ where }) => where.key.startsWith("record.audit.")
        ? { value: { lastModifiedBy: "staff:sales-user", owner: "staff:private-user" } }
        : { value: { private_notes: "hidden" } },
      findMany: async () => [
        { key: "setup.recordPage.SALES.Customer", value: [{ label: "Role tab", lists: ["orders"] }] },
        { key: "setup.recordPage.custom.sales.Customer", value: [{ label: "My sales", lists: ["orders", "quotes", "invoices"] }] },
      ],
    },
    salesOrder: { findMany: async input => {
      requests.push(input);
      return [{ id: "order-1", number: "SO-1" }];
    } },
  };
  const dependencies = {
    "next/server": { NextResponse: { json: (body, options) => ({ body, status: options?.status ?? 200 }) } },
    "@/lib/prisma": { prisma },
    "@/lib/table-columns": load("src/lib/table-columns.ts"),
    "@/lib/object-manager-catalog": load("src/lib/object-manager-catalog.ts"),
    "@/lib/request-access": { authorizeRequest: async () => ({
      allowed: true, access: { kind: "staff", user: { id: "sales-user", role: "SALES", profileId: "custom.sales", permissions, fieldPermissions } },
    }) },
    "@/lib/staff-field-access": fieldAccess,
    "@/lib/record-sharing": { canAccessServiceRecord: async () => true },
    "@/lib/record-audit-details": auditDetails,
    "@/lib/standard-records": { auditPrefix: "record.audit.", standardRecords: async () => ({
      rows: [{ id: "customer-1", name: "QA customer", phone: "hidden", createdAt: "2026-11-24T12:00:00Z" }],
    }) },
    "@/lib/custom-record-pages": {
      pageTabs: customPages.pageTabs,
    },
    "@/lib/effective-layout": { effectiveLayout: async (...args) => {
      assert.deepEqual(args.slice(3), ["SALES", "custom.sales"]);
      return [{ name: "Assigned details", columns: 2, fields: ["name", "id", "phone", "private_notes"] }];
    } },
    "@/lib/record-pages": catalog,
    "@/lib/record-layout": recordLayout,
    "@/lib/setup-metadata": metadata,
    "@/lib/standard-field-overrides": { getStandardOverrides: async () => ({}) },
  };
  const endpoint = load("src/app/api/record-page/route.ts", name => {
    assert.ok(name in dependencies, name);
    return dependencies[name];
  });
  const response = await endpoint.GET({ nextUrl: new URL("https://crm.example/api/record-page?entity=Customer&id=customer-1") });
  assert.equal(response.status, 200);
  assert.deepEqual(requests.map(({ where, select }) => ({ where, select })), [
    { where: { customerId: "customer-1" }, select: { id: true, number: true } },
  ]);
  assert.deepEqual(response.body.sections[0].fields, [{ label: "Name", value: "QA customer" }]);
  assert.equal(response.body.sections[0].name, "Assigned details");
  assert.deepEqual(response.body.sections[1], {
    name: "System Information", columns: 2,
    fields: [
      { label: "Created Date", value: "2026-11-24T12:00:00Z" },
      { label: "Last Modified By", value: "Sales User" },
    ],
  });
  assert.deepEqual(response.body.tabs.map(tab => [tab.label, tab.lists.map(list => list.key)]), [["My sales", ["orders"]]]);
});


test("all standard record pages offer every cataloged scalar field and audit field in the default layout", () => {
  const { objectManagerCatalog } = load("src/lib/object-manager-catalog.ts");
  for (const entity of catalog.recordPageObjects) {
    const scalarKeys = objectManagerCatalog[entity].filter(field => !field.type.includes("→")).map(field => field.key);
    const columns = metadata.recordLayoutFields(entity).map(field => field.key);
    const placed = metadata.defaultLayout(entity).sections.flatMap(section => section.fields);
    assert.equal(new Set(placed).size, placed.length, entity);
    for (const key of [...scalarKeys, ...metadata.recordSystemFields.map(field => field.key)]) {
      assert.ok(columns.includes(key), entity + "." + key);
      assert.ok(placed.includes(key), entity + "." + key);
    }
  }
});


test("CRM URLs preserve selected modules, Setup sections, and nested record tabs", () => {
  const path = new URL("https://crm.example/staff");
  const events = new EventTarget();
  const entries = [{ url: path.href, state: null }];
  let index = 0;
  const history = {
    get state() { return entries[index].state; },
    pushState(state, _title, url) {
      entries.splice(++index, entries.length, { url: url.href, state });
    },
    back() { index--; events.dispatchEvent(new Event("popstate")); },
  };
  const window = {
    history, get location() { return new URL(entries[index].url); },
    dispatchEvent: events.dispatchEvent.bind(events),
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
  };
  const source = readFileSync(new URL("../../src/lib/crm-navigation.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  const navigation = {};
  let notifications = 0;
  const react = { useSyncExternalStore(subscribe, snapshot) {
    subscribe(() => notifications++);
    return snapshot();
  } };
  runInNewContext(compiled, { exports: navigation, require: () => react, window, URL, URLSearchParams, Event });
  navigation.useCrmUrl();
  navigation.navigateModule("Customers");
  navigation.openCrmRecord({ entity: "Customer", id: "customer" });
  navigation.navigateRecordTab("Sales & orders");
  navigation.openCrmRecord({ entity: "SalesOrder", id: "order" });
  assert.equal(window.location.pathname, "/staff");
  assert.equal(window.location.searchParams.get("module"), "Customers");
  assert.equal(window.location.searchParams.get("record"), "order");
  assert.equal(window.location.searchParams.get("tab"), null);
  history.back();
  assert.equal(window.location.searchParams.get("tab"), "Sales & orders");
  navigation.openCrmRecord({ entity: "SalesOrder", id: "order" });
  navigation.closeCrmRecord();
  assert.equal(window.location.searchParams.get("record"), "customer");
  assert.equal(window.location.searchParams.get("tab"), "Sales & orders");
  navigation.closeCrmRecord();
  assert.equal(window.location.search, "?module=Customers");
  navigation.navigateModule("CRM Setup");
  navigation.navigateSetup("Record Pages");
  assert.equal(window.location.searchParams.get("setup"), "Record Pages");
  navigation.openObjectRecords("standard:Branch");
  assert.equal(window.location.searchParams.get("setup"), "Object Manager");
  assert.equal(window.location.searchParams.get("customObject"), "standard:Branch");
  navigation.openObjectRecords("custom:qa__c");
  assert.equal(window.location.searchParams.get("customObject"), "custom:qa__c");
  navigation.navigateSetup("Workspace Navigation");
  assert.equal(window.location.searchParams.get("customObject"), null);
  assert.ok(notifications >= 9);
});


test("workspace navigation supports moving and hiding items without adding unauthorized modules", () => {
  const { arrangeNavigation, defaultNavigation, parseNavigation } = load("src/lib/workspace-navigation.ts");
  const catalog = [...defaultNavigation, { id: "custom:qa__c", label: "QA object", group: "My Work", visible: false }];
  const layout = parseNavigation([
    { id: "Sales Orders", group: "My Work", visible: true },
    { id: "Products", group: "My Work", visible: true },
    { id: "Customers", group: "Sales", visible: false },
    { id: "custom:qa__c", group: "Sales", visible: true },
  ], catalog);
  const permitted = [
    { id: "Customers", group: "Sales" },
    { id: "Products", group: "Inventory" },
    { id: "Sales Orders", group: "Sales" },
  ];
  assert.deepEqual(arrangeNavigation(permitted, layout), [{
    group: "My Work", entries: [{ id: "Sales Orders", group: "My Work" }, { id: "Products", group: "My Work" }],
  }]);
  assert.equal(layout.find(item => item.id === "custom:qa__c").label, "QA object");
  assert.equal(parseNavigation([{ id: "CRM Setup", group: "Overview", visible: false }]), null);
  assert.equal(parseNavigation([defaultNavigation[0], defaultNavigation[0]]), null);
});

test("consolidated navigation preserves payment records and the enquiry sales relationships", () => {
  const { defaultNavigation } = load("src/lib/workspace-navigation.ts");
  const shortcuts = defaultNavigation.map(item => item.id);
  assert.ok(shortcuts.includes("Invoices") && shortcuts.includes("Enquiries"));
  assert.ok(!shortcuts.includes("Payments") && !shortcuts.includes("Opportunities"));
  assert.ok(shortcuts.includes("Service Cases") && !shortcuts.includes("Job Cards"));
  assert.equal(catalog.recordRelationships("ServiceCase").find(item => item.key === "jobs")?.target, "JobCard");
  const invoice = catalog.recordRelationships("Invoice");
  assert.equal(invoice.find(item => item.key === "payments")?.target, "Payment");
  const enquiry = catalog.recordRelationships("Lead");
  assert.equal(enquiry.find(item => item.key === "quotes")?.target, "Quote");
  assert.equal(enquiry.find(item => item.key === "orders")?.convertedQuoteOrders, true);
});

test("audit display resolves historical email and staff identifiers without displaying either", async () => {
  const lookups = [];
  const db = { businessSetting: { findUnique: async () => null }, staff: { findMany: async ({ where }) => {
    lookups.push(where);
    return [{ id: "member", email: "member@example.invalid", name: "Team Member" }];
  } } };
  const result = await auditDetails.resolveRecordAudits(db, [
    { owner: "MEMBER@example.invalid", createdBy: "staff:member", lastModifiedBy: "former@example.invalid" },
    { owner: "staff:private", createdBy: "Administrator" },
  ], key => key !== "lastModifiedBy");
  assert.deepEqual(result[0], { owner: "Team Member", createdBy: "Team Member" });
  assert.equal(lookups.length, 1);
  assert.deepEqual(lookups[0].OR[1], { email: { in: ["MEMBER@example.invalid"], mode: "insensitive" } });
  const unknown = await auditDetails.resolveRecordAudit({ staff: { findMany: async () => [] } },
    { owner: "staff:departed" });
  assert.equal(unknown.owner, "Unknown user");
});

test("integrated profile and permission-set field grants reject unknown fields and audit edits", () => {
  const { validateSecurityFields } = load("src/lib/security-field-catalog.ts", () => metadata);
  const fields = {
    Customer: [
      { key: "name", label: "Name", editable: true },
      { key: "owner", label: "Owner", editable: false },
    ],
  };
  assert.deepEqual(validateSecurityFields(["Customer:name:READ", "Customer:name:EDIT", "Customer:owner:READ"], fields),
    ["Customer:name:READ", "Customer:name:EDIT", "Customer:owner:READ"]);
  assert.throws(() => validateSecurityFields(["Customer:name:EDIT"], fields), /requires read/);
  assert.throws(() => validateSecurityFields(["Customer:owner:READ", "Customer:owner:EDIT"], fields), /Invalid field/);
  assert.throws(() => validateSecurityFields(["Customer:deletedField:READ"], fields), /Invalid field/);
});

test("custom record name validates numbering formats and keeps the API field as name", () => {
  const names = load("src/lib/record-name.ts");
  const config = names.parseRecordName({ label: " Contract Number ", type: "AUTO_NUMBER", format: "AMC-{0000}", start: 5 });
  assert.equal(config.label, "Contract Number");
  assert.equal(names.formatRecordNumber(config.format, BigInt(config.start)), "AMC-0005");
  assert.equal(names.formatRecordNumber(config.format, 10000n), "AMC-10000");
  assert.throws(() => names.parseRecordName({ label: "Name", type: "AUTO_NUMBER", format: "AMC-001", start: 1 }));
  const primary = customLayouts.customLayoutFields({ name: "Contract", recordName: config }).find(field => field.key === "name");
  assert.equal(primary.label, "Contract Number");
  assert.equal(names.parseRecordName(undefined).type, "TEXT");
});

test("audit names use user identity and do not infer staff from a legacy profile", async () => {
  const staffId = "c123456789012345678901234";
  const db = {
    businessSetting: { findUnique: async ({ where }) => {
      assert.equal(where.key, "setup.adminAuditName");
      return { value: "Naveen Ravilla" };
    } },
    staff: { findMany: async ({ where }) => {
      assert.deepEqual(where.OR, [{ id: { in: [staffId] } }]);
      return [{ id: staffId, name: "Named User", email: "named@example.invalid" }];
    } },
  };
  assert.deepEqual(await auditDetails.resolveRecordAudit(db, {
    owner: staffId, createdBy: "Administrator", lastModifiedBy: "profile.SALES",
  }), { owner: "Named User", createdBy: "Naveen Ravilla", lastModifiedBy: "Unknown user" });
});


test("custom field catalog supports namespaced grants and read-only system fields", async ()=>{
 const security=load("src/lib/security-field-catalog.ts",name=>name==="./custom-object-layout"?customLayouts:metadata);
 const result=await security.securityFieldCatalog({
   customField:{findMany:async()=>[{entity:"Customer",key:"extra__c",label:"Extra"}]},
   businessSetting:{findMany:async()=>[{key:"setup.customObject.amc__c",value:{
     name:"AMC",fields:[{key:"renewal__c",label:"Renewal date"}],recordName:{type:"AUTO_NUMBER"},
   }}]},
 });
 assert.ok(result.Customer.some(field=>field.key==="extra__c"&&field.editable));
 assert.ok(result["custom:amc__c"].some(field=>field.key==="name"&&!field.editable));
 const pair=["custom:amc__c:renewal__c:READ","custom:amc__c:renewal__c:EDIT"];
 assert.deepEqual(security.validateSecurityFields(pair,result),pair);
 assert.throws(()=>security.validateSecurityFields(["custom:amc__c:owner:EDIT"],result),/Invalid field permissions/);
});

test("technician preset includes case workflow and read-only AMC intake, without approval or stock administration",()=>{
 const amcFields={"custom:amc__c":["name","coverage_start_date__c"],"custom:device__c":["name","pc_serial_number__c"]};
 const {technicianServiceAccess}=load("src/lib/technician-service-access.ts",()=>({amcIntakeFields:amcFields}));
 const fields=(...keys)=>keys.map(key=>({key,editable:true}));
 const result=technicianServiceAccess({
   ServiceCase:fields("issue","estimate","status"),JobCard:fields("diagnosis","laborCost"),Stock:fields("qty"),
   "custom:amc__c":fields("name","coverage_start_date__c"),"custom:device__c":fields("name","pc_serial_number__c"),
 });
 assert.ok(result.permissions.includes("ServiceCase:CREATE"));
 assert.ok(result.fieldPermissions.includes("JobCard:diagnosis:EDIT"));
 assert.ok(result.fieldPermissions.includes("custom:device__c:pc_serial_number__c:READ"));
 assert.equal(result.permissions.includes("Stock:EDIT"),false);
 assert.equal(result.permissions.includes("Asset:CREATE"),false);
 assert.equal(result.permissions.some(permission=>permission.endsWith(":DELETE")),false);
 assert.equal(result.fieldPermissions.some(permission=>permission.startsWith("custom:")&&permission.endsWith(":EDIT")),false);
});

test("standard record edits validate business fields and protect financial and workflow state",()=>{
 const {parseStandardRecordChanges,editableRecordFields}=load("src/lib/standard-record-edit.ts");
 assert.deepEqual(parseStandardRecordChanges("Customer",{phone:" 9999999999 ",email:""}),{phone:"9999999999",email:null});
 assert.deepEqual(parseStandardRecordChanges("Stock",{reorderPoint:5}),{reorderPoint:5});
 assert.throws(()=>parseStandardRecordChanges("Stock",{reorderPoint:-1}),/Invalid value/);
 assert.throws(()=>parseStandardRecordChanges("Invoice",{status:"PAID"}),/managed by its workflow/);
 assert.throws(()=>parseStandardRecordChanges("Payment",{amount:100}),/managed by its workflow/);
 assert.throws(()=>parseStandardRecordChanges("ServiceCase",{status:"DELIVERED"}),/managed by its workflow/);
 assert.throws(()=>parseStandardRecordChanges("Customer",{owner:"admin"}),/managed by its workflow/);
 assert.equal(editableRecordFields("Product").brand.max,150);
});
