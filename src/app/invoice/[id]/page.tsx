import { amcInvoicePrefix } from "@/lib/amc-records";
import Image from "next/image";
import {cookies} from "next/headers";
import {notFound} from "next/navigation";
import {validSession} from "@/lib/session";
import {prisma} from "@/lib/prisma";
import PrintButton from "@/components/print-invoice";

export const dynamic="force-dynamic";

export default async function InvoicePage({params}:{params:{id:string}}){
  if(!await validSession(cookies().get("anu_session")?.value))notFound();
  const [i,b,g,amc]=await Promise.all([
    prisma.invoice.findUnique({where:{id:params.id},include:{customer:true,payments:true,order:{include:{items:{include:{product:true}}}}}}),
    prisma.business.findUnique({where:{slug:"anu-computers"}}),
    prisma.businessSetting.findUnique({where:{key:"gst.invoice."+params.id}}),
    prisma.businessSetting.findUnique({where:{key:amcInvoicePrefix+params.id}}),
  ]);
  if(!i)notFound();
  const contract=amc?.value as {name:string;startDate:string;endDate:string}|undefined;
  const gst=g?.value as Record<string,string>|undefined;
  const money=(v:unknown)=>Number(v).toLocaleString("en-IN",{minimumFractionDigits:2,maximumFractionDigits:2});
  const paid=i.payments.reduce((n,p)=>n+Number(p.amount),0);

  return <main className="mx-auto max-w-4xl bg-white p-8 text-slate-900">
    <style>{'@media print { .no-print {display:none!important;} @page {size:A4;margin:12mm;} }'}</style>
    <PrintButton/>
    <header className="border-b-2 border-[#00535b] pb-4">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-4">
        <Image src="/anu-computers-logo.png" alt="Anu Computers" width={180} height={76} priority className="h-16 w-40 object-contain"/>
        <div className="text-right">
          <h1 className="text-3xl font-bold">{b?.name||"Anu Computers"}</h1>
          <h2 className="text-xl">{gst?"GST invoice (review required)":"Invoice"}</h2>
        </div>
      </div>
      <p>{i.number} · {i.createdAt.toLocaleDateString("en-IN",{timeZone:"Asia/Kolkata"})}</p>
      {gst&&<p>Supplier GSTIN: {gst.supplierGstin}</p>}
    </header>
    <section className="py-4">
      <b>Bill to: {i.customer.name}</b>
      <p>{i.customer.address}</p>
      <p>{i.customer.phone}</p>
      {gst&&<p>GSTIN: {gst.customerGstin||"Unregistered"} · Place of supply: {gst.place}</p>}
    </section>
    <table className="w-full text-left text-sm">
      <thead><tr className="border-b"><th>Item</th><th>Qty</th><th>Unit price (INR)</th><th>Amount (INR)</th></tr></thead>
      <tbody>
        {i.order?.items.map(p=><tr className="border-b" key={p.id}><td className="py-3">{p.product.name}</td><td>{p.qty}</td><td>{money(p.unitPrice)}</td><td>{money(Number(p.unitPrice)*p.qty)}</td></tr>)}
        {!i.order&&<tr><td>{contract ? `AMC annual fee · ${contract.name} (${contract.startDate} to ${contract.endDate})` : "Service charges"}</td><td>1</td><td>{money(i.subtotal)}</td><td>{money(i.subtotal)}</td></tr>}
      </tbody>
    </table>
    <section className="ml-auto mt-6 max-w-sm space-y-2">
      {[["Subtotal",i.subtotal],["Discount",i.discount],...(gst?[["CGST",gst.cgst],["SGST",gst.sgst],["IGST",gst.igst]]:[["Tax",i.tax]]),["Total",i.total],["Paid",paid],["Balance",Number(i.total)-paid]].map(([k,v])=><div key={String(k)} className="flex justify-between border-b py-1"><span>{String(k)}</span><b>₹{money(v)}</b></div>)}
    </section>
    <p className="mt-8 text-sm">Thank you for your business.</p>
    {gst&&<p className="text-xs">GST document preview: HSN/SAC and statutory particulars require verification before issuance.</p>}
  </main>;
}
