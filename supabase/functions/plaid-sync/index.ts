// Sync bank transactions. Called two ways:
//  - by a signed-in member for their household ("Sync now" button), body {householdId}
//  - by the daily GitHub Actions job with header x-cron-secret, which syncs every household.
import { admin, caller, cors, cronSecret, json } from "../_shared/plaid.ts";
import { syncHousehold } from "./sync.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    if (req.headers.get("x-cron-secret")) {
      if (req.headers.get("x-cron-secret") !== cronSecret()) return json({ error: "Wrong cron secret" }, 403);
      const db = admin();
      const { data } = await db.from("plaid_items").select("household_id");
      const results: Record<string, unknown> = {};
      for (const hh of new Set((data ?? []).map((r) => r.household_id))) results[hh] = await syncHousehold(db, hh);
      return json({ results });
    }
    const { householdId } = await req.json();
    const { db } = await caller(req, householdId);
    return json(await syncHousehold(db, householdId));
  } catch (e) {
    return json({ error: (e as Error).message }, (e as { status?: number }).status ?? 500);
  }
});
