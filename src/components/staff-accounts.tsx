"use client";

import { useEffect, useState } from "react";
import { systemAdministratorProfile } from "@/lib/admin-profile";

type Staff = { id:string; name:string; email:string; role:string; active:boolean; provisioned:boolean; profileId:string | null; permissionSetIds:string[]; managedExternally?:boolean };
type Profile = { id:string; name:string; role:string };
const roles = ["SALES", "TECHNICIAN", "INVENTORY", "FINANCE"];
const blank = { name:"", email:"", role:"SALES", profileId:"", password:"", permissionSetIds:[] as string[] };
const field = "mt-1 block w-full rounded-lg border px-3 py-2";
const secondary = "rounded-lg border px-3 py-2";

export default function StaffAccounts() {
  const [adminAuditName, setAdminAuditName] = useState("");
  const [editingBootstrap, setEditingBootstrap] = useState(false);
  const [staff, setStaff] = useState<Staff[]>([]);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [permissionSets, setPermissionSets] = useState<{id:string;name:string}[]>([]);
  const [editingId, setEditingId] = useState("");
  const [form, setForm] = useState(blank);
  const [editing, setEditing] = useState<{ id:string; value:string }>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [revision, setRevision] = useState(0);
  const [creating, setCreating] = useState(false);
  const [query, setQuery] = useState("");
  const [activeFilter, setActiveFilter] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/staff-accounts", { signal: controller.signal, cache: "no-store" })
      .then(async response => {
        const result = await response.json();
        if (!response.ok) throw Error(result.error);
        if (!controller.signal.aborted) {
          setStaff(result.staff);
          setAdminAuditName(result.adminAuditName ?? "");
          setProfiles(result.profiles ?? []);
          setPermissionSets(result.permissionSets ?? []);
          setLoaded(true);
        }
      }).catch(reason => { if (!controller.signal.aborted) setError(reason.message); });
    return () => controller.abort();
  }, [revision]);

  async function save(body: Record<string, unknown>) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/staff-accounts", {
        method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(body),
      });
      if (!response.ok) throw Error((await response.json()).error);
      setForm(blank);
      setCreating(false);
      setEditingId("");
      setEditingBootstrap(false);
      setEditing(undefined);
      setNotice(body.action === "reset" ? "Password reset. The user can sign in with the new password." : "User account saved.");
      setRevision(value=>value+1);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to save user.");
    } finally { setBusy(false); }
  }

  const visible = staff.filter(user => (!activeFilter || (activeFilter==="active")===user.active) &&
    [user.name,user.email,user.role,profiles.find(profile=>profile.id===user.profileId)?.name]
      .join(" ").toLowerCase().includes(query.trim().toLowerCase()));

  function profileOptions(role: string) {
    return <><option value="">{role[0] + role.slice(1).toLowerCase()} (Standard)</option>
      {profiles.filter(profile=>profile.role===role || profile.id===systemAdministratorProfile).map(profile=><option key={profile.id} value={profile.id}>{profile.name}</option>)}</>;
  }

  return <section className="space-y-4 rounded-xl border bg-white p-4 sm:p-5">
    {error && <p role="alert" className="text-red-700">{error}</p>}
    {notice && <p role="status" className="text-green-700">{notice}</p>}
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h3 className="text-lg font-semibold">Users</h3>
      {!creating && <button type="button" className="setup-primary" disabled={!loaded || busy}
        onClick={()=>{setEditing(undefined);setEditingId("");setForm(blank);setCreating(true);}}>New user</button>}
    </div>
    {editingBootstrap && <form className="flex flex-wrap items-end gap-2 rounded border p-3" onSubmit={event=>{
      event.preventDefault();void save({ action:"adminDisplayName",name:adminAuditName });
    }}>
      <label>Administrator full name<input className={field} required maxLength={150} value={adminAuditName}
        onChange={event=>setAdminAuditName(event.target.value)}/></label>
      <button className={secondary} disabled={busy || !loaded}>Save name</button>
      <button type="button" className={secondary} onClick={()=>setEditingBootstrap(false)}>Cancel</button>
    </form>}
    <p className="text-sm text-slate-600">Users sign in at <a className="text-indigo-700 underline" href="/login">/login</a>. The assigned profile determines workspace access.</p>
    {creating && <form className="space-y-4 rounded-xl border bg-slate-50 p-4" onSubmit={event=>{event.preventDefault();void save({action:editingId?"edit":"create",id:editingId,...form});}}>
      <h4 className="font-semibold">{editingId ? "Edit user" : "New user"}</h4>
      <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
        <label>Full name<input required maxLength={150} autoComplete="name" className={field} value={form.name} onChange={event=>setForm({...form,name:event.target.value})}/></label>
        <label>Email<input required type="email" maxLength={254} autoComplete="email" className={field} value={form.email} onChange={event=>setForm({...form,email:event.target.value})}/></label>
        <label>Role<select disabled={!!editingId} className={field} value={form.role} onChange={event=>setForm({...form,role:event.target.value,profileId:""})}>
          {roles.map(role=><option key={role}>{role}</option>)}
        </select></label>
        <label>Profile<select className={field} value={form.profileId} onChange={event=>setForm({...form,profileId:event.target.value})}>
          {profileOptions(form.role)}
        </select></label>
        {!editingId && <label>Initial password<input required type="password" autoComplete="new-password" minLength={12} maxLength={256}
          className={field} value={form.password} onChange={event=>setForm({...form,password:event.target.value})}/></label>}
        <fieldset className="space-y-1 sm:col-span-2">
          <legend>Permission sets</legend>
          {!permissionSets.length && <p className="text-sm text-slate-600">Create a permission set in CRM Setup to assign it here.</p>}
          {permissionSets.map(set => <label key={set.id} className="mr-4 inline-flex items-center gap-2">
            <input type="checkbox" checked={form.permissionSetIds.includes(set.id)} onChange={event => setForm({
              ...form, permissionSetIds: event.target.checked
                ? [...form.permissionSetIds, set.id] : form.permissionSetIds.filter(id => id !== set.id),
            })}/>{set.name}
          </label>)}
        </fieldset>
      </fieldset>
      <div className="flex flex-wrap justify-end gap-3">
        <button type="button" className={secondary} disabled={busy} onClick={()=>{setCreating(false);setEditingId("");setForm(blank);}}>Cancel</button>
        <button disabled={busy} className="setup-primary">{editingId ? "Save user" : "Create user"}</button>
      </div>
    </form>}
    <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
      <input aria-label="Search users" placeholder="Search users" className={field} value={query} onChange={event=>setQuery(event.target.value)}/>
      <select aria-label="Account status" className={field} value={activeFilter} onChange={event=>setActiveFilter(event.target.value)}>
        <option value="">All statuses</option><option value="active">Active</option><option value="inactive">Inactive</option>
      </select>
    </div>
    <div className="overflow-x-auto rounded-lg border"><table className="w-full min-w-[680px] text-left text-sm">
      <thead className="bg-slate-50"><tr>{["User","Role","Profile","Permission Sets","Status","Actions"].map(label=><th key={label} scope="col" className="p-3">{label}</th>)}</tr></thead>
      <tbody>{visible.map(user=><tr key={user.id} className="border-t align-top">
        <td className="p-3"><div className="font-medium">{user.name}</div><div className="break-all text-slate-500">{user.email}</div></td>
        <td className="p-3">{user.role}</td>
        <td className="p-3">{profiles.find(profile=>profile.id===user.profileId)?.name ?? user.role[0] + user.role.slice(1).toLowerCase() + " (Standard)"}</td>
        <td className="p-3">{permissionSets.filter(set => user.permissionSetIds.includes(set.id)).map(set => set.name).join(", ") || "—"}</td>
        <td className="p-3">{user.active ? "Active" : "Inactive"}{!user.provisioned && <div className="text-slate-500">Needs password</div>}</td>
        <td className="p-3">{user.managedExternally && <button type="button" className="text-indigo-700"
          onClick={()=>{setCreating(false);setEditing(undefined);setEditingBootstrap(true);}}>Edit name</button>}
        {roles.includes(user.role) && <div className="flex flex-wrap gap-3 text-indigo-700">
          <button type="button" disabled={busy} onClick={()=>{
            setEditing(undefined);setEditingBootstrap(false);setEditingId(user.id);setCreating(true);
            setForm({ name:user.name,email:user.email,role:user.role,profileId:user.profileId??"",password:"",permissionSetIds:user.permissionSetIds });
          }}>Edit</button>
          <button type="button" disabled={busy} onClick={()=>{setCreating(false);setEditing({id:user.id,value:""});}}>{user.provisioned?"Reset password":"Set password"}</button>
          <button type="button" disabled={busy} onClick={()=>{if(confirm(user.active?"Deactivate this user?":"Activate this user?"))void save({id:user.id,action:user.active?"disable":"enable"});}}>{user.active?"Deactivate":"Activate"}</button>
        </div>}</td>
      </tr>)}</tbody>
    </table>{!visible.length&&<p role="status" className="p-4 text-slate-500">{loaded?"No matching users.":"Loading users…"}</p>}</div>
    {editing && <form className="space-y-3 rounded-lg border p-4" onSubmit={event=>{
      event.preventDefault();
      void save({ id:editing.id, action:"reset", password:editing.value });
    }}>
      <h4 className="font-semibold">Set password · {staff.find(user=>user.id===editing.id)?.name}</h4>
      <label>New password<input disabled={busy} required type="password" minLength={12} maxLength={256} autoComplete="new-password" className={field}
        value={editing.value} onChange={event=>setEditing({...editing,value:event.target.value})}/></label>
      <div className="flex justify-end gap-3"><button type="button" className={secondary} disabled={busy} onClick={()=>setEditing(undefined)}>Cancel</button>
        <button className="setup-primary" disabled={busy}>Save</button></div>
    </form>}
  </section>;
}
