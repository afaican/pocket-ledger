// Loads one household's ledger and keeps it live as family members change things.
import { useCallback, useEffect, useState } from "react";
import { supabase } from "./supabase";
import type { Settings, Sub, Txn } from "./finance";

export interface Bank { id: string; institution: string; status: string; last_sync: string | null }

async function allRows<T>(table: string, hh: string, select = "*"): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from(table).select(select).eq("household_id", hh).range(from, from + 999);
    if (error) throw error;
    out.push(...((data ?? []) as T[]));
    if (!data || data.length < 1000) return out;
  }
}
const num = <T extends { amount: unknown }>(r: T) => ({ ...r, amount: Number(r.amount) });

export function useLedger(hh: string | null) {
  const [txns, setTxns] = useState<Txn[]>([]);
  const [subs, setSubs] = useState<Sub[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [banks, setBanks] = useState<Bank[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    if (!hh) return;
    try {
      const [t, s, st, b] = await Promise.all([
        allRows<Txn>("transactions", hh, "id,date,amount,note,category,merchant,source,account"),
        allRows<Sub>("subscriptions", hh),
        supabase.from("settings").select("*").eq("household_id", hh).maybeSingle(),
        supabase.from("bank_connections").select("id,institution,status,last_sync").eq("household_id", hh),
      ]);
      setTxns(t.map(num)); setSubs(s.map(num));
      if (st.data) setSettings({ ...st.data, balance: st.data.balance == null ? null : Number(st.data.balance), buffer: Number(st.data.buffer) });
      setBanks((b.data ?? []) as Bank[]); setError(null);
    } catch (e) { setError((e as Error).message); }
    finally { setLoading(false); }
  }, [hh]);

  useEffect(() => {
    if (!hh) return;
    setLoading(true); reload();
    let timer: number | undefined;
    const soon = () => { clearTimeout(timer); timer = window.setTimeout(reload, 400); }; // batch bursts (imports, syncs)
    const ch = supabase.channel("hh-" + hh)
      .on("postgres_changes", { event: "*", schema: "public", table: "transactions", filter: `household_id=eq.${hh}` }, soon)
      .on("postgres_changes", { event: "*", schema: "public", table: "subscriptions", filter: `household_id=eq.${hh}` }, soon)
      .on("postgres_changes", { event: "*", schema: "public", table: "settings", filter: `household_id=eq.${hh}` }, soon)
      .subscribe();
    const onFocus = () => document.visibilityState === "visible" && reload();
    document.addEventListener("visibilitychange", onFocus);
    return () => { supabase.removeChannel(ch); document.removeEventListener("visibilitychange", onFocus); clearTimeout(timer); };
  }, [hh, reload]);

  return { txns, subs, settings, banks, loading, error, reload, setTxns, setSubs, setSettings };
}
export type Ledger = ReturnType<typeof useLedger>;
