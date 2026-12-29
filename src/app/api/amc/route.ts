import { canSelectAmc,customerAmcDevices, customerAmcOptions } from "@/lib/amc-object-intake";
import { Prisma } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { authorizeAll } from "@/lib/request-access";
import { auditedSalesWrite, recordAuditActor } from "@/lib/sales-audit";
import { accessibleJobIds } from "@/lib/record-sharing";
import { canReadStaffFields } from "@/lib/staff-field-access";
import { activeCoverage, type AmcContract } from "@/lib/amc-policy";
import { amcContracts, amcInvoicePrefix, contractPrefix } from "@/lib/amc-records";
import { validateRecord } from "@/lib/record-validation";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status, headers });
const accessRequirements = ["Customer", "Asset", "ServiceCase"].map(object =>
  ({ object: object as "Customer" | "Asset" | "ServiceCase", action: "READ" as const }));
const clean = (value: unknown) => typeof value === "string" ? value.trim() : "";
const validDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString().slice(0, 10) === value;
const amount = (value: unknown) => {
  const text = clean(value);
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(text)) throw Error("Enter valid annual and visit fees.");
  return text;
};

export async function GET(request: NextRequest) {
  const auth = await authorizeAll(request, accessRequirements);
  if (!auth.allowed) return fail("Access required.", auth.status);
  const staff = auth.access.kind === "staff" ? auth.access.user : null;
  const customerId = request.nextUrl.searchParams.get("customerId") ?? "";
  if(staff&&!customerId)return fail("Access required.",403);
  const customAccess=!staff||canSelectAmc(staff);
  const assetAccess=!staff||canReadStaffFields(staff,[
    ["Asset","customerId"],["Asset","brand"],["Asset","model"],["Asset","serialNumber"],
  ]);
  if(!customAccess&&!assetAccess)return fail("Access required.",403);
  try {
    if (!customerId) {
      const contracts = await amcContracts(prisma);
      const customers = await prisma.customer.findMany({ where: { id: { in: [...new Set(contracts.map(row => row.customerId))] } }, select: { id: true, name: true } });
      return NextResponse.json({ contracts, customers }, { headers });
    }
    const amcId = request.nextUrl.searchParams.get("amcId");
    if (amcId !== null) {
      if (!customAccess) return fail("AMC and Device read access is required.", 403);
      const result = await customerAmcDevices(prisma, customerId, amcId);
      return result ? NextResponse.json(result, { headers }) : fail("AMC was not found for this customer.", 404);
    }
    const jobIds = staff ? await accessibleJobIds(prisma, staff) : null;
    const [assets, contracts, amcs] = await Promise.all([
      assetAccess?prisma.asset.findMany({
        where: { customerId, ...(jobIds && { cases: { some: { jobs: { some: { id: { in: jobIds } } } } } }) },
        select: { id: true, brand: true, model: true, serialNumber: true }, orderBy: [{ brand: "asc" }, { model: "asc" }, { id: "asc" }],
      }):[],
      amcContracts(prisma, customerId),
      customAccess ? customerAmcOptions(prisma, customerId) : [],
    ]);
    const canReadTerms = !staff || canReadStaffFields(staff, [["ServiceCase", "estimate"]]);
    return NextResponse.json({ amcs, assets: assets.map(asset => {
      const coverage = activeCoverage(contracts, asset.id);
      return { ...asset, covered: Boolean(coverage), coverage: canReadTerms ? coverage : null };
    }) }, { headers });
  } catch {
    return fail("Unable to load AMC coverage.", 503);
  }
}

