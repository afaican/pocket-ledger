import { useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { callFn, configured, supabase } from "./lib/supabase";
import { useLedger } from "./lib/useLedger";
import Home from "./screens/Home";
import Activity from "./screens/Activity";
import Subs from "./screens/Subs";
import Settings from "./screens/Settings";

const TABS = [
  { id: "home", label: "Home", icon: "M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" },
  { id: "activity", label: "Activity", icon: "M4 6h16M4 12h16M4 18h10" },
  { id: "subs", label: "Subscriptions", icon: "M4 4v6h6M20 20v-6h-6M5 13a7 7 0 0 0 12 3M19 11A7 7 0 0 0 7 8" },
  { id: "settings", label: "Settings", icon: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-2.7 1.1V21a2 2 0 0 1-4 0v-.1a1.6 1.6 0 0 0-2.7-1.1l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.6 1.6 0 0 0 3.6 15H3a2 2 0 0 1 0-4h.1a1.6 1.6 0 0 0 1.1-2.7l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.6 1.6 0 0 0 9.7 4.4V3a2 2 0 0 1 4 0v.1a1.6 1.6 0 0 0 2.7 1.1l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0 1.1 2.7H21a2 2 0 0 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1.3z" },
];

function SignIn() {
  const [email, setEmail] = useState(""), [sent, setSent] = useState(false), [err, setErr] = useState("");
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    const { error } = await supabase.auth.signInWithOtp({ email, options: { emailRedirectTo: window.location.origin + window.location.pathname } });
    if (error) setErr(error.message); else setSent(true);
  };
  return (
    <div className="center card">
      <h1>Pocket Ledger</h1>
      <p className="muted">Spending, subscriptions and safe-to-spend for your household.</p>
      {sent ? <p>Check <strong>{email}</strong> for a sign-in link. Open it on this device.</p> : (
        <form className="form one" onSubmit={send}>
          <label>Email<input id="email" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
          <button className="primary" type="submit">Email me a sign-in link</button>
          {err && <p className="warn small">{err}</p>}
        </form>
      )}
    </div>
  );
}

function Onboard({ onDone }: { onDone: (hh: string) => void }) {
  const [name, setName] = useState(""), [hhName, setHhName] = useState(""), [code, setCode] = useState(""), [err, setErr] = useState("");
  const create = async () => { const { data, error } = await supabase.rpc("create_household", { hh_name: hhName, my_name: name }); error ? setErr(error.message) : onDone(data as string); };
  const join = async () => { const { data, error } = await supabase.rpc("join_household", { invite_code: code, my_name: name }); error ? setErr(error.message) : onDone(data as string); };
  return (
    <div className="center card stack">
      <h1>Welcome</h1>
      <label className="field">Your name<input id="myname" value={name} onChange={(e) => setName(e.target.value)} placeholder="Andrea" /></label>
      <div className="split">
        <div className="stack"><h2>Start a household</h2><label className="field">Household name<input id="hhname" value={hhName} onChange={(e) => setHhName(e.target.value)} placeholder="Our household" /></label><button className="primary" onClick={create}>Create</button></div>
        <div className="stack"><h2>Join a household</h2><label className="field">Invite code<input id="code" value={code} onChange={(e) => setCode(e.target.value)} placeholder="AB12CD34" /></label><button onClick={join} disabled={!code.trim()}>Join</button></div>
      </div>
      {err && <p className="warn small">{err}</p>}
    </div>
  );
}

export default function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [hh, setHh] = useState<string | null | undefined>(undefined);
  const [tab, setTab] = useState(() => (TABS.some((t) => "#" + t.id === location.hash) ? location.hash.slice(1) : "home"));
  const [note, setNote] = useState("");
  const L = useLedger(hh ?? null);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);
  useEffect(() => {
    if (!session) { setHh(undefined); return; }
    supabase.from("household_members").select("household_id").eq("user_id", session.user.id).limit(1)
      .then(({ data }) => setHh(data?.[0]?.household_id ?? null));
  }, [session]);
  // Back from Plaid: save the new bank connection.
  useEffect(() => {
    if (!hh || !new URLSearchParams(location.search).has("bank")) return;
    history.replaceState(null, "", location.pathname + location.hash);
    setNote("Saving your bank connection and pulling transactions…");
    callFn<{ added: string[] }>("plaid-exchange", { householdId: hh })
      .then((r) => { setNote(r.added.length ? `Connected ${r.added.join(", ")}.` : "No new bank connection was finished."); L.reload(); })
      .catch((e) => setNote("Couldn't save the bank connection: " + e.message));
  }, [hh]); // eslint-disable-line react-hooks/exhaustive-deps
  const go = (t: string) => { setTab(t); history.replaceState(null, "", "#" + t); window.scrollTo(0, 0); };

  if (!configured) return <div className="center card"><h1>Almost there</h1><p>Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to this app's settings (see README).</p></div>;
  if (session === undefined || (session && hh === undefined)) return <div className="center muted">Loading…</div>;
  if (!session) return <SignIn />;
  if (!hh) return <Onboard onDone={setHh} />;
  const props = { L, hh, uid: session.user.id };

  return (
    <div className="app">
      <header className="top"><h1>Pocket Ledger</h1>
        <nav className="tabs-top">{TABS.map((t) => <button key={t.id} aria-current={tab === t.id ? "page" : undefined} onClick={() => go(t.id)}>{t.label}</button>)}</nav></header>
      <main className="main">
        {note && <p className="notice" role="status">{note}</p>}
        {L.error && <p className="notice warn" role="alert">Couldn't load your ledger: {L.error}. Pull to refresh or reopen the app.</p>}
        {L.loading ? <p className="muted">Loading your ledger…</p> :
          tab === "home" ? <Home {...props} go={go} /> : tab === "activity" ? <Activity {...props} /> : tab === "subs" ? <Subs {...props} /> : <Settings {...props} />}
      </main>
      <nav className="tabs-bottom" aria-label="Sections">
        {TABS.map((t) => (
          <button key={t.id} aria-current={tab === t.id ? "page" : undefined} onClick={() => go(t.id)}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d={t.icon} /></svg><span>{t.label}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}
