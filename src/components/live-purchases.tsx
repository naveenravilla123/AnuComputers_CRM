"use client";
import { EditRecordFieldsButton } from "./record-page";
import { Pencil } from "lucide-react";
import {OpenRecordPage} from "./record-page";
import {NewRecordFields,useNewRecordFields} from "./new-asset-fields";
import {useEffect,useState} from "react";
import {useStaffAccess} from "./staff-access-context";
type Supplier={id:string;name:string;phone:string|null;email:string|null;gstin:string|null};
type Item={productId:string;qty:number;cost:string};
type Data={suppliers:Supplier[];products:{id:string;name:string;sku:string;cost:string}[];branches:{id:string;name:string}[];orders:{id:string;number:string;status:string;total:string;supplier:Supplier;items:{id:string;productId:string;qty:number;cost:string;product:{name:string}}[]}[]};
const empty={id:"",name:"",phone:"",email:"",gstin:""};
const newItem=()=>({productId:"",qty:1,cost:"0"});
const input="w-full rounded-xl border border-slate-200 bg-white p-3 text-sm";
const btn="rounded-xl bg-[#6256dc] px-4 py-3 text-sm font-semibold text-white disabled:opacity-50";
export default function LivePurchases({mode}:{mode:string}){
const access=useStaffAccess();
const canCreateSupplier=access.can("Supplier","CREATE")&&["name","phone","email","gstin"].every(key=>access.canEdit("Supplier",key));
const canEditSupplier=access.can("Supplier","EDIT")&&["name","phone","email","gstin"].every(key=>access.canEdit("Supplier",key));
const canCreateOrder=access.can("PurchaseOrder","CREATE")&&["number","supplierId","status","total"].every(key=>access.canEdit("PurchaseOrder",key));
const canEditOrder=access.can("PurchaseOrder","EDIT")&&access.canEdit("PurchaseOrder","status");
const canReceive=canEditOrder&&access.can("Stock","EDIT")&&access.canEdit("Stock","qty")&&access.can("Branch","READ");
const [formOpen,setFormOpen]=useState(false);
const [data,setData]=useState<Data>({suppliers:[],products:[],branches:[],orders:[]}),[search,setSearch]=useState(""),[status,setStatus]=useState(""),[supplier,setSupplier]=useState(empty),[supplierId,setSupplierId]=useState(""),[items,setItems]=useState<Item[]>([newItem()]),[branch,setBranch]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState(""),[revision,setRevision]=useState(0);
const supplierFields=useNewRecordFields("Supplier"),orderFields=useNewRecordFields("PurchaseOrder"),stockFields=useNewRecordFields("Stock");
useEffect(()=>{const c=new AbortController();setBusy(true);fetch("/api/purchases",{signal:c.signal}).then(async r=>{const x=await r.json();if(!r.ok)throw new Error(x.error);setData(x)}).catch(e=>{if(!c.signal.aborted)setError(e.message)}).finally(()=>{if(!c.signal.aborted)setBusy(false)});return()=>c.abort()},[revision]);
async function submit(body:object){if(busy)return;setBusy(true);setError("");try{const r=await fetch("/api/purchases",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});const x=await r.json();if(!r.ok)throw new Error(x.error);setFormOpen(false);setSupplier(empty);setItems([newItem()]);setRevision(v=>v+1)}catch(e){setError(e instanceof Error?e.message:"Operation failed")}finally{setBusy(false)}}
function editItem(index:number,patch:Partial<Item>){setItems(old=>old.map((v,i)=>i===index?{...v,...patch}:v))}
return <section className="space-y-5">
  {error&&<p role="alert" className="rounded-xl bg-red-50 p-3 text-red-700">{error}</p>}
  {mode==="Suppliers"?<>
    {canCreateSupplier&&<button type="button" className={btn} onClick={()=>{setSupplier(empty);setFormOpen(true)}}>New supplier</button>}
    {formOpen&&(supplier.id?canEditSupplier:canCreateSupplier)&&<form className="space-y-4 rounded-2xl border bg-white p-5" onSubmit={e=>{e.preventDefault();submit({action:"supplier",...supplier,customValues:supplierFields.values})}}>
      <h2 className="text-lg font-bold">{supplier.id?"Edit supplier":"Register supplier"}</h2>
      <div className="grid gap-3 md:grid-cols-2">{(["name","phone","email","gstin"] as const).map(k=><label key={k} className="text-sm font-semibold capitalize">{k}<input className={input} required={k==="name"} type={k==="email"?"email":"text"} value={supplier[k]} onChange={e=>setSupplier({...supplier,[k]:e.target.value})}/></label>)}</div>
      <NewRecordFields state={supplierFields}/>
      <button disabled={busy||!supplierFields.fields} className={btn}>Save supplier</button>
      <button type="button" onClick={()=>{setSupplier(empty);setFormOpen(false)}}>Cancel</button>
    </form>}
    <input aria-label="Search suppliers" className={input} placeholder="Search name, phone or GSTIN" value={search} onChange={e=>setSearch(e.target.value)}/>
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{data.suppliers.filter(s=>[s.name,s.phone,s.email,s.gstin].join(" ").toLowerCase().includes(search.toLowerCase())).map(s=><article key={s.id} className="rounded-2xl border bg-white p-5"><h3 className="font-bold">{s.name}</h3><OpenRecordPage entity="Supplier" id={s.id}/><p className="mt-2 text-sm">{s.phone||"No phone"} · {s.email||"No email"}</p><p className="mt-2 text-sm text-slate-500">GSTIN: {s.gstin||"—"}</p>{canEditSupplier&&<button className="mt-4 text-indigo-700" aria-label={`Edit ${s.name}`} title="Edit supplier" type="button" onClick={()=>{setSupplier({id:s.id,name:s.name,phone:s.phone||"",email:s.email||"",gstin:s.gstin||""});setFormOpen(true)}}><Pencil size={16} aria-hidden="true"/></button>}</article>)}</div>
  </>:<>
    {canCreateOrder&&<button type="button" className={btn} onClick={()=>setFormOpen(true)}>New purchase order</button>}
    {formOpen&&canCreateOrder&&<form className="space-y-4 rounded-2xl border bg-white p-5" onSubmit={e=>{e.preventDefault();submit({action:"create",supplierId,items,customValues:orderFields.values})}}>
      <h2 className="text-lg font-bold">Create purchase order</h2>
      <select required className={input} value={supplierId} onChange={e=>setSupplierId(e.target.value)}><option value="">Select supplier</option>{data.suppliers.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select>
      {items.map((item,i)=><div key={i} className="grid gap-2 sm:grid-cols-4"><label className="text-xs">Product<select required className={input} value={item.productId} onChange={e=>editItem(i,{productId:e.target.value,cost:String(data.products.find(p=>p.id===e.target.value)?.cost||0)})}><option value="">Select product</option>{data.products.map(p=><option key={p.id} value={p.id}>{p.name} ({p.sku})</option>)}</select></label><label className="text-xs">Quantity<input required type="number" min="1" step="1" className={input} value={item.qty} onChange={e=>editItem(i,{qty:Number(e.target.value)})}/></label><label className="text-xs">Unit cost (₹)<input required type="number" min="0" step=".01" className={input} value={item.cost} onChange={e=>editItem(i,{cost:e.target.value})}/></label><button type="button" disabled={items.length===1} className="text-red-600" onClick={()=>setItems(old=>old.filter((_,j)=>j!==i))}>Remove</button></div>)}
      <button type="button" disabled={items.length>=100} className="text-indigo-700" onClick={()=>setItems(old=>[...old,newItem()])}>+ Add item</button>
      <p className="font-bold">Total: ₹{items.reduce((n,i)=>n+i.qty*Number(i.cost),0).toLocaleString("en-IN")}</p>
      <NewRecordFields state={orderFields}/>
      <button disabled={busy||!orderFields.fields} className={btn}>Save draft order</button>
      <button type="button" className="ml-2" onClick={()=>setFormOpen(false)}>Cancel</button>
    </form>}
    <div className="rounded-2xl border bg-white p-5"><h2 className="font-bold">Purchase orders</h2>
      {canReceive&&<>
      <label className="my-4 block text-sm">Receiving branch<select className={input} value={branch} onChange={e=>setBranch(e.target.value)}><option value="">Select receiving branch</option>{data.branches.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
      <NewRecordFields state={stockFields}/>
      </>}
      <div className="mb-3 flex flex-wrap gap-2"><input aria-label="Search purchase orders" className="min-w-0 flex-1 rounded-lg border p-2" placeholder="Search order or supplier" value={search} onChange={e=>setSearch(e.target.value)}/><select aria-label="Purchase status" className="rounded-lg border p-2" value={status} onChange={e=>setStatus(e.target.value)}><option value="">All statuses</option>{Array.from(new Set(data.orders.map(o=>o.status))).map(s=><option key={s}>{s}</option>)}</select></div>
      {data.orders.filter(o=>(!status||o.status===status)&&[o.number,o.supplier.name,...o.items.map(i=>i.product.name)].join(" ").toLowerCase().includes(search.toLowerCase())).map(o=><article key={o.id} className="space-y-2 border-t py-4"><div className="flex flex-wrap justify-between gap-2"><p className="font-bold break-all"><OpenRecordPage entity="PurchaseOrder" id={o.id}>{o.number}</OpenRecordPage><EditRecordFieldsButton entity="PurchaseOrder" id={o.id} label={o.number}/></p><span className="text-sm font-semibold">{o.status}</span></div><p>{o.supplier.name} · ₹{Number(o.total).toLocaleString("en-IN")}</p>{o.items.map(i=><p key={i.id} className="text-sm text-slate-500">{i.product.name} × {i.qty} @ ₹{i.cost}</p>)}{o.status==="DRAFT"&&(canReceive||canEditOrder)&&<div className="flex flex-wrap gap-3">{canReceive&&<button className={btn} disabled={busy||!branch||!stockFields.fields} onClick={()=>{if(confirm("Receive all items into selected branch?"))submit({action:"receive",id:o.id,branchId:branch,stockCustomValues:Object.fromEntries(o.items.map(i=>[i.productId,stockFields.values]))})}}>Receive goods</button>}{canEditOrder&&<button disabled={busy} className="text-red-600" onClick={()=>{if(confirm("Cancel this order?"))submit({action:"cancel",id:o.id})}}>Cancel order</button>}</div>}</article>)}
      {!data.orders.length&&<p className="p-5 text-slate-500">{busy?"Loading…":"No purchase orders yet."}</p>}
    </div>
  </>}
</section>
}
