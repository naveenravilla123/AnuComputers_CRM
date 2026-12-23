"use client";

import Image from "next/image";
import {useState} from "react";
import {ShieldCheck,Eye,EyeOff,ArrowRight} from "lucide-react";

export default function Login(){
  const [email,setEmail]=useState("");
  const [password,setPassword]=useState("");
  const [show,setShow]=useState(false);
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);

  return <main className="min-h-screen bg-slate-50 lg:grid lg:grid-cols-2">
    <section className="flex flex-col justify-between bg-[#003a40] p-8 text-white sm:p-10 lg:min-h-screen lg:p-16">
      <div>
        <div className="inline-flex rounded-2xl bg-white px-4 py-2 shadow-lg shadow-black/10">
          <Image src="/anu-computers-logo.png" alt="Anu Computers" width={190} height={80} priority className="h-16 w-40 object-contain"/>
        </div>
        <p className="mt-3 text-xs font-semibold tracking-[.2em] text-teal-100">BUSINESS SUITE</p>
      </div>
      <div className="my-16 max-w-lg">
        <p className="mb-5 text-sm font-semibold tracking-widest text-[#f3a5ae]">ONE CONNECTED WORKSPACE</p>
        <h1 className="text-4xl font-extrabold leading-tight lg:text-6xl">Your business. One connected workspace.</h1>
        <p className="mt-6 text-lg text-slate-200">Manage sales, inventory and repair services with confidence.</p>
      </div>
      <div className="flex items-center gap-2 text-sm text-slate-200"><ShieldCheck size={20}/> Secure business access</div>
    </section>
    <section className="flex items-center justify-center p-6 lg:p-16">
      <form className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-8 shadow-xl" onSubmit={async e=>{
        e.preventDefault();setBusy(true);setError("");
        try{
          const r=await fetch("/api/auth/login",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({email,password})});
          const x=await r.json();
          if(r.ok)window.location.replace(x.redirect === "/staff" ? "/staff" : "/");
          else setError(x.error||"Sign in failed");
        }catch{setError("Connection unavailable");}
        finally{setBusy(false);}
      }}>
        <h2 className="text-3xl font-bold text-slate-900">Welcome back</h2>
        <p className="mb-8 mt-2 text-slate-500">Sign in to your CRM workspace.</p>
        <label className="block text-sm font-semibold">Email address
          <input required type="email" autoComplete="username" value={email} onChange={e=>setEmail(e.target.value)} className="mb-5 mt-2 w-full rounded-xl border border-slate-300 p-3" placeholder="admin@example.com"/>
        </label>
        <label className="block text-sm font-semibold">Password</label>
        <div className="relative mt-2">
          <input aria-label="Password" required autoComplete="current-password" type={show?"text":"password"} value={password} onChange={e=>setPassword(e.target.value)} className="w-full rounded-xl border border-slate-300 p-3 pr-12"/>
          <button aria-label={show?"Hide password":"Show password"} type="button" onClick={()=>setShow(!show)} className="absolute right-4 top-4 text-slate-500">{show?<EyeOff size={18}/>:<Eye size={18}/>}</button>
        </div>
        {error&&<p role="alert" className="mt-4 text-sm text-red-600">{error}</p>}
        <button disabled={busy} className="mt-6 flex w-full items-center justify-center gap-2 rounded-xl bg-[#c62036] p-3 font-bold text-white hover:bg-[#a91b2e] disabled:opacity-50">
          {busy?"Signing in…":"Sign in"}<ArrowRight size={18}/>
        </button>
        <p className="mt-6 text-center text-xs text-slate-500">Contact your administrator for account assistance.</p>
      </form>
    </section>
  </main>;
}
