import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runInThisContext} from "node:vm";
import ts from "typescript";
const read=p=>readFileSync(new URL("../../"+p,import.meta.url),"utf8");
test("repair APIs scope case lists and writes to shared jobs",()=>{
 const s=read("src/app/api/repairs/route.ts");
 assert.match(s,/accessibleJobIds\(prisma,auth.access.user\)/);
 assert.match(s,/canAccessServiceCase\(prisma,staffUser/);
 assert.match(s,/serviceCase.findMany\(\{where:caseScope/);
 assert.match(s,/accessibleStandaloneCaseIds\(prisma,auth.access.user\)/);
});
test("service history and custom values prevent bypass",()=>{
 assert.match(read("src/app/api/repairs/history/route.ts"),/canAccessServiceCase\(prisma/);
 assert.match(read("src/app/api/custom-values/route.ts"),/canAccessServiceRecord\(tx/);
 assert.match(read("src/app/api/custom-values/route.ts"),/403:409/);
});
test("field filtering and permission-set grants remain in place",()=>{
 assert.match(read("src/lib/staff-field-access.ts"),/canReadStaffField/);
 assert.match(read("src/lib/permissions.ts"),/setup.fieldSecurity.set/);
 assert.match(read("src/lib/request-access.ts"),/staff.permissions.includes/);
});
test("admin-only setup and staff deactivation enforced",()=>{
 assert.match(read("src/app/api/setup/route.ts"),/validSession/);
 assert.match(read("src/app/api/staff-accounts/route.ts"),/active:\s*action\s*===\s*"enable"/);
});
test("raw after-sales records not exposed to staff",()=>{
 assert.match(read("src/app/api/after-sales/route.ts"),/Staff after-sales history requires a record-scoped implementation/);
});

test("sales list access uses its own object grant and filters related data", () => {
  const workspace = read("src/app/staff/page.tsx");
  for (const [module, object] of [
    ["Customers", "Customer"],
    ["Enquiries", "Lead"],
    ["Quotations", "Quote"],
    ["Sales Orders", "SalesOrder"],
  ]) {
    const entry = workspace.split("\n").find(line => line.includes(`id:"${module}"`));
    assert.ok(entry, `Missing module ${module}`);
    assert.ok(entry.includes(`grants:["${object}:READ"]}`), module);
  }

  for (const [endpoint, object] of [["quotes", "Quote"], ["orders", "SalesOrder"]]) {
    const route = read(`src/app/api/${endpoint}/route.ts`);
    const get = route.split("export async function POST")[0];
    assert.ok(get.includes(`authorizeRequest(r,"${object}","READ")`));
    assert.match(get, /filterStaffResponse\(auth\.access\.user/);
  }
  assert.match(read("src/app/api/orders/route.ts"), /branchByOrder:auth.access.kind==="admin" \|\| auth.access.user.permissions.includes\("Branch:READ"\)/);
});

test("effective permissions use the assigned profile and only assigned permission sets for each staff role", async () => {
  const roles = ["SALES", "TECHNICIAN", "INVENTORY", "FINANCE"];
  for (const role of roles) {
    const settings = new Map(Object.entries({
      [`setup.profile.${role}`]: ["Invoice:READ"],
      [`setup.fieldSecurity.profile.${role}`]: ["Invoice:total:READ"],
      "setup.staffProfile.staff": "custom-profile",
      "setup.customProfile.custom-profile": {role, permissions: ["Customer:READ"]},
      "setup.fieldSecurity.custom.custom-profile": ["Customer:name:READ"],
      "setup.permissionSet.sales-support": {staffIds: ["staff"], permissions: ["SalesOrder:READ"]},
      "setup.fieldSecurity.set.sales-support": ["SalesOrder:status:READ"],
      "setup.permissionSet.unassigned": {staffIds: ["another-user"], permissions: ["Product:DELETE"]},
      "setup.fieldSecurity.set.unassigned": ["Product:cost:READ"],
    }));
    const prisma = {
      staff: {findUnique: async () => ({id: "staff", role, active: true})},
      customField: {findMany: async () => []},
      businessSetting: {
        findUnique: async ({where}) => settings.has(where.key) ? {value: settings.get(where.key)} : null,
        findMany: async ({where}) => [...settings].filter(([key]) => key.startsWith(where.key.startsWith))
          .map(([key, value]) => ({key, value})),
      },
    };
    const exports = {};
    const source = ts.transpileModule(read("src/lib/permissions.ts"), {
      compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022},
    }).outputText;
    const initialize = runInThisContext(`(function(exports, require) {${source}\n})`);
    initialize(exports, name => {
      if (name === "./admin-profile") return { systemAdministratorProfile: "system-administrator" };
      if (name === "./security-field-catalog") return { securityFieldCatalog: async () => ({Customer:[{key:"name",editable:true}]}) };
      if (name === "./technician-service-access") return {technicianServiceAccess:()=>({permissions:[],fieldPermissions:[]})};
      assert.equal(name, "@/lib/prisma");
      return {prisma};
    });

    const custom = await exports.resolveStaffPermissions("staff");
    assert.deepEqual(custom.permissions, ["Customer:READ", "SalesOrder:READ"], role);
    assert.deepEqual(custom.fieldPermissions, ["Customer:name:READ", "SalesOrder:status:READ"], role);

    settings.set("setup.staffProfile.staff", "system-administrator");
    const administrator = await exports.resolveStaffPermissions("staff");
    assert.equal(administrator.profileId, "system-administrator");
    assert.ok(administrator.permissions.includes("Customer:DELETE"));

    settings.delete("setup.staffProfile.staff");
    const defaults = await exports.resolveStaffPermissions("staff");
    assert.deepEqual(defaults.permissions, ["Invoice:READ", "SalesOrder:READ"], role);
    assert.deepEqual(defaults.fieldPermissions, ["Invoice:total:READ", "SalesOrder:status:READ"], role);
  }
});

test("sales writes pass the authenticated actor into an isolated database transaction", () => {
  const audit = read("src/lib/sales-audit.ts");
  assert.match(audit, /"staff:" \+ access.user.id/);
  assert.match(audit, /set_config\('anu.record_actor', \$\{actor\}, true\)/);
  assert.match(read("src/lib/standard-records.ts"), /current_setting\('anu.record_actor', true\)/);
  for (const entity of ["customers", "leads", "products", "quotes", "orders"]) {
    assert.match(read(`src/app/api/${entity}/route.ts`), /auditedSalesWrite\(/, entity);
  }
});

test("branch availability preview checks staff field grants and preserves the reservation check", () => {
  const route = read("src/app/api/orders/route.ts");
  assert.match(route, /canReadStaffFields\(staff,[\s\S]*?\["Stock", "qty"\], \["Stock", "reserved"\]/);
  assert.match(route, /for\(const \[productId,qty\] of itemQuantities\(order.items\)\)/);
  assert.match(route, /stock.qty-stock.reserved<qty/);
  assert.match(read("src/components/live-orders.tsx"), /Insufficient stock at the selected branch/);
});

test("administrator session checks the current profile and preserves the individual actor", async () => {
  const exports = {};
  let staff = { id: "delegated-admin", profileId: "system-administrator" };
  const source = ts.transpileModule(read("src/lib/session.ts"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const token = "a".repeat(64);
  const envelope = "123.staff_" + token + ".signed";
  const modules = {
    "./prisma": { prisma: {} },
    "./staff-session": { getStaffSession: async received => { assert.equal(received, token); return staff; } },
    "./admin-profile": { systemAdministratorProfile: "system-administrator" },
    "./signed-session": { validSignedSession: async received => received === envelope || received === "bootstrap" },
  };
  runInThisContext(`(function(exports, require) {${source}\n})`)(exports, name => modules[name]);
  assert.deepEqual(await exports.adminSessionAccess(envelope), { kind: "admin", user: null, actorId: "staff:delegated-admin" });
  assert.deepEqual(await exports.adminSessionAccess("bootstrap"), { kind: "admin", user: null });
  staff = { ...staff, profileId: "custom.limited" };
  assert.equal(await exports.validSession(envelope), false);
  staff = null;
  assert.equal(await exports.validSession(envelope), false);
  assert.equal(await exports.validSession(token), false);
});

test("service estimate approval belongs to the designated user and cannot be self-approved", () => {
  const source = ts.transpileModule(read("src/lib/service-approval.ts"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports = {};
  runInThisContext("(function(exports){" + source + "\n})")(exports);
  const { mayApproveService } = exports;
  const request = { submittedBy: "staff:tech", approver: "staff:manager" };
  assert.equal(mayApproveService(request, "staff:manager"), true);
  assert.equal(mayApproveService(request, "staff:tech"), false);
  assert.equal(mayApproveService(request, "staff:another-admin"), false);
  assert.equal(mayApproveService({ ...request, submittedBy: request.approver }, request.approver), false);
  assert.equal(mayApproveService({ ...request, approvedAt: "2026-12-24" }, request.approver), false);
  assert.equal(mayApproveService(undefined, request.approver), false);
});

test("Lab and AMC intake persist only the case and its own service details", async () => {
  const source = ts.transpileModule(read("src/app/api/repairs/route.ts"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  const writes = [];
  let access = { kind: "staff", user: { id: "submitter" } };
  const tx = {
    serviceCase: { create: async ({ data }) => {
      assert.equal(data.jobs, undefined);
      assert.equal(data.assetId, null);
      writes.push(["case", data]);
      return { ...data, id: "case-id", createdAt: new Date() };
    } },
    asset: { create: () => assert.fail("Intake must not create an Asset") },
    jobCard: { create: () => assert.fail("Intake must not create a Job Card") },
  };
  const imports = {
    "next/server": { NextResponse: { json: (body, options) => ({ body, status: options?.status ?? 200 }) } },
    "@/lib/service-case-work": {
      newCaseWork: (device, staffId) => ({ device, createdByStaffId: staffId }),
      saveCaseWork: async (_tx, id, work) => writes.push(["work", id, work]),
    },
    "@/lib/amc-object-intake": {
      resolveAmcCaseSelection: async () => ({
        device: { name: "Covered laptop", type: "Laptop", serialNumber: "AMC-TEST-1" },
        coverage: { contractId: "amc" },
      }),
    },
    "@/lib/amc-records": { saveCaseCoverage: async (_tx, id, coverage) => writes.push(["coverage", id, coverage]) },
    "@/lib/request-access": { authorizeAll: async (_req, grants) => {
      assert.deepEqual(grants.map(({ object, action }) => object + ":" + action), ["ServiceCase:CREATE", "Customer:READ"]);
      return { allowed: true, access };
    } },
    "@/lib/staff-field-access": {
      assertStaffFieldEdits: (_user, entity) => assert.equal(entity, "ServiceCase"),
      filterStaffRecord: (_user, _entity, data) => data,
    },
    "@/lib/sales-audit": { auditedSalesWrite: async (_actor, fn) => fn(tx) },
    "@/lib/service-case-input": { serviceCaseIntakeFields: async (_tx, body) => ({ issue: body.issue }) },
    "@/lib/new-custom-values": { saveNewCustomValues: async (_tx, entity) => assert.equal(entity, "ServiceCase") },
    "@/lib/record-validation": { validateRecord: async (_tx, entity, data) => {
      assert.equal(entity, "ServiceCase");
      return data;
    } },
  };
  runInThisContext("(function(exports, require){" + source + "\n})")(exports, name => imports[name] ?? {});
  const origin = "https://example.invalid";
  const post = input => exports.POST({
    headers: new Headers({ origin }),
    nextUrl: { origin },
    json: async () => ({ action: "create", customerId: "customer", issue: "QA", ...input }),
  });
  assert.equal((await post({ serviceType: "LAB", brand: "Laptop", serialNumber: "QA-TEST-1" })).status, 200);
  assert.equal(writes[1][2].device.serialNumber, "QA-TEST-1");
  assert.equal(writes[1][2].createdByStaffId, "submitter");
  access = { kind: "admin", user: null };
  assert.equal((await post({ serviceType: "AMC", amcId: "amc", amcDeviceId: "device" })).status, 200);
  assert.equal(writes[3][0], "coverage");
  assert.equal(writes[4][2].device.serialNumber, "AMC-TEST-1");
});
