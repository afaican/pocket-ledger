import { useEffect, useState } from "react";
import { dShort, parse } from "../lib/finance";
import { callFn, supabase } from "../lib/supabase";
import type { Ledger } from "../lib/useLedger";

const CURS = ["USD", "EUR", "GBP", "CAD", "AUD", "INR", "JPY", "CHF", "MXN"];
interface Member { user_id: string; role: string; display_name: string | null }

export default function Settings({ L, hh, uid }: { L: Ledger; hh: string; uid: string }) {
  const { settings, banks } = L;
  const [f, setF] = useState({ balance: "", payday: "", pay_cycle: "biweekly", buffer: "100" });
  const [members, setMembers] = useState<Member[]>([]);
  const [invite, setInvite] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState("");

  useEffect(() => {
    if (settings) setF({ balance: settings.balance?.toString() ?? "", payday: settings.payday ?? "", pay_cycle: settings.pay_cycle, buffer: String(settings.buffer ?? 100) });
  }, [settings]);
  useEffect(() => { supabase.from("household_members").select("user_id,role,display_name").eq("household_id", hh).then(({ data }) => setMembers(data ?? [])); }, [hh]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const b = parseFloat(f.balance);
    const patch: Record<string, unknown> = { payday: f.payday || null, pay_cycle: f.pay_cycle, buffer: parseFloat(f.buffer) || 0 };
    if (!isNaN(b) && b !== settings?.balance) Object.assign(patch, { balance: b, balance_date: new Date().toISOString().slice(0, 10), balance_source: "manual" });
    const { error } = await supabase.from("settings").update(patch).eq("household_id", hh);
    setMsg(error ? "Couldn't save: " + error.message : "Saved."); L.reload();
  };
  const setCurrency = async (currency: string) => { await supabase.from("settings").update({ currency }).eq("household_id", hh); L.reload(); };
  const connect = async () => {
    setBusy("link");
    try { const { url } = await callFn<{ url: string }>("plaid-link", { householdId: hh }); window.location.href = url; }
    catch (e) { setMsg("Couldn't start the bank connection: " + (e as Error).message); setBusy(""); }
  };
  const sync = async () => {
    setBusy("sync");
    try { const r = await callFn<{ added: number; problems: string[] }>("plaid-sync", { householdId: hh }); setMsg(`Synced. ${r.added} new transactions.${r.problems.length ? " " + r.problems.join("; ") : ""}`); L.reload(); }
    catch (e) { setMsg("Sync failed: " + (e as Error).message); }
    setBusy("");
  };
  const makeInvite = async () => {
    const { data, error } = await supabase.rpc("create_invite", { hh });
    if (error) setMsg(error.message); else setInvite(data as string);
  };
  const copy = async (s: string) => { try { await navigator.clipboard.writeText(s); setMsg("Copied."); } catch { setMsg("Select the code and copy it."); } };

  return (
    <div className="stack">
      {msg && <p className="notice" role="status">{msg}</p>}

      <section className="card">
        <h2>Bank connections</h2>
        {banks.map((b) => (
          <div className="kv" key={b.id}><span>{b.institution}</span>
            <span className={b.status === "ok" ? "muted small" : "warn small"}>{b.status === "ok" ? (b.last_sync ? `Synced ${new Date(b.last_sync).toLocaleString()}` : "Connected") : b.status === "reconnect" ? "Sign in again needed" : b.status}</span></div>
        ))}
        {!banks.length && <p className="muted small">Connect Chase or another US bank to bring in transactions and your balance every day.</p>}
        <div className="row-gap">
          <button className="primary" disabled={!!busy} onClick={connect}>{busy === "link" ? "Opening…" : banks.some((b) => b.status === "reconnect") ? "Reconnect bank" : "Connect a bank"}</button>
          {banks.length > 0 && <button disabled={!!busy} onClick={sync}>{busy === "sync" ? "Syncing…" : "Sync now"}</button>}
        </div>
        <p className="muted small">You sign in on your bank's own page through Plaid. This app never sees your bank password.</p>
      </section>

      <section className="card">
        <h2>Safe to spend</h2>
        <form className="form" onSubmit={save}>
          <label>Checking balance<input id="bal" inputMode="decimal" type="number" step="0.01" value={f.balance} onChange={(e) => setF({ ...f, balance: e.target.value })} /></label>
          <label>Next payday<input id="pay" type="date" value={f.payday} onChange={(e) => setF({ ...f, payday: e.target.value })} /></label>
          <label>Paid<select id="cyc" value={f.pay_cycle} onChange={(e) => setF({ ...f, pay_cycle: e.target.value })}><option value="weekly">Weekly</option><option value="biweekly">Every 2 weeks</option><option value="monthly">Monthly</option></select></label>
          <label>Cushion<input id="buf" inputMode="decimal" type="number" min="0" value={f.buffer} onChange={(e) => setF({ ...f, buffer: e.target.value })} /></label>
          <button type="submit">Save</button>
        </form>
        {settings?.balance_source === "bank" && settings.balance_date && <p className="muted small">Your balance updates from your bank every day (last {dShort(parse(settings.balance_date))}).</p>}
      </section>

      <section className="card">
        <h2>Family</h2>
        {members.map((m) => <div className="kv" key={m.user_id}><span>{m.display_name || "Member"}{m.user_id === uid ? " (you)" : ""}</span><span className="muted small">{m.role}</span></div>)}
        {invite ? (
          <div className="invite"><span className="label">Invite code, valid 7 days</span><code className="num">{invite}</code>
            <button onClick={() => copy(invite)}>Copy</button>
            <p className="muted small">They open this app, sign in with their email, choose “Join a household” and enter the code.</p></div>
        ) : <button onClick={makeInvite}>Invite a family member</button>}
      </section>

      <section className="card">
        <h2>App</h2>
        <label className="field">Currency<select id="cur" value={settings?.currency ?? "USD"} onChange={(e) => setCurrency(e.target.value)}>{CURS.map((c) => <option key={c}>{c}</option>)}</select></label>
        <p className="muted small">To install on your phone: open this page in Safari (iPhone) or Chrome (Android), then Share → Add to Home Screen.</p>
        <button onClick={() => supabase.auth.signOut()}>Sign out</button>
      </section>
    </div>
  );
}
