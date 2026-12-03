import { useMemo, useRef, useState } from "react";
import { byMerchant, CATS, dShort, iso, makeMoney, merchantKey, mLabel, rowsBetween, today } from "../lib/finance";
import { readBankCSV } from "../lib/csv";
import { supabase } from "../lib/supabase";
import type { Ledger } from "../lib/useLedger";

const PICK = CATS.filter((c) => c !== "Uncategorized");

export default function Activity({ L, hh, uid }: { L: Ledger; hh: string; uid: string }) {
  const { txns, subs, settings } = L;
  const money = makeMoney(settings?.currency ?? "USD");
  const t = today();
  const [view, setView] = useState(new Date(t.getFullYear(), t.getMonth(), 1));
  const [showAll, setShowAll] = useState(false);
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [msg, setMsg] = useState("");
  const [form, setForm] = useState({ amount: "", note: "", category: "Groceries", date: iso(t) });
  const skipRef = useRef<HTMLInputElement>(null);
  const idx = useMemo(() => byMerchant(txns), [txns]);
  const to = new Date(view.getFullYear(), view.getMonth() + 1, 1);
  const rows = useMemo(() => rowsBetween(txns, subs, view, to, idx), [txns, subs, view, idx]); // eslint-disable-line react-hooks/exhaustive-deps
  const past = rows.filter((r) => r.d <= t);
  const byCat = Object.entries((past.length ? past : rows).reduce<Record<string, number>>((o, r) => ((o[r.cat] = (o[r.cat] || 0) + r.amount), o), {})).sort((a, b) => b[1] - a[1]);
  const max = byCat[0]?.[1] || 1;
  const shown = showAll ? rows : rows.slice(0, 60);
  const shift = (n: number) => { setView(new Date(view.getFullYear(), view.getMonth() + n, 1)); setShowAll(false); };

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    const amount = Math.round(parseFloat(form.amount) * 100) / 100; if (!(amount > 0)) return;
    const { error } = await supabase.from("transactions").insert({ household_id: hh, amount, note: form.note.trim(), category: form.category, date: form.date, merchant: merchantKey(form.note), source: "manual", created_by: uid });
    if (error) { setMsg("Couldn't save: " + error.message); return; }
    setForm({ ...form, amount: "", note: "" }); setAdding(false); L.reload();
  };
  const setCat = async (id: string, category: string) => {
    L.setTxns(txns.map((x) => (x.id === id ? { ...x, category } : x)));
    await supabase.from("transactions").update({ category }).eq("id", id);
  };
  const del = async (id: string) => {
    L.setTxns(txns.filter((x) => x.id !== id));
    await supabase.from("transactions").delete().eq("id", id);
  };
  const onFile = async (f: File) => {
    try {
      setMsg("Reading " + f.name + "…");
      const r = await readBankCSV(await f.text(), skipRef.current?.checked ?? true);
      const rowsIn = r.rows.map((x) => ({ ...x, household_id: hh, source: "csv", created_by: uid }));
      for (let i = 0; i < rowsIn.length; i += 500) {
        const { error } = await supabase.from("transactions").upsert(rowsIn.slice(i, i + 500), { onConflict: "household_id,external_id", ignoreDuplicates: true });
        if (error) throw error;
      }
      setMsg(`Read ${rowsIn.length} purchases${r.skipped ? `, skipped ${r.skipped} payments/transfers` : ""}${r.income ? `, left out ${r.income} deposits and refunds` : ""}. Ones already here weren't added twice.`);
      L.reload();
    } catch (e) { setMsg("Import failed: " + (e as Error).message); }
  };

  return (
    <div className="stack">
      <div className="bar-head">
        <div className="monthnav"><button onClick={() => shift(-1)} aria-label="Previous month">‹</button><strong>{mLabel(view)}</strong><button onClick={() => shift(1)} aria-label="Next month">›</button></div>
        <div className="row-gap"><button onClick={() => { setImporting(!importing); setAdding(false); }}>Import CSV</button><button className="primary" onClick={() => { setAdding(!adding); setImporting(false); }}>+ Add</button></div>
      </div>

      {adding && (
        <form className="card form" onSubmit={add}>
          <label>Amount<input id="amt" inputMode="decimal" type="number" step="0.01" min="0" required autoFocus value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} placeholder="12.50" /></label>
          <label>What<input id="note" maxLength={80} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="Groceries at market" /></label>
          <label>Category<select id="cat" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>{PICK.map((c) => <option key={c}>{c}</option>)}</select></label>
          <label>Date<input id="date" type="date" required value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></label>
          <button className="primary" type="submit">Save expense</button>
        </form>
      )}
      {importing && (
        <div className="card">
          <p className="small">On chase.com open an account, choose <strong>Download account activity</strong>, pick <strong>CSV</strong>, and load it here. Importing the same file twice never duplicates anything.</p>
          <label className="field">CSV file<input id="csv" type="file" accept=".csv,text/csv" onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ""; }} /></label>
          <label className="check"><input id="skip" ref={skipRef} type="checkbox" defaultChecked /> Skip card payments and transfers between accounts</label>
        </div>
      )}
      {msg && <p className="notice" role="status">{msg}</p>}

      {byCat.length > 0 && (
        <section className="card bars">
          {byCat.map(([c, a]) => (
            <div className="barrow" key={c}><span className="name">{c}</span><div className="track"><div className="fill" style={{ width: `${(a / max) * 100}%` }} /></div><span className="num">{money(a)}</span></div>
          ))}
        </section>
      )}

      <ul className="rows card">
        {!rows.length && <li className="empty">No spending in {mLabel(view)}.</li>}
        {shown.map((r) => (
          <li key={r.id + r.d.getTime()} className={r.d > t ? "future" : ""}>
            <span className="date num">{dShort(r.d)}</span>
            <div className="what">
              <div className="t">{r.title}{r.subTag && <span className="pill">subscription</span>}{r.d > t && <span className="pill soon">expected</span>}</div>
              {r.real ? (
                <select aria-label={`Category for ${r.title}`} className={r.cat === "Uncategorized" ? "unc" : ""} value={r.cat} onChange={(e) => setCat(r.id, e.target.value)}>{CATS.map((c) => <option key={c}>{c}</option>)}</select>
              ) : <div className="c">{r.cat}</div>}
            </div>
            <span className="amt num">{money(r.amount)}</span>
            {r.real ? <button className="ghost" aria-label={`Delete ${r.title}`} onClick={() => del(r.id)}>✕</button> : <span />}
          </li>
        ))}
      </ul>
      {rows.length > shown.length && <button className="more" onClick={() => setShowAll(true)}>Show all {rows.length}</button>}
    </div>
  );
}
