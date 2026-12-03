// Pure money logic: dates, subscriptions, safe-to-spend and insights. No UI, no network.
export type Cycle = "weekly" | "monthly" | "quarterly" | "yearly";
export type PayCycle = "weekly" | "biweekly" | "monthly";
export interface Txn { id: string; date: string; amount: number; note: string; category: string; merchant: string; source: string; account?: string | null }
export interface Sub { id: string; name: string; amount: number; cycle: Cycle; category: string; first_date: string; merchant: string }
export interface Settings { household_id: string; currency: string; balance: number | null; balance_date: string | null; balance_source?: string | null; payday: string | null; pay_cycle: PayCycle; buffer: number; dismissed: string[] }
export interface Row { d: Date; title: string; cat: string; amount: number; id: string; subTag: boolean; real: boolean }

export const CATS = ["Groceries","Dining","Transport","Housing","Utilities","Shopping","Health","Entertainment","Software","Travel","Personal","Gifts","Fees","Other","Uncategorized"];
export const DAY = 864e5;
const pad = (n: number) => String(n).padStart(2, "0");
export const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const parse = (s: string) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
export const today = () => { const t = new Date(); t.setHours(0, 0, 0, 0); return t; };

export function nth(anchor: Date, cycle: Cycle | PayCycle, n: number): Date {
  if (cycle === "weekly" || cycle === "biweekly") { const d = new Date(anchor); d.setDate(d.getDate() + (cycle === "weekly" ? 7 : 14) * n); return d; }
  const step = { monthly: 1, quarterly: 3, yearly: 12 }[cycle];
  const y = anchor.getFullYear(), m = anchor.getMonth() + step * n;
  return new Date(y, m, Math.min(anchor.getDate(), new Date(y, m + 1, 0).getDate()));
}
export function occurrences(s: Sub, from: Date, to: Date) {
  const a = parse(s.first_date), out: Date[] = [];
  for (let n = 0; n < 3000; n++) { const d = nth(a, s.cycle, n); if (d >= to) break; if (d >= from) out.push(d); }
  return out;
}
export function nextCharge(s: Sub) {
  const a = parse(s.first_date), t = today();
  for (let n = 0; n < 5000; n++) { const d = nth(a, s.cycle, n); if (d >= t) return d; }
  return a;
}
export const perMonth = (s: Pick<Sub, "cycle" | "amount">) => ({ weekly: 52 / 12, monthly: 1, quarterly: 1 / 3, yearly: 1 / 12 }[s.cycle]) * s.amount;
const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

