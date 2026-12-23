"use client";

import { useEffect, useState } from "react";
import type { AmcContract, Coverage } from "@/lib/amc-policy";
import { serviceDate } from "@/lib/amc-policy";
import CustomerLookup from "./customer-lookup";
import { SalesTable } from "./sales-table";

type Device = { id: string; brand: string; model: string | null; serialNumber: string | null; covered: boolean; coverage: Coverage | null };
type Contract = AmcContract & { revision?: number };
type Customer = { id: string; name: string };
const field = "mt-1 block w-full rounded-lg border bg-white p-2";
const primary = "rounded-lg bg-[#00535b] px-3 py-2 text-white disabled:opacity-50";
const secondary = "rounded-lg border px-3 py-2";
const newDevice = { brand: "", model: "", serialNumber: "" };

type AmcOption = { id: string; name: string; status: string; coverage: Coverage | null };
type AmcDevice = { id: string; name: string; type: string; serialNumber: string };
export function useAmcDevices(customerId: string, amcId: string, revision: number) {
  const [state, setState] = useState<{ customerId: string; amcId: string; devices: AmcDevice[]; error?: string }>();
  useEffect(() => {
    if (!customerId || !amcId) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ customerId, amcId });
    fetch("/api/amc?" + params, { signal: controller.signal, cache: "no-store" }).then(async response => {
      const data = await response.json();
      if (!response.ok) throw Error(data.error);
      if (!controller.signal.aborted) setState({ customerId, amcId, devices: data.devices });
    }).catch(error => {
      if (!controller.signal.aborted) setState({ customerId, amcId, devices: [], error: error.message });
    });
    return () => controller.abort();
  }, [customerId, amcId, revision]);
  return state?.customerId === customerId && state.amcId === amcId ? state : undefined;
}

export function useServiceDevices(customerId: string, revision = 0) {
  const [state, setState] = useState<{ customerId: string; devices: Device[]; amcs: AmcOption[]; error?: string }>();
  useEffect(() => {
    if (!customerId) return;
    const controller = new AbortController();
    fetch("/api/amc?customerId=" + encodeURIComponent(customerId), { signal: controller.signal, cache: "no-store" })
      .then(async response => {
        const data = await response.json();
        if (!response.ok) throw Error(response.status === 403 ? "Registered device access is unavailable for this user." : data.error);
        if (!controller.signal.aborted) setState({ customerId, devices: data.assets, amcs: data.amcs ?? [] });
      })
      .catch(error => {
        if (!controller.signal.aborted) setState({ customerId, devices: [], amcs: [], error: error.message });
      });
    return () => controller.abort();
  }, [customerId, revision]);
  return state?.customerId === customerId ? state : undefined;
}

