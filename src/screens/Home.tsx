import { useMemo } from "react";
import { byMerchant, detectSubs, DAY, dShort, insights, makeMoney, nextCharge, parse, perMonth, rowsBetween, safeToSpend, today } from "../lib/finance";
import { supabase } from "../lib/supabase";
import type { Ledger } from "../lib/useLedger";

const every = { weekly: "week", monthly: "month", quarterly: "quarter", yearly: "year" } as const;

export default function Home({ L, hh, uid, go }: { L: Ledger; hh: string; uid: string; go: (t: string) => void }) {
  const { txns, subs, settings } = L;
  const money = makeMoney(settings?.currency ?? "USD");
  const idx = useMemo(() => byMerchant(txns), [txns]);
  const t = today(), m0 = new Date(t.getFullYear(), t.getMonth(), 1), m1 = new Date(t.getFullYear(), t.getMonth() + 1, 1);
  const rows = useMemo(() => rowsBetween(txns, subs, m0, m1, idx), [txns, subs, idx]); // eslint-disable-line react-hooks/exhaustive-deps
  const past = rows.filter((r) => r.d <= t), later = rows.filter((r) => r.d > t);
  const spent = past.reduce((s, r) => s + r.amount, 0), expected = later.reduce((s, r) => s + r.amount, 0);
  const safe = useMemo(() => safeToSpend(settings, txns, subs, idx), [settings, txns, subs, idx]);
  const ins = useMemo(() => insights(txns, subs, idx), [txns, subs, idx]);
  const sugg = useMemo(() => detectSubs(txns, subs, settings?.dismissed ?? []), [txns, subs, settings]);
  const mo = subs.reduce((s, x) => s + perMonth(x), 0);
  const week = new Date(t.getTime() + 7 * DAY);
  const soon = subs.map((s) => ({ s, d: nextCharge(s) })).filter((x) => x.d <= week).sort((a, b) => a.d.getTime() - b.d.getTime());

  const track = async (s: (typeof sugg)[number]) => {
    await supabase.from("subscriptions").insert({ household_id: hh, name: s.name, amount: s.amount, cycle: s.cycle, category: s.category, first_date: s.first, merchant: s.merchant, created_by: uid });
  };
  const dismiss = async (m: string) => {
    if (!settings) return;
    const dismissed = [...settings.dismissed, m];
    L.setSettings({ ...settings, dismissed });
    await supabase.from("settings").update({ dismissed }).eq("household_id", hh);
  };

  return (
    <div className="stack">
      <section className="tiles" aria-label="Summary">
        <div className="tile"><span className="label">Spent this month</span><span className="big num">{money(spent)}</span>
          <span className="sub">{expected ? `+ ${money(expected)} expected later` : `${past.length} ${past.length === 1 ? "entry" : "entries"}`}</span></div>
        <button className={`tile tile-btn safe ${safe && safe.safe < 0 ? "neg" : ""}`} onClick={() => go("settings")}>
          <span className="label">Safe to spend</span>
          <span className="big num">{safe ? money(safe.safe) : "Set up"}</span>
          <span className="sub">{safe ? `${money(Math.max(0, safe.perDay))}/day until ${dShort(safe.payday)}` : "Add your payday in Settings"}</span>
        </button>
        <button className="tile tile-btn" onClick={() => go("subs")}><span className="label">Subscriptions</span><span className="big num">{money(mo)}<small>/mo</small></span>
          <span className="sub">{subs.length} tracked · {money(mo * 12)}/yr</span></button>
        <div className="tile"><span className="label">Renewing in 7 days</span><span className="big num">{money(soon.reduce((s, x) => s + x.s.amount, 0))}</span>
          <span className="sub">{soon.length ? soon.slice(0, 3).map((x) => x.s.name).join(", ") : "Nothing due"}</span></div>
      </section>

      {safe && (
        <p className="explain">Balance {money(settings!.balance!)} − spent since {money(safe.spent)} − {safe.due.length} bills before payday {money(safe.bills)} − cushion {money(safe.buffer)}
          {settings?.balance_source === "bank" && settings.balance_date ? ` · balance from your bank, ${dShort(parse(settings.balance_date))}` : ""}</p>
      )}

      {sugg.length > 0 && (
        <section className="card attn">
          <h2>Looks like subscriptions</h2>
          {sugg.slice(0, 6).map((s) => (
            <div className="suggest" key={s.merchant}>
              <div className="what"><div className="t">{s.name}</div>
                <div className="c">{money(s.amount)} every {every[s.cycle]} · seen {s.count} times, last {dShort(parse(s.last))}</div></div>
              <div className="acts"><button className="primary" onClick={() => track(s)}>Track</button><button onClick={() => dismiss(s.merchant)}>Not one</button></div>
            </div>
          ))}
        </section>
      )}

      <section className="card">
        <h2>This month so far</h2>
        {ins.totalNow || ins.totalThen ? (
          <>
            <div className="insight"><span className={`dir ${ins.totalNow > ins.totalThen ? "up" : "down"}`}>{ins.totalNow > ins.totalThen ? "↑" : "↓"}</span>
              <span>{money(ins.totalNow)} spent by day {ins.day}, vs {money(ins.totalThen)} at this point last month</span></div>
            {ins.changes.map((c) => (
              <div className="insight" key={c.c}><span className={`dir ${c.diff > 0 ? "up" : "down"}`}>{c.diff > 0 ? "↑" : "↓"}</span>
                <span>{c.c}: {money(c.now)} so far, {c.diff > 0 ? "up" : "down"} {money(Math.abs(c.diff))}</span></div>
            ))}
          </>
        ) : <p className="muted small">Once you have a couple of months of entries, changes by category show up here.</p>}
      </section>
    </div>
  );
}