export function merchantKey(desc: string) {
  return String(desc || "").toLowerCase().replace(/'/g, "")
    .replace(/^(sq|tst|pp|sp|py|paypal|dd|bt)\s*\*\s*/, "").replace(/[#*].*$/, "")
    .replace(/\b(www\.|\.com|inc|llc|ltd)\b/g, "").replace(/[0-9]+/g, " ").replace(/[^a-z& ]/g, " ")
    .replace(/\s+/g, " ").trim().split(" ").slice(0, 3).join(" ");
}
export const titleCase = (s: string) => s.replace(/\b[a-z]/g, (c) => c.toUpperCase());

// Index real transactions by merchant so "is this subscription charge already paid?" is fast.
export function byMerchant(txns: Txn[]) {
  const m = new Map<string, number[]>();
  for (const t of txns) if (t.merchant) { const a = m.get(t.merchant) ?? []; a.push(parse(t.date).getTime()); m.set(t.merchant, a); }
  return m;
}
export const paidFor = (s: Sub, d: Date, idx: Map<string, number[]>) =>
  !!s.merchant && (idx.get(s.merchant) ?? []).some((t) => Math.abs(t - d.getTime()) <= 6 * DAY);

export function rowsBetween(txns: Txn[], subs: Sub[], from: Date, to: Date, idx = byMerchant(txns)): Row[] {
  const tracked = new Set(subs.map((s) => s.merchant).filter(Boolean)), rows: Row[] = [];
  for (const t of txns) { const d = parse(t.date); if (d >= from && d < to) rows.push({ d, title: t.note || t.category, cat: t.category, amount: t.amount, id: t.id, subTag: tracked.has(t.merchant), real: true }); }
  for (const s of subs) for (const d of occurrences(s, from, to)) if (!paidFor(s, d, idx)) rows.push({ d, title: s.name, cat: s.category, amount: s.amount, id: s.id, subTag: true, real: false });
  return rows.sort((a, b) => b.d.getTime() - a.d.getTime());
}

export interface Suggestion { merchant: string; name: string; amount: number; cycle: Cycle; first: string; last: string; category: string; count: number }
export function detectSubs(txns: Txn[], subs: Sub[], dismissed: string[]): Suggestion[] {
  const tracked = new Set(subs.map((s) => s.merchant).filter(Boolean)), skip = new Set(dismissed), groups = new Map<string, Txn[]>();
  for (const t of txns) if (t.merchant) { const g = groups.get(t.merchant) ?? []; g.push(t); groups.set(t.merchant, g); }
  const out: Suggestion[] = [], now = today();
  for (const [m, list0] of groups) {
    if (tracked.has(m) || skip.has(m) || m.length < 3 || list0.length < 2) continue;
    const list = [...list0].sort((a, b) => (a.date < b.date ? -1 : 1));
    const med = median(list.map((e) => e.amount));
    const same = list.filter((e) => Math.abs(e.amount - med) <= Math.max(0.5, med * 0.05)); // subscriptions bill a fixed price
    if (same.length < 2) continue;
    const gaps: number[] = [];
    for (let i = 1; i < same.length; i++) gaps.push((parse(same[i].date).getTime() - parse(same[i - 1].date).getTime()) / DAY);
    const g = median(gaps);
    const cycle: Cycle | null = g >= 6 && g <= 8 ? "weekly" : g >= 26 && g <= 35 ? "monthly" : g >= 84 && g <= 96 ? "quarterly" : g >= 355 && g <= 375 ? "yearly" : null;
    if (!cycle || (cycle === "weekly" && same.length < 3)) continue;
    if (gaps.some((x) => Math.abs(x - g) > Math.max(4, g * 0.2))) continue; // irregular timing
    const last = same[same.length - 1];
    if ((now.getTime() - parse(last.date).getTime()) / DAY > g * 1.6 + 5) continue; // stopped
    out.push({ merchant: m, name: titleCase(m), amount: last.amount, cycle, first: same[0].date, last: last.date, category: last.category === "Uncategorized" ? "Other" : last.category, count: same.length });
  }
  return out.sort((a, b) => perMonth(b) - perMonth(a));
}

export function safeToSpend(st: Settings | null, txns: Txn[], subs: Sub[], idx = byMerchant(txns)) {
  if (!st || st.balance == null || !st.payday) return null;
  const t = today(); let np = parse(st.payday), n = 0;
  while (np <= t && n < 500) np = nth(parse(st.payday), st.pay_cycle, ++n);
  const since = st.balance_date ? parse(st.balance_date) : t;
  const spent = txns.filter((e) => { const d = parse(e.date); return d > since && d <= t; }).reduce((s, e) => s + e.amount, 0);
  const tomorrow = new Date(t.getTime() + DAY); let bills = 0; const due: string[] = [];
  for (const s of subs) for (const d of occurrences(s, tomorrow, np)) if (!paidFor(s, d, idx)) { bills += s.amount; due.push(s.name); }
  const buffer = Number(st.buffer || 0), safe = Number(st.balance) - spent - bills - buffer;
  const days = Math.max(1, Math.round((np.getTime() - t.getTime()) / DAY));
  return { safe, spent, bills, buffer, payday: np, days, due, perDay: safe / days };
}

export function insights(txns: Txn[], subs: Sub[], idx = byMerchant(txns)) {
  const t = today(), m0 = new Date(t.getFullYear(), t.getMonth(), 1), lm = new Date(t.getFullYear(), t.getMonth() - 1, 1);
  const lmCut = new Date(lm.getFullYear(), lm.getMonth(), Math.min(t.getDate(), new Date(lm.getFullYear(), lm.getMonth() + 1, 0).getDate()) + 1);
  const sum = (rs: Row[]) => rs.reduce<Record<string, number>>((o, r) => ((o[r.cat] = (o[r.cat] || 0) + r.amount), o), {});
  const now = sum(rowsBetween(txns, subs, m0, new Date(t.getTime() + DAY), idx)), then = sum(rowsBetween(txns, subs, lm, lmCut, idx));
  const total = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0);
  const changes = [...new Set([...Object.keys(now), ...Object.keys(then)])]
    .map((c) => ({ c, now: now[c] || 0, then: then[c] || 0, diff: (now[c] || 0) - (then[c] || 0) }))
    .filter((x) => Math.abs(x.diff) >= 20 && (x.then === 0 || Math.abs(x.diff) / x.then >= 0.25))
    .sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff)).slice(0, 4);
  return { day: t.getDate(), totalNow: total(now), totalThen: total(then), changes };
}

export const makeMoney = (currency: string) => {
  let f: Intl.NumberFormat;
  try { f = new Intl.NumberFormat(undefined, { style: "currency", currency }); } catch { f = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD" }); }
  return (v: number) => f.format(v);
};
export const dShort = (d: Date) => d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
export const mLabel = (d: Date) => d.toLocaleDateString(undefined, { month: "long", year: "numeric" });
