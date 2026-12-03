// One-time move of the old Pocket Ledger artifact's data into Supabase.
// usage: SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/import-artifact.mjs <export-dir> <household-id>
// <export-dir> holds ledger/*.json and meta/settings.json, as saved from the artifact's database.
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

const [dir, hh] = process.argv.slice(2);
if (!dir || !hh) { console.error("usage: node scripts/import-artifact.mjs <export-dir> <household-id>"); process.exit(1); }
const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const docs = readdirSync(`${dir}/ledger`).map((f) => ({ id: f.replace(/\.json$/, ""), ...JSON.parse(readFileSync(`${dir}/ledger/${f}`, "utf8")) }));
const tx = docs.filter((d) => d.kind === "expense" && !d.example).map((d) => ({
  household_id: hh, date: d.date, amount: d.amount, note: d.note ?? "", category: d.category ?? "Uncategorized",
  merchant: d.merchant ?? "", source: d.source === "plaid" ? "plaid" : d.source === "chase" ? "csv" : "manual",
  account: d.account ?? null, external_id: "artifact_" + d.id,
}));
const subs = docs.filter((d) => d.kind === "sub" && !d.example).map((d) => ({
  household_id: hh, name: d.name, amount: d.amount, cycle: d.cycle, category: d.category ?? "Other", first_date: d.date, merchant: d.merchant ?? "",
}));
for (let i = 0; i < tx.length; i += 500) {
  const { error } = await db.from("transactions").upsert(tx.slice(i, i + 500), { onConflict: "household_id,external_id", ignoreDuplicates: true });
  if (error) throw error;
}
if (subs.length) { const { error } = await db.from("subscriptions").insert(subs); if (error) throw error; }
if (existsSync(`${dir}/meta/settings.json`)) {
  const s = JSON.parse(readFileSync(`${dir}/meta/settings.json`, "utf8"));
  await db.from("settings").update({ currency: s.currency ?? "USD", balance: s.balance ?? null, balance_date: s.balanceDate ?? null,
    payday: s.payday ?? null, pay_cycle: s.payCycle ?? "biweekly", buffer: s.buffer ?? 100, dismissed: s.dismissed ?? [] }).eq("household_id", hh);
}
console.log(`Imported ${tx.length} transactions and ${subs.length} subscriptions.`);
