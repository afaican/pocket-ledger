import { useState } from "react";
import { CATS, dShort, iso, makeMoney, merchantKey, nextCharge, perMonth, today, type Cycle } from "../lib/finance";
import { supabase } from "../lib/supabase";
import type { Ledger } from "../lib/useLedger";

const every = { weekly: "week", monthly: "month", quarterly: "quarter", yearly: "year" } as const;

export default function Subs({ L, hh, uid }: { L: Ledger; hh: string; uid: string }) {
  const { subs, settings } = L;
  const money = makeMoney(settings?.currency ?? "USD");
  const [f, setF] = useState({ name: "", amount: "", cycle: "monthly" as Cycle, category: "Entertainment", first_date: iso(today()) });
  const [open, setOpen] = useState(false);
  const t = today(), mo = subs.reduce((s, x) => s + perMonth(x), 0);
  const list = subs.map((s) => ({ s, d: nextCharge(s) })).sort((a, b) => a.d.getTime() - b.d.getTime());

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    const amount = Math.round(parseFloat(f.amount) * 100) / 100; if (!(amount > 0) || !f.name.trim()) return;
    await supabase.from("subscriptions").insert({ household_id: hh, name: f.name.trim(), amount, cycle: f.cycle, category: f.category, first_date: f.first_date, merchant: merchantKey(f.name), created_by: uid });
    setF({ ...f, name: "", amount: "" }); setOpen(false); L.reload();
  };
  const del = async (id: string) => { L.setSubs(subs.filter((x) => x.id !== id)); await supabase.from("subscriptions").delete().eq("id", id); };

  return (
    <div className="stack">
      <div className="bar-head"><div><div className="label">Subscriptions</div><div className="big num">{money(mo)}<small>/mo</small> <span className="muted small">· {money(mo * 12)}/yr</span></div></div>
        <button className="primary" onClick={() => setOpen(!open)}>+ Add</button></div>
      {open && (
        <form className="card form" onSubmit={add}>
          <label>Name<input id="sname" required maxLength={60} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Music streaming" /></label>
          <label>Price<input id="samt" inputMode="decimal" type="number" step="0.01" min="0" required value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} placeholder="10.99" /></label>
          <label>Billed<select id="scycle" value={f.cycle} onChange={(e) => setF({ ...f, cycle: e.target.value as Cycle })}><option value="weekly">Weekly</option><option value="monthly">Monthly</option><option value="quarterly">Quarterly</option><option value="yearly">Yearly</option></select></label>
          <label>Category<select id="scat" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{CATS.filter((c) => c !== "Uncategorized").map((c) => <option key={c}>{c}</option>)}</select></label>
          <label>First charge<input id="sdate" type="date" required value={f.first_date} onChange={(e) => setF({ ...f, first_date: e.target.value })} /></label>
          <button className="primary" type="submit">Save subscription</button>
        </form>
      )}
      <ul className="rows card subs">
        {!list.length && <li className="empty">None yet. Recurring charges from your bank show up on Home for you to track, or add one here.</li>}
        {list.map(({ s, d }) => {
          const days = Math.round((d.getTime() - t.getTime()) / 864e5);
          return (
            <li key={s.id}>
              <div className="what"><div className="t">{s.name}{days <= 7 && <span className="pill soon">{days === 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`}</span>}</div>
                <div className="c">{s.category} · next {dShort(d)}</div></div>
              <div className="amt"><div className="num">{money(s.amount)}</div><div className="date">per {every[s.cycle]}</div></div>
              <button className="ghost" aria-label={`Stop tracking ${s.name}`} onClick={() => del(s.id)}>✕</button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