export default function AmcContracts() {
  const [data, setData] = useState<{ contracts: Contract[]; customers: Customer[] }>({ contracts: [], customers: [] });
  const [invoicing,setInvoicing]=useState<Contract|null>(null);
  const [taxRate,setTaxRate]=useState("0");
  const [draft, setDraft] = useState<Contract | null>(null);
  const [devices, setDevices] = useState<(typeof newDevice)[]>([]);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const registered = useServiceDevices(draft?.customerId ?? "", revision);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/amc", { signal: controller.signal, cache: "no-store" }).then(async response => {
      const data = await response.json();
      if (!response.ok) throw Error(data.error);
      if (!controller.signal.aborted) setData(data);
    }).catch(error => { if (!controller.signal.aborted) setError(error.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [revision]);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!draft || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/amc", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...draft, newAssets: devices }) });
      const saved = await response.json();
      if (!response.ok) throw Error(saved.error);
      setDraft(null);
      setDevices([]);
      setNotice("AMC contract saved.");
      setLoading(true);
      setRevision(value => value + 1);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Unable to save AMC contract.");
    } finally { setBusy(false); }
  }

  async function invoiceContract(event: React.FormEvent) {
    event.preventDefault();
    if (!invoicing || busy) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/amc", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "annualInvoice", id: invoicing.id, revision: invoicing.revision, taxRate }) });
      const data = await response.json();
      if (!response.ok) throw Error(data.error);
      setInvoicing(null);
      setNotice("Annual AMC invoice created. Record payments in Finance → Invoices.");
      setLoading(true);
      setRevision(value => value + 1);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Unable to create AMC invoice.");
    } finally { setBusy(false); }
  }

  const today = serviceDate();
  return <section className="space-y-4">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-lg font-semibold">Previously saved AMC contracts</h2>
    </header>
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert" className="rounded bg-red-50 p-3 text-red-700">{error}</p>}
    {invoicing && <form className="space-y-3 rounded border bg-white p-4" onSubmit={invoiceContract}>
      <h3 className="font-semibold">Annual AMC invoice · {invoicing.name}</h3>
      <p>Annual fee ₹{invoicing.annualFee}</p>
      <label>Tax rate (%)<input className={field} type="number" min="0" max="100" step=".01" required value={taxRate} onChange={event=>setTaxRate(event.target.value)}/></label>
      <button className={primary} disabled={busy}>Create annual invoice</button>{" "}
      <button className={secondary} type="button" disabled={busy} onClick={()=>setInvoicing(null)}>Cancel</button>
    </form>}
    {draft && <form className="space-y-4 rounded-xl border bg-white p-4" onSubmit={save}>
      <fieldset disabled={busy} className="space-y-4">
        <legend className="font-semibold">Edit AMC contract</legend>
        <CustomerLookup required disabled={!!draft.id} value={draft.customerId}
          onChange={customerId => { setDraft({ ...draft, customerId, assetIds: [] }); setDevices([]); }}/>
        <div className="grid gap-3 md:grid-cols-2">
          <label>Contract name<input className={field} value={draft.name} required maxLength={120}
            onChange={event => setDraft({ ...draft, name: event.target.value })}/></label>
          {(["startDate", "endDate", "annualFee", "visitFee"] as const).map(key => <label key={key}>
            {({ startDate: "Coverage start", endDate: "Coverage end", annualFee: "Annual contract fee (₹)", visitFee: "Charge per service visit (₹)" })[key]}
            <input className={field} required readOnly={key==="annualFee"&&!!draft.invoiceId} type={key.endsWith("Date") ? "date" : "number"} min={key === "endDate" ? draft.startDate : key.endsWith("Fee") ? "0" : undefined}
              step={key.endsWith("Fee") ? ".01" : undefined} value={draft[key]}
              onChange={event => setDraft({ ...draft, [key]: event.target.value })}/>
          </label>)}
        </div>
        <fieldset className="flex flex-wrap gap-4">
          <legend className="mb-1 font-medium">Included in this contract</legend>
          <label><input type="checkbox" className="mr-2" checked={draft.coversLabour} onChange={event => setDraft({ ...draft, coversLabour: event.target.checked })}/>Labour</label>
          <label><input type="checkbox" className="mr-2" checked={draft.coversParts} onChange={event => setDraft({ ...draft, coversParts: event.target.checked })}/>Spare parts</label>
        </fieldset>
        {draft.customerId && <fieldset className="space-y-2 rounded border p-3">
          <legend className="px-1 font-medium">Covered devices</legend>
          {registered?.error && <p role="alert">{registered.error}</p>}
          {!registered && <p role="status">Loading devices…</p>}
          {registered?.devices.map(device => <label key={device.id} className="block">
            <input type="checkbox" className="mr-2" disabled={!device.serialNumber && !draft.assetIds.includes(device.id)} checked={draft.assetIds.includes(device.id)}
              onChange={event => setDraft({ ...draft, assetIds: event.target.checked ? [...draft.assetIds, device.id] : draft.assetIds.filter(id => id !== device.id) })}/>
            {device.brand} {device.model} · {device.serialNumber || "Serial number required"}
          </label>)}
          {devices.map((device, index) => <div key={index} className="grid items-end gap-2 rounded border p-2 sm:grid-cols-4">
            {(["brand", "model", "serialNumber"] as const).map(key => <label key={key}>
              {({ brand: "Brand", model: "Model", serialNumber: "Serial number" })[key]}
              <input className={field} maxLength={150} required={key !== "model"} value={device[key]}
                onChange={event => setDevices(previous => previous.map((row, position) => position === index ? { ...row, [key]: event.target.value } : row))}/>
            </label>)}
            <button className={secondary} type="button" onClick={() => setDevices(previous => previous.filter((_, position) => position !== index))}>Remove new device</button>
          </div>)}
          <button className={secondary} type="button" onClick={() => setDevices(previous => [...previous, { ...newDevice }])}>Add a new device</button>
        </fieldset>}
        <div className="flex gap-2">
          <button className={primary} disabled={!draft.customerId || !(draft.assetIds.length || devices.length)}>Save AMC contract</button>
          <button className={secondary} type="button" onClick={() => { setDraft(null); setDevices([]); setError(""); }}>Cancel</button>
        </div>
      </fieldset>
    </form>}
    <SalesTable headers={["Contract", "Customer", "Coverage dates", "Devices", "Annual fee", "Status", "Actions"]} busy={loading} empty={!data.contracts.length}
      emptyMessage="No AMC contracts have been registered here.">
      {data.contracts.map(item => <tr key={item.id}>
        <td>{item.name}</td><td>{data.customers.find(customer => customer.id === item.customerId)?.name ?? "Customer unavailable"}</td>
        <td>{item.startDate} to {item.endDate}</td><td>{item.assetIds.length}</td><td>₹{item.annualFee}</td>
        <td>{today < item.startDate ? "Scheduled" : today > item.endDate ? "Expired" : "Active"}</td>
        <td className="space-y-2">
          <button type="button" className="block text-indigo-700" disabled={busy} onClick={() => { setInvoicing(null); setDraft(item); setDevices([]); setNotice(""); }}>View / edit</button>
          {item.invoiceId ? <a className="block text-indigo-700" href={"/invoice/"+encodeURIComponent(item.invoiceId)} target="_blank" rel="noopener noreferrer">Annual invoice</a>
            : Number(item.annualFee)>0&&<button className="block text-indigo-700" type="button" disabled={busy}
              onClick={()=>{setDraft(null);setInvoicing(item);setTaxRate("0");setNotice("");}}>Invoice annual fee</button>}
        </td>
      </tr>)}
    </SalesTable>
  </section>;
}
