// Creates a Plaid Hosted Link session so a household member can connect a bank.
// Hosted Link works on phones and desktops alike, including Chase's own sign-in page.
import { appUrl, caller, cors, json, plaid } from "../_shared/plaid.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const { householdId } = await req.json();
    const { db, userId } = await caller(req, householdId);
    const t = await plaid("/link/token/create", {
      client_name: "Pocket Ledger",
      user: { client_user_id: userId },
      products: ["transactions"],
      transactions: { days_requested: 180 },
      country_codes: ["US"],
      language: "en",
      hosted_link: { completion_redirect_uri: `${appUrl()}?bank=done` },
    });
    await db.from("plaid_link_sessions").insert({ link_token: t.link_token, household_id: householdId, created_by: userId });
    return json({ url: t.hosted_link_url });
  } catch (e) {
    return json({ error: (e as Error).message }, (e as { status?: number }).status ?? 500);
  }
});
