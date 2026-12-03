// Pull new transactions and balances for one bank connection into its household's ledger.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.120.0";
import { plaid } from "../_shared/plaid.ts";

const DETAILED: Record<string, string> = {
  FOOD_AND_DRINK_GROCERIES: "Groceries", GENERAL_MERCHANDISE_ONLINE_MARKETPLACES: "Shopping", RENT_AND_UTILITIES_RENT: "Housing",
  ENTERTAINMENT_TV_AND_MOVIES: "Entertainment", ENTERTAINMENT_MUSIC_AND_AUDIO: "Entertainment", GENERAL_SERVICES_INSURANCE: "Utilities",
};
const PRIMARY: Record<string, string> = {
  FOOD_AND_DRINK: "Dining", GENERAL_MERCHANDISE: "Shopping", TRANSPORTATION: "Transport", TRAVEL: "Travel", RENT_AND_UTILITIES: "Utilities",
  ENTERTAINMENT: "Entertainment", MEDICAL: "Health", PERSONAL_CARE: "Personal", HOME_IMPROVEMENT: "Housing", BANK_FEES: "Fees",
  GOVERNMENT_AND_NON_PROFIT: "Gifts", GENERAL_SERVICES: "Other",
};
const SKIP = new Set(["TRANSFER_IN", "TRANSFER_OUT", "LOAN_PAYMENTS", "INCOME"]);

export function merchantKey(desc: string) {
  return String(desc || "").toLowerCase().replace(/'/g, "")
    .replace(/^(sq|tst|pp|sp|py|paypal|dd|bt)\s*\*\s*/, "").replace(/[#*].*$/, "")
    .replace(/\b(www\.|\.com|inc|llc|ltd)\b/g, "").replace(/[0-9]+/g, " ").replace(/[^a-z& ]/g, " ")
    .replace(/\s+/g, " ").trim().split(" ").slice(0, 3).join(" ");
}

export async function syncItem(db: SupabaseClient, item: any) {
  let cursor: string | undefined = item.cursor ?? undefined;
  const upserts: any[] = [], removes: string[] = [];
  let tries = 0;
  try {
    while (true) {
      const d = await plaid("/transactions/sync", { access_token: item.access_token, count: 500, ...(cursor ? { cursor } : {}) });
      if (!cursor && !d.added.length && d.transactions_update_status === "NOT_READY" && tries++ < 6) {
        await new Promise((r) => setTimeout(r, 5000)); continue; // first pull still running at Plaid
      }
      for (const t of [...d.added, ...d.modified]) {
        const pfc = t.personal_finance_category ?? {};
        if (t.pending || t.amount <= 0 || SKIP.has(pfc.primary)) { removes.push(t.transaction_id); continue; }
        const name = t.merchant_name || t.name;
        upserts.push({
          household_id: item.household_id, external_id: t.transaction_id, source: "plaid",
          date: t.authorized_date || t.date, amount: Math.round(t.amount * 100) / 100, note: name,
          category: DETAILED[pfc.detailed] || PRIMARY[pfc.primary] || "Uncategorized",
          merchant: merchantKey(name), account: String(t.account_id).slice(-4),
        });
      }
      for (const t of d.removed) removes.push(t.transaction_id);
      cursor = d.next_cursor;
      if (!d.has_more) break;
    }
    // New rows get Plaid's category; existing rows keep whatever category the family chose.
    const ids = upserts.map((u) => u.external_id);
    const existing = new Set<string>();
    for (let i = 0; i < ids.length; i += 500) {
      const { data } = await db.from("transactions").select("external_id").eq("household_id", item.household_id).in("external_id", ids.slice(i, i + 500));
      data?.forEach((r) => existing.add(r.external_id));
    }
    const fresh = upserts.filter((u) => !existing.has(u.external_id));
    for (let i = 0; i < fresh.length; i += 500) await db.from("transactions").insert(fresh.slice(i, i + 500));
    for (const u of upserts.filter((u) => existing.has(u.external_id)))
      await db.from("transactions").update({ date: u.date, amount: u.amount, note: u.note })
        .eq("household_id", item.household_id).eq("external_id", u.external_id);
    for (let i = 0; i < removes.length; i += 500)
      await db.from("transactions").delete().eq("household_id", item.household_id).in("external_id", removes.slice(i, i + 500));

    const acc = (await plaid("/accounts/get", { access_token: item.access_token })).accounts as any[];
    const balance = acc.filter((a) => a.type === "depository")
      .reduce((s, a) => s + (a.balances.available ?? a.balances.current ?? 0), 0);
    await db.from("plaid_items").update({ cursor, status: "ok", last_sync: new Date().toISOString() }).eq("id", item.id);
    return { added: fresh.length, removed: removes.length, balance };
  } catch (e) {
    const code = (e as { code?: string }).code ?? "error";
    await db.from("plaid_items").update({ status: code === "ITEM_LOGIN_REQUIRED" ? "reconnect" : code }).eq("id", item.id);
    throw e;
  }
}

// Sync every connection of a household and store the combined checking balance.
export async function syncHousehold(db: SupabaseClient, householdId: string) {
  const { data: items } = await db.from("plaid_items").select("*").eq("household_id", householdId);
  let balance = 0, added = 0; const problems: string[] = [];
  for (const it of items ?? []) {
    try { const r = await syncItem(db, it); balance += r.balance; added += r.added; }
    catch (e) { problems.push(`${it.institution}: ${(e as Error).message}`); }
  }
  if (items?.length && problems.length < items.length) {
    await db.from("settings").update({ balance: Math.round(balance * 100) / 100, balance_date: new Date().toISOString().slice(0, 10), balance_source: "bank" })
      .eq("household_id", householdId);
  }
  return { added, problems };
}
