"use client";
import {useStaffAccess} from "./staff-access-context";
import type { ServiceApproval } from "@/lib/service-approval";
import {navigateModule,useCrmUrl} from "@/lib/crm-navigation";
import AmcContracts,{useAmcDevices,useServiceDevices} from "./amc-contracts";
import {isFullyCovered,nextCaseStep,serviceStage,serviceStages,type Coverage} from "@/lib/amc-policy";
import {serviceCaseRequirements} from "@/lib/standard-field-overrides";
import CustomerLookup from "./customer-lookup";
import {useNewRecordFields,NewRecordFields} from "./new-asset-fields";
import {OpenRecordPage} from "./record-page";
import {useEffect,useState} from "react";
import {SalesTable,SalesFilters,statusLabel} from "./sales-table";
import RepairHistory from "./repair-history";
type Job={id:string;status:string;diagnosis:string|null;notes:string|null;laborCost:string;technicianId:string|null;technician:{name:string}|null;parts:{id:string;qty:number;cost:string;product:{name:string}}[]};
type Repair={id:string;service?:Job|null;device?:Repair["asset"];approval?:ServiceApproval|null;canApprove?:boolean;amcCovered?:boolean;coverage?:Coverage|null;issue:string;status:string;priority:string;estimate:string|null;customer:{name:string;phone:string};asset:{id:string;brand:string;model:string;serialNumber:string;condition:string;receivedAccessories:string}|null;jobs:Job[];invoices:{id:string;number:string}[]};
type Data={canManageAmc?:boolean;canSelectAmc?:boolean;approverOptions?:{id:string;name:string}[];defaultApprover?:string;customers:{id:string;name:string;phone:string}[];cases:Repair[];technicians:{id:string;name:string}[];products:{id:string;name:string;sku:string;price:string}[];branches:{id:string;name:string}[]};
const field="w-full rounded-xl border bg-white p-3 text-sm",btn="rounded-xl bg-[#00535b] px-4 py-2 text-white disabled:opacity-50";
const blank={serviceType:"LAB",customerId:"",amcId:"",amcDeviceId:"",brand:"",serialNumber:"",issue:"",priority:"",estimate:""};
export default function LiveRepairs({initialIntake=false}:{initialIntake?:boolean}){const [data,setData]=useState<Data>({customers:[],cases:[],technicians:[],products:[],branches:[]}),[form,setForm]=useState(blank),[selected,setSelected]=useState(""),[details,setDetails]=useState({diagnosis:"",laborCost:"0",estimate:"0",technicianId:""}),[productId,setProduct]=useState(""),[branchId,setBranch]=useState(""),[qty,setQty]=useState("1"),[taxRate,setTax]=useState("0"),[requestId,setRequest]=useState(""),[query,setQuery]=useState(""),[error,setError]=useState(""),[busy,setBusy]=useState(false),[revision,setRevision]=useState(0);
const caseFields=useNewRecordFields("ServiceCase");
const required=serviceCaseRequirements(caseFields.standardOverrides);
const label=(key:string,fallback:string)=>caseFields.standardOverrides[key]?.label??fallback;
const staffAccess=useStaffAccess();
const canGenerateInvoice=staffAccess.can("Invoice","CREATE")&&
 ["number","customerId","caseId","subtotal","tax","discount","total","status"].every(field=>staffAccess.canEdit("Invoice",field));
const [followUp,setFollowUp]=useState("");
const [approvalSetup,setApprovalSetup]=useState(false),[approverId,setApproverId]=useState("");
const [consentChannel,setConsentChannel]=useState("");
const [myApprovals,setMyApprovals]=useState(false);
const showAmc=useCrmUrl().get("serviceView")==="amc";
const [caseEdit,setCaseEdit]=useState<{issue:string;priority:string}|null>(null);
const registered=useServiceDevices(form.customerId,revision);
const selectedAmc=registered?.amcs.find(amc=>amc.id===form.amcId);
const linkedDevices=useAmcDevices(form.customerId,form.amcId,revision);
const selectedAmcDevice=linkedDevices?.devices.find(device=>device.id===form.amcDeviceId);
const intakeCoverage=selectedAmc?.coverage;
useEffect(()=>{setRequest(crypto.randomUUID())},[]);
useEffect(()=>{const c=new AbortController();setBusy(true);fetch("/api/repairs",{signal:c.signal}).then(async r=>{const x=await r.json();if(!r.ok)throw new Error(x.error);setData({...x,cases:x.cases.map((item:Repair)=>({...item,asset:item.device??item.asset,jobs:item.service?[item.service]:item.jobs}))})}).catch(e=>{if(!c.signal.aborted)setError(e.message)}).finally(()=>{if(!c.signal.aborted)setBusy(false)});return()=>c.abort()},[revision]);
async function submit(body:Record<string,unknown>){if(busy)return;setBusy(true);setError("");try{const payload=body.action==="create"?{...body,caseCustomValues:caseFields.values}:body;const r=await fetch("/api/repairs",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});const x=await r.json();if(!r.ok)throw new Error(x.error);if(body.action==="create"){setForm(blank);caseFields.setValues({});setIntake(false);setDetails({diagnosis:"",laborCost:"0",estimate:intakeCoverage?.visitFee??"0",technicianId:""});setSelected(x.id)}if(body.action==="editCase")setCaseEdit(null);if(body.action==="part"){setRequest(crypto.randomUUID());setQty("1")}setRevision(v=>v+1);return true}catch(e){setError(e instanceof Error?e.message:"Operation failed");return false}finally{setBusy(false)}}
function choose(c:Repair){setFollowUp("");setConsentChannel("");setCaseEdit(null);setSelected(c.id);setIntake(false);setProduct("");setBranch("");setQty("1");setRequest(crypto.randomUUID());const j=c.jobs[0];setDetails({diagnosis:j?.diagnosis||"",laborCost:String(j?.laborCost||0),estimate:String(c.estimate??c.coverage?.visitFee??0),technicianId:j?.technicianId||""})}
const [filter,setFilter]=useState(""),[intake,setIntake]=useState(initialIntake);
const visible=data.cases.filter(c=>(!myApprovals||c.canApprove)&&(!filter||serviceStage(c.status)===filter)&&[c.customer.name,c.customer.phone,c.issue,c.status,c.asset?.serialNumber,c.asset?.brand,c.asset?.model,c.jobs[0]?.technician?.name].join(" ").toLowerCase().includes(query.toLowerCase()));
const c=data.cases.find(c=>c.id===selected),job=c?.jobs[0];
const coveredOnly=isFullyCovered(c?.coverage);
const nextStep=c?nextCaseStep(c.status,coveredOnly):null;
const estimateEditable=!!c&&["RECEIVED","DIAGNOSIS"].includes(c.status);
const visitFee=Number(c?.coverage?.visitFee??0);
const otherLabour=c?.jobs.slice(1).reduce((sum,item)=>sum+Math.round(Number(item.laborCost)*100),0)??0;
const billableLabour=c?.coverage?.coversLabour?0:(Math.round(Number(details.laborCost)*100)+otherLabour)/100;
const proposedParts=c?.approval?.parts??[];
const partsCharge=c?.coverage?.coversParts?0:
 [...proposedParts.map(part=>({rate:part.unitPrice,qty:part.qty})),
  ...(c?.jobs.flatMap(item=>item.parts.map(part=>({rate:part.cost,qty:part.qty})))??[])]
 .reduce((sum,part)=>sum+Math.round(Number(part.rate)*100)*part.qty,0);
