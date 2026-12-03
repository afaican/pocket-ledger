// After the member finishes Plaid Hosted Link, turn each finished session into a saved bank connection,
// then run a first sync.
import { caller, cors, json, plaid } from "../_shared/plaid.ts";
import { syncItem } from "../plaid-sync/sync.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const { householdId } = await req.json();
    const { db, userId } = await caller(req, householdId);
    const { data: sessions } = await db.from("plaid_link_sessions").select("link_token").eq("household_id", householdId);
    const added: string[] = [];
    for (const s of sessions ?? []) {
      const got = await plaid("/link/token/get", { link_token: s.link_token });
      const finished = (got.link_sessions ?? []).filter((x: any) => x.finished_at);
      for (const ls of finished) {
        for (const r of ls.results?.item_add_results ?? []) {
          if (!r.public_token) continue;
          const ex = await plaid("/item/public_token/exchange", { public_token: r.public_token });
          const { data: item } = await db.from("plaid_items").upsert({
            household_id: householdId, item_id: ex.item_id, access_token: ex.access_token,
            institution: r.institution?.name ?? "Bank", created_by: userId,
          }, { onConflict: "item_id" }).select().single();
          if (item) { await syncItem(db, item); added.push(item.institution); }
        }
      }
      // Drop sessions that finished or are older than a day.
      const old = Date.now() - 864e5;
      if (finished.length || new Date(got.created_at ?? 0).getTime() < old)
        await db.from("plaid_link_sessions").delete().eq("link_token", s.link_token);
    }
    return json({ added });
  } catch (e) {
    return json({ error: (e as Error).message }, (e as { status?: number }).status ?? 500);
  }
});
