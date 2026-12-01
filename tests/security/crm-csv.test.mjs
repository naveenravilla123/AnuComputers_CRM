import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInThisContext } from "node:vm";
import ts from "typescript";

const source = readFileSync(new URL("../../src/lib/crm-csv.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const csv = {};
runInThisContext(`(function(exports){${compiled}\n})`)(csv);

test("CSV round trips multiline values and escapes spreadsheet formulas", () => {
  const original = ['Customer "A", Jr.', "+91 0123456789", "Line 1\nLine 2", "=2+2", "'Original"];
  const encoded = csv.encodeCsv(["name", "phone", "address", "custom_1", "custom_2"], [original]);
  assert.ok(encoded.startsWith("\uFEFF"));
  assert.ok(encoded.includes('"\'=2+2"'));
  assert.deepEqual(csv.parseCsv(encoded)[1].cells.map(csv.csvValue), original);
});

test("CSV reports physical line numbers and refuses malformed or oversized row counts", () => {
  assert.equal(csv.parseCsv('name,interest\r\nA,"First\r\nSecond"\r\nB,Third')[2].line, 4);
  assert.throws(() => csv.parseCsv('name\n"Unclosed'), /Unclosed quote on line 2/);
  assert.throws(() => csv.parseCsv('name\n"Open"x'), /Invalid CSV quoting/);
  assert.throws(() => csv.parseCsv(["name", ...Array(csv.importLimit + 1).fill("A")].join("\n")), /data rows/);
});

test("customer duplicates use formatted phone matching while enquiry duplicates include interest", () => {
  const a = { name: "Test", phone: "+91 (123)-456", interest: "Laptop" };
  const b = { name: "test ", phone: "91123456", interest: "laptop " };
  assert.equal(csv.duplicateKey("Customer", a), csv.duplicateKey("Customer", b));
  assert.equal(csv.duplicateKey("Lead", a), csv.duplicateKey("Lead", b));
  assert.notEqual(csv.duplicateKey("Lead", a), csv.duplicateKey("Lead", { ...b, interest: "Printer" }));
});