const estimateFloor=(labour:number)=>((Math.round(visitFee*100)+Math.round(labour*100)+partsCharge)/100).toFixed(2);
const minimumEstimate=estimateFloor(billableLabour);
function changeLabour(laborCost:string){
 setDetails(previous=>{
  if(c?.coverage?.coversLabour)return {...previous,laborCost};
  const nextMinimum=estimateFloor((Math.round(Number(laborCost)*100)+otherLabour)/100);
  const estimate=Number(previous.estimate)<=Number(minimumEstimate)||Number(previous.estimate)<Number(nextMinimum)
   ?nextMinimum:previous.estimate;
  return {...previous,laborCost,estimate};
 });
}
const billable=c?.jobs.reduce((total,item)=>total+(c.coverage?.coversLabour?0:Number(item.laborCost))+
 (c.coverage?.coversParts?0:item.parts.reduce((sum,part)=>sum+Number(part.cost)*part.qty,0)),Number(c.coverage?.visitFee??0))??0;
if(showAmc&&data.canManageAmc)return <section className="space-y-4"><button type="button" className="rounded border px-3 py-2" onClick={()=>{navigateModule("Service Cases");setRevision(value=>value+1)}}>← Service Cases</button><AmcContracts/></section>;
return <section className="space-y-5">{error&&<p role="alert" className="rounded-xl bg-red-50 p-3 text-red-700">{error}</p>}{!c&&<div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-lg font-semibold">Service Cases</h2><p className="text-sm text-slate-500">Track devices and repair progress</p></div>{<div className="flex flex-wrap gap-2">{data.canManageAmc&&<button type="button" className="rounded border px-3 py-2" onClick={()=>navigateModule("custom:amc__c")}>AMC</button>}
{data.approverOptions&&<button type="button" className="rounded border px-3 py-2" onClick={()=>{setApproverId(data.defaultApprover??"");setApprovalSetup(value=>!value)}}>Approval setup</button>}
<button type="button" className="rounded border px-3 py-2" aria-pressed={myApprovals} onClick={()=>{setFilter("");setQuery("");setMyApprovals(value=>!value)}}>My approvals</button><button className={btn} onClick={()=>setIntake(v=>!v)}>{intake?"Close form":"New service case"}</button></div>}</div>}{!c&&approvalSetup&&data.approverOptions&&<form className="space-y-3 rounded border bg-white p-4" onSubmit={async event=>{
 event.preventDefault();if(await submit({action:"approvalSetup",approverId}))setApprovalSetup(false);
}}>
 <label className="block text-sm">Default Service Approver<select className={field} required value={approverId} onChange={event=>setApproverId(event.target.value)}>
 <option value="">Select a CRM user</option>{data.approverOptions.map(user=><option key={user.id} value={user.id}>{user.name}</option>)}</select></label>
 <p className="text-sm text-slate-600">This user receives new estimate requests in My approvals.</p>
 <button className={btn} disabled={busy}>Save approver</button>
</form>}{!c&&intake&&<form className="space-y-4 rounded-2xl border bg-white p-5" onSubmit={event=>{event.preventDefault();submit({action:"create",...form})}}>
<h2 className="font-semibold">New service case</h2>
<CustomerLookup required label={label("customerId","Customer")} value={form.customerId} onChange={customerId=>setForm(previous=>({...blank,customerId,
 serviceType:previous.serviceType,issue:previous.issue,priority:previous.priority,estimate:previous.estimate}))}/>
<label className="block text-sm">Service type<select className={field} value={form.serviceType}
 onChange={event=>setForm({...form,serviceType:event.target.value,amcId:"",amcDeviceId:"",brand:"",serialNumber:""})}>
 <option value="LAB">Lab Service · Pay per repair</option>
 {data.canSelectAmc&&<option value="AMC">AMC Service · Use the customer’s plan</option>}
</select></label>
{form.serviceType==="AMC"&&form.customerId&&<>
<label className="block text-sm">AMC plan<select className={field} required value={form.amcId}
 onChange={event=>setForm({...form,amcId:event.target.value,amcDeviceId:""})}>
 <option value="">{registered?"Select an active AMC":"Loading AMC plans…"}</option>
 {registered?.amcs.map(amc=><option key={amc.id} value={amc.id} disabled={!amc.coverage}>
  {amc.name}{amc.status==="Active"?"":" · "+amc.status}
 </option>)}
</select></label>
<a href="/?module=custom%3Aamc__c" target="_blank" rel="noopener noreferrer" className="text-sm text-indigo-700">Open AMC setup to add a plan or device</a>
{registered?.error&&<p role="alert">{registered.error}</p>}
{form.amcId&&<label className="block text-sm">{label("assetId","Device")}<select className={field} required value={form.amcDeviceId}
 onChange={event=>setForm({...form,amcDeviceId:event.target.value})}>
 <option value="">{linkedDevices?"Select a linked device":"Loading devices…"}</option>
 {linkedDevices?.devices.map(device=><option key={device.id} value={device.id} disabled={!device.serialNumber}>
  {device.name} · {device.serialNumber||"Serial number required"}
 </option>)}
</select></label>}
{linkedDevices?.error&&<p role="alert">{linkedDevices.error}</p>}
{intakeCoverage&&<p className="rounded border p-3 text-sm">Visit fee ₹{intakeCoverage.visitFee} ·
 {intakeCoverage.coversLabour?" Labour included":" Labour billable"} · {intakeCoverage.coversParts?" Parts included":" Parts billable"}</p>}
</>}
{form.serviceType==="LAB"&&<div className="grid gap-3 sm:grid-cols-2">
<label className="text-sm">{label("assetId","Device name or model")}<input className={field} required value={form.brand} maxLength={150}
 onChange={event=>setForm({...form,brand:event.target.value})}/></label>
<label className="text-sm">Serial number (optional)<input className={field} value={form.serialNumber} maxLength={150}
 onChange={event=>setForm({...form,serialNumber:event.target.value})}/></label>
</div>}
<label className="block text-sm">{label("issue","Reported issue")}<textarea required={required.issue} className={field} maxLength={2000} value={form.issue}
 onChange={event=>setForm({...form,issue:event.target.value})}/></label>
{required.priority&&<label className="block text-sm">{label("priority","Priority")}<select className={field} required value={form.priority}
 onChange={event=>setForm({...form,priority:event.target.value})}><option value="">Select priority</option>
 {["NORMAL","HIGH","URGENT"].map(priority=><option key={priority}>{priority}</option>)}</select></label>}
{required.estimate&&<label className="block text-sm">{label("estimate","Estimate")} (₹)<input className={field} required type="number" min="0" step=".01"
 value={form.estimate} onChange={event=>setForm({...form,estimate:event.target.value})}/></label>}
<NewRecordFields state={caseFields}/>
<button disabled={busy||!form.customerId||!caseFields.fields||form.serviceType==="AMC"&&(!selectedAmc?.coverage||!selectedAmcDevice?.serialNumber)} className={btn}>Create service case</button>
</form>}{!c&&<><div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{serviceStages.map(({label:s})=><button key={s} onClick={()=>setFilter(v=>v===s?"":s)} className={"rounded-lg border bg-white p-3 text-left "+(filter===s?"ring-2 ring-indigo-500":"")}><p className="text-xs text-slate-500">{s}</p><p className="text-xl font-semibold">{data.cases.filter(c=>serviceStage(c.status)===s).length}</p></button>)}</div><SalesFilters query={query} onQuery={setQuery} status={filter} onStatus={setFilter} statuses={serviceStages.map(stage=>stage.label)}/><SalesTable headers={["Device / issue","Customer","Coverage","Technician","Stage","Priority","Action"]} busy={busy} empty={!visible.length}>{visible.map(r=><tr key={r.id}><td><p className="font-semibold">{r.coverage?.deviceLabel||[r.asset?.brand,r.asset?.model].filter(Boolean).join(" ")}</p><p className="text-xs text-slate-500">{r.issue} · {r.asset?.serialNumber||"No serial"}</p></td><td>{r.customer.name}<p className="text-xs text-slate-500">{r.customer.phone}</p></td><td>{r.amcCovered?"AMC Service":"Lab Service"}</td><td>{r.jobs[0]?.technician?.name||"Unassigned"}</td><td><span className={"rounded px-2 py-1 text-xs "+(r.status==="READY_FOR_PICKUP"?"bg-emerald-50 text-emerald-700":r.status==="AWAITING_APPROVAL"?"bg-amber-50 text-amber-800":"bg-slate-100 text-slate-700")}>{serviceStage(r.status)}</span></td><td>{statusLabel(r.priority)}</td><td><button className="font-medium text-indigo-700" onClick={()=>choose(r)}>Open case</button></td></tr>)}</SalesTable></>}{c&&!job&&<section className="space-y-2 rounded border bg-white p-4"><p role="status">This older case needs service details before it can continue.</p>
{data.canManageAmc&&!["DELIVERED","CLOSED","COMPLETED","CANCELLED"].includes(c.status)&&<button type="button" className={btn} disabled={busy}
onClick={()=>submit({action:"prepareCase",id:c.id})}>Prepare case</button>} <button type="button" className="text-indigo-700" onClick={()=>setSelected("")}>Back to list</button></section>}{c&&job&&<article className="space-y-4 rounded-2xl border bg-white p-5"><header className="sticky top-0 z-10 space-y-2 border-b bg-white pb-4"><button className="text-sm text-indigo-700" onClick={()=>setSelected("")}>← Back to Service Cases</button><div className="flex flex-wrap items-center justify-between gap-3">
<div><h2 className="text-xl font-semibold">{c.issue||"Service case"}</h2><p className="text-sm text-slate-500">{serviceStage(c.status)} · {c.amcCovered?"AMC Service":"Lab Service"}</p></div>
{nextStep&&(c.status!=="AWAITING_APPROVAL"||c.canApprove)&&<button type="button" disabled={busy||c.status==="AWAITING_APPROVAL"&&!consentChannel} className={btn} onClick={()=>{
 const approve=c.status==="AWAITING_APPROVAL";
 const complete=nextStep.status==="READY_FOR_PICKUP";
 if(approve&&!confirm("Has the customer approved the saved estimate?"))return;
 if(complete&&!confirm("Is the service complete and the device checked?"))return;
 if(nextStep.status==="DELIVERED"&&!confirm("Has the device been handed back to the customer?"))return;
 submit({action:"advance",id:c.id,jobId:job.id,simple:true,confirmApproval:approve,consentChannel,confirmComplete:complete});
}}>{nextStep.label}</button>}</div>
</header>
{c.status==="AWAITING_APPROVAL"&&<section className="space-y-2 rounded border p-3">
 <p>{c.approval?.request?`Estimate ₹${c.approval.request.estimate} is awaiting ${c.approval.request.approverName||"the designated approver"}.`:"Return this older case to estimation and submit it to the configured approver."}</p>
 {c.canApprove&&<label className="block text-sm">Customer approved via<select className={field} value={consentChannel} onChange={event=>setConsentChannel(event.target.value)}>
 <option value="">Select approval channel</option>{["Phone","WhatsApp","Email","In person"].map(channel=><option key={channel}>{channel}</option>)}</select></label>}
</section>}
{!coveredOnly&&!c.invoices.length&&["AWAITING_APPROVAL","APPROVED","REPAIR"].includes(c.status)&&
 <button type="button" className="rounded border px-3 py-2" disabled={busy} onClick={()=>{if(confirm("Return this case to estimation for a new approval?"))submit({action:"reviseEstimate",id:c.id,jobId:job.id});}}>Revise estimate</button>}
{!["DELIVERED","CLOSED","CANCELLED","COMPLETED"].includes(c.status)&&!caseEdit&&
<button className="rounded border px-3 py-2" type="button" onClick={()=>setCaseEdit({issue:c.issue,priority:c.priority})}>Edit case details</button>}
{caseEdit&&<form className="space-y-2 rounded border p-3" onSubmit={event=>{event.preventDefault();submit({action:"editCase",id:c.id,...caseEdit})}}>
<label>{label("issue","Reported issue")}<textarea className={field} required={required.issue} maxLength={2000} value={caseEdit.issue} onChange={event=>setCaseEdit({...caseEdit,issue:event.target.value})}/></label>
<label>{label("priority","Priority")}<select className={field} value={caseEdit.priority} onChange={event=>setCaseEdit({...caseEdit,priority:event.target.value})}>
{["NORMAL","HIGH","URGENT"].map(p=><option key={p}>{p}</option>)}</select></label>
<button disabled={busy} className={btn}>Save case details</button> <button type="button" onClick={()=>setCaseEdit(null)}>Cancel</button>
</form>}
<div className="grid gap-3 sm:grid-cols-2"><section className="rounded-lg border p-4"><h3 className="font-semibold">{label("customerId","Customer")}</h3><p>{c.customer.name}</p><p>{c.customer.phone}</p><p className="mt-2 text-sm">Technician: {job.technician?.name||"Unassigned"}</p></section><section className="rounded-lg border p-4"><h3 className="font-semibold">Device details</h3><p>Serial number: {c.asset?.serialNumber||"—"}</p><p>Condition: {c.asset?.condition||"—"}</p><p>Accessories: {c.asset?.receivedAccessories||"—"}</p><p>Reported issue: {c.issue}</p></section></div><section className="rounded border p-3">
<h3 className="font-semibold">{c.amcCovered?"AMC coverage":"Lab Service · Pay per repair"}</h3>
{data.canManageAmc&&c.coverage?.source==="amcObject"&&<div className="flex flex-wrap gap-3">
 <OpenRecordPage entity="custom:amc__c" id={c.coverage.contractId}>Open AMC</OpenRecordPage>
 {c.coverage.deviceId&&<OpenRecordPage entity="custom:device__c" id={c.coverage.deviceId}>Open AMC Device</OpenRecordPage>}
</div>}
{c.coverage&&<p>{c.coverage.contractName} · {c.coverage.coversLabour?"Labour included":"Labour billable"} · {c.coverage.coversParts?"Parts included":"Parts billable"} · Visit fee ₹{c.coverage.visitFee}</p>}
{(!c.amcCovered||c.coverage)&&<p className="mt-1">Current billable subtotal ₹{billable.toFixed(2)}</p>}
</section>
<div className="grid grid-cols-2 gap-3"><div className="rounded-lg border p-3"><p className="text-xs text-slate-500">{label("estimate","Saved estimate")}</p><p className="text-xl font-semibold">₹{c.estimate??"—"}</p></div><div className="rounded-lg border p-3"><p className="text-xs text-slate-500">Recorded labour</p><p className="text-xl font-semibold">₹{job.laborCost}</p></div></div><h3 className="font-semibold">Technician and estimate</h3>{estimateEditable?<form className="space-y-3" onSubmit={e=>{e.preventDefault();submit({action:"details",id:c.id,jobId:job.id,...details})}}><label>Technician<select className={field} value={details.technicianId} onChange={e=>setDetails({...details,technicianId:e.target.value})}><option value="">Unassigned</option>{data.technicians.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select></label>{!data.technicians.length&&<p className="text-amber-700 text-sm">Register an active technician before starting repair.</p>}<label className="block text-sm">Diagnosis<input className={field} value={details.diagnosis}
 onChange={event=>setDetails({...details,diagnosis:event.target.value})}/></label>
<label className="block text-sm">Labour charge (₹)<input className={field} type="number" min="0" step=".01"
 value={details.laborCost} onChange={event=>changeLabour(event.target.value)}/></label>
<label className="block text-sm">{label("estimate","Customer estimate")} (₹)<input className={field} type="number"
 min={minimumEstimate} step=".01" readOnly={coveredOnly} required
 aria-describedby="amc-estimate-minimum" value={coveredOnly?"0":details.estimate}
 onChange={event=>setDetails({...details,estimate:event.target.value})}/></label>
<p id="amc-estimate-minimum" className="text-sm text-slate-600">
 Minimum estimate ₹{minimumEstimate} (AMC visit fee ₹{visitFee.toFixed(2)} + billable labour ₹{billableLabour.toFixed(2)} + billable parts ₹{(partsCharge/100).toFixed(2)})
</p>
{Number(details.estimate)<Number(minimumEstimate)&&<button type="button" className="rounded border px-3 py-2" onClick={()=>setDetails({...details,estimate:minimumEstimate})}>Use minimum estimate</button>}<button disabled={busy} className={btn}>Save service details</button></form>:<p>Diagnosis: {job.diagnosis} · Estimate ₹{c.estimate} · Labour ₹{job.laborCost}</p>}{nextStep&&!estimateEditable&&!job.technicianId&&<form className="flex flex-wrap items-end gap-2 rounded border p-3" onSubmit={event=>{
 event.preventDefault();submit({action:"assignTechnician",id:c.id,jobId:job.id,technicianId:details.technicianId});
}}>
<label>Technician<select className={field} required value={details.technicianId}
 onChange={event=>setDetails({...details,technicianId:event.target.value})}>
 <option value="">Select technician</option>{data.technicians.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}
</select></label>
<button className={btn} disabled={busy}>Assign technician</button>
</form>}
{nextStep&&<form className="space-y-2 rounded border p-3" onSubmit={async event=>{
 event.preventDefault();if(await submit({action:"followUp",id:c.id,jobId:job.id,note:followUp}))setFollowUp("");
}}>
<label className="block text-sm">Follow-up note<textarea className={field} required maxLength={2000} value={followUp}
 onChange={event=>setFollowUp(event.target.value)}/></label>
<button className={btn} disabled={busy}>Add note</button>
</form>}
{job.notes&&<p className="whitespace-pre-wrap text-sm">{job.notes}</p>}
{(estimateEditable||proposedParts.length>0)&&<section className="space-y-3 rounded border p-3">
 <h3 className="font-semibold">Proposed parts</h3>
 {estimateEditable&&<form className="grid gap-2 sm:grid-cols-4" onSubmit={async event=>{
  event.preventDefault();
  if(await submit({action:"proposePart",id:c.id,jobId:job.id,productId,branchId,qty:Number(qty)}))setQty("1");
 }}>
  <select aria-label="Proposed product" required className={field} value={productId} onChange={event=>setProduct(event.target.value)}>
   <option value="">Select product</option>{data.products.map(product=><option value={product.id} key={product.id}>{product.name} · ₹{product.price}</option>)}
  </select>
  <select aria-label="Stock branch" required className={field} value={branchId} onChange={event=>setBranch(event.target.value)}>
   <option value="">Select branch</option>{data.branches.map(branch=><option value={branch.id} key={branch.id}>{branch.name}</option>)}
  </select>
  <input aria-label="Proposed quantity" required type="number" min="1" max="1000000" step="1" className={field} value={qty} onChange={event=>setQty(event.target.value)}/>
  <button className={btn} disabled={busy}>Add to estimate</button>
 </form>}
 {proposedParts.map(part=><div className="flex flex-wrap items-center gap-3 text-sm" key={part.id}>
  <span>{part.name} × {part.qty} · {c.coverage?.coversParts?"AMC included":`₹${(Number(part.unitPrice)*part.qty).toFixed(2)}`}</span>
  {estimateEditable&&<button className="text-indigo-700" type="button" disabled={busy} onClick={()=>submit({action:"removeProposedPart",id:c.id,jobId:job.id,proposedPartId:part.id})}>Remove</button>}
  {c.status==="REPAIR"&&(coveredOnly||c.approval?.request?.approvedAt)&&<button className={btn} type="button" disabled={busy} onClick={()=>submit({action:"part",id:c.id,jobId:part.jobId,proposedPartId:part.id,requestId:part.id})}>Use part and deduct stock</button>}
 </div>)}
</section>}
<details className="rounded border p-3"><summary className="cursor-pointer font-semibold">Parts, invoices and history</summary>
{c.status==="REPAIR"&&coveredOnly&&<form className="space-y-3 border-t pt-4" onSubmit={e=>{e.preventDefault();submit({action:"part",id:c.id,jobId:job.id,productId,branchId,qty:Number(qty),requestId})}}><h3 className="font-bold">Consume spare part</h3><select required className={field} value={productId} onChange={e=>setProduct(e.target.value)}><option value="">Select product</option>{data.products.map(p=><option key={p.id} value={p.id}>{p.name} · {p.sku}</option>)}</select><select required className={field} value={branchId} onChange={e=>setBranch(e.target.value)}><option value="">Select branch</option>{data.branches.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select><input required type="number" min="1" step="1" className={field} value={qty} onChange={e=>setQty(e.target.value)}/><button disabled={busy||!requestId} className={btn}>Deduct part from stock</button></form>}<h3 className="font-semibold">Spare parts used</h3><SalesTable headers={["Product","Quantity","Unit charge","Total"]} empty={!job.parts.length} busy={busy}>{job.parts.map(p=><tr key={p.id}><td>{p.product.name}</td><td>{p.qty}</td><td>{c.coverage?.coversParts?"Included": "₹"+p.cost}</td><td>₹{(c.coverage?.coversParts?0:Number(p.cost)*p.qty).toFixed(2)}</td></tr>)}</SalesTable>{canGenerateInvoice&&["READY_FOR_PICKUP","DELIVERED"].includes(c.status)&&!c.invoices.length&&(!c.coverage||billable>0)&&<form onSubmit={e=>{e.preventDefault();submit({action:"invoice",id:c.id,taxRate})}} className="space-y-2"><label>Tax rate (%)<input type="number" min="0" max="100" step=".01" className={field} value={taxRate} onChange={e=>setTax(e.target.value)}/></label><button disabled={busy} className={btn}>Generate service invoice</button></form>}{c.coverage&&billable===0&&["READY_FOR_PICKUP","DELIVERED"].includes(c.status)&&<p className="text-emerald-800">AMC covered all service charges. No payment due.</p>}{c.invoices.map(i=><p key={i.id}>Invoice: <a className="text-indigo-700" href={"/invoice/"+encodeURIComponent(i.id)} target="_blank" rel="noopener noreferrer">{i.number}</a></p>)}<RepairHistory key={c.id} id={c.id} revision={revision}/></details></article>}</section>
}