export async function POST(request: NextRequest) {
  if (request.headers.get("origin") !== request.nextUrl.origin) return fail("Invalid origin.", 403);
  const auth = await authorizeAll(request, accessRequirements);
  if (!auth.allowed || auth.access.kind !== "admin") return fail("Administrator access required.", auth.allowed ? 403 : auth.status);

  try {
    const input = await request.json();
    if (input.action === "annualInvoice") {
      const id = clean(input.id);
      const rate = new Prisma.Decimal(amount(input.taxRate));
      if (!id || rate.gt(100)) throw Error("Select a contract and enter a valid tax rate.");
      const invoice = await auditedSalesWrite(auth.access, async tx => {
        const key = contractPrefix + id;
        const row = await tx.businessSetting.findUnique({ where: { key } });
        if (!row) throw Error("AMC contract was not found.");
        const contract = row.value as AmcContract & { revision?: number };
        if (contract.invoiceId) {
          return tx.invoice.findUniqueOrThrow({ where: { id: contract.invoiceId }, select: { id: true } });
        }
        if (contract.revision !== Number(input.revision)) throw Error("This AMC contract changed. Refresh the list and try again.");
        const subtotal = new Prisma.Decimal(contract.annualFee);
        if (subtotal.lte(0)) throw Error("This contract has no annual amount to invoice.");
        const tax = subtotal.mul(rate).div(100).toDecimalPlaces(2);
        const created = await tx.invoice.create({ data: {
          number: "INV-AMC-" + crypto.randomUUID(), customerId: contract.customerId, subtotal, tax, total: subtotal.add(tax),
        } });
        await validateRecord(tx, "Invoice", created);
        await tx.businessSetting.create({ data: { key: amcInvoicePrefix + created.id, value: {
          name: contract.name, startDate: contract.startDate, endDate: contract.endDate, contractId: id,
        } } });
        await tx.businessSetting.update({ where: { key }, data: { value: { ...contract, invoiceId: created.id, revision: (contract.revision ?? 0) + 1 } } });
        await tx.auditLog.create({ data: { entity: "AMC", entityId: id, action: "AMC_ANNUAL_INVOICED", actorId: recordAuditActor(auth.access),
          after: { invoiceId: created.id } } });
        return { id: created.id };
      }, { isolationLevel: "Serializable" });
      return NextResponse.json(invoice, { headers });
    }
    const id = clean(input.id);
    if (!id) return fail("Create the AMC in the existing AMC workspace.", 400);
    const customerId = clean(input.customerId);
    const name = clean(input.name);
    const startDate = clean(input.startDate);
    const endDate = clean(input.endDate);
    if (!customerId || !name || name.length > 120 || !validDate(startDate) || !validDate(endDate) || startDate > endDate) {
      throw Error("Enter a customer, contract name and valid coverage dates.");
    }
    if (!Array.isArray(input.assetIds) || !Array.isArray(input.newAssets) || input.assetIds.length + input.newAssets.length > 250) {
      throw Error("Select or add up to 250 devices.");
    }
    const existingIds = [...new Set<string>(input.assetIds.map(clean))];
    const newAssets = input.newAssets.map((asset: Record<string, unknown>) => ({
      brand: clean(asset.brand), model: clean(asset.model), serialNumber: clean(asset.serialNumber),
    })) as { brand: string; model: string; serialNumber: string }[];
    if ((!existingIds.length && !newAssets.length) || newAssets.some(asset => !asset.brand || !asset.serialNumber ||
        Object.values(asset).some(value => value.length > 150))) throw Error("Add at least one device. New devices require a brand and serial number.");
    const annualFee = amount(input.annualFee);
    const visitFee = amount(input.visitFee);
    const contract = await auditedSalesWrite(auth.access, async tx => {
      if (!await tx.customer.findUnique({ where: { id: customerId } })) throw Error("Customer does not exist.");
      const key = contractPrefix + id;
      const previous = await tx.businessSetting.findUnique({ where: { key } });
      if (input.id && (!previous || (previous.value as AmcContract).customerId !== customerId)) throw Error("AMC contract was not found for this customer.");
      if (previous && Number(input.revision) !== Number((previous.value as { revision?: number }).revision ?? 0)) throw Error("This AMC contract changed. Refresh the list and try again.");
      const billed = previous?.value as AmcContract | undefined;
      if (billed?.invoiceId && !new Prisma.Decimal(annualFee).eq(billed.annualFee)) throw Error("The annual fee is locked after invoicing.");
      const registered = await tx.asset.findMany({ where: { customerId }, select: { id: true, serialNumber: true } });
      const selected = registered.filter(asset => existingIds.includes(asset.id));
      if (selected.length !== existingIds.length || selected.some(asset => !asset.serialNumber?.trim())) {
        throw Error("Selected devices must belong to this customer and have a serial number.");
      }
      const registeredSerials = new Set(registered.flatMap(asset => asset.serialNumber?.trim() ? [asset.serialNumber.trim().toLowerCase()] : []));
      const selectedSerials = new Set(selected.map(asset => asset.serialNumber!.trim().toLowerCase()));
      if (selectedSerials.size !== selected.length) throw Error("Select only one asset for each serial number.");
      const contracts = await amcContracts(tx, customerId);
      const overlappingIds = new Set(contracts.filter(item => item.id !== id && item.startDate <= endDate && startDate <= item.endDate)
        .flatMap(item => item.assetIds));
      if (registered.some(asset => overlappingIds.has(asset.id) && (existingIds.includes(asset.id) ||
        asset.serialNumber && selectedSerials.has(asset.serialNumber.trim().toLowerCase())))) {
        throw Error("A selected device already has AMC coverage for overlapping dates.");
      }
      const assetIds = [...existingIds];
      for (const asset of newAssets) {
        const serial = asset.serialNumber.toLowerCase();
        if (registeredSerials.has(serial)) throw Error("A device with this serial number is already registered. Select the existing device.");
        registeredSerials.add(serial);
        const created = await tx.asset.create({ data: { ...asset, customerId } });
        await validateRecord(tx, "Asset", created);
        assetIds.push(created.id);
      }
      const value: AmcContract & { revision: number } = {
        id, name, customerId, startDate, endDate, annualFee, visitFee, assetIds,
        ...(billed?.invoiceId && { invoiceId: billed.invoiceId }),
        coversLabour: input.coversLabour === true, coversParts: input.coversParts === true,
        revision: Number((previous?.value as { revision?: number } | undefined)?.revision ?? 0) + 1,
      };
      await tx.businessSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
      await tx.auditLog.create({ data: { action: previous ? "AMC_UPDATED" : "AMC_CREATED", entity: "AMC", entityId: id,
        actorId: recordAuditActor(auth.access), ...(previous && { before: previous.value as object }), after: value } });
      return value;
    }, { isolationLevel: "Serializable" });
    return NextResponse.json(contract, { headers });
  } catch (error) {
    return fail(error instanceof Error && error.name === "Error" ? error.message : "Unable to save AMC. Refresh and try again.", 409);
  }
}
