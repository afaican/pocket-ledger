// Shared helpers for the Plaid Edge Functions. Secrets come from Supabase function secrets:
// PLAID_CLIENT_ID, PLAID_SECRET, PLAID_ENV (production|sandbox), APP_URL, CRON_SECRET.
import { createClient, SupabaseClient } from "npm:@supabase/supabase-js@2.120.0";

export const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const env = (k: string) => {
  const v = Deno.env.get(k);
  if (!v) throw new Error(`Missing function secret ${k}`);
  return v;
};

export async function plaid(path: string, body: Record<string, unknown>) {
  const host = (Deno.env.get("PLAID_ENV") ?? "production") === "sandbox" ? "sandbox.plaid.com" : "production.plaid.com";
  const r = await fetch(`https://${host}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "PLAID-CLIENT-ID": env("PLAID_CLIENT_ID"), "PLAID-SECRET": env("PLAID_SECRET") },
    body: JSON.stringify(body),
  });
  const d = await r.json();
  if (d.error_code) throw Object.assign(new Error(d.error_message), { code: d.error_code });
  return d;
}

export const admin = (): SupabaseClient =>
  createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });

// Resolve the signed-in caller and check they belong to the household they name.
export async function caller(req: Request, householdId: string) {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer /, "");
  const db = admin();
  const { data: u, error } = await db.auth.getUser(token);
  if (error || !u.user) throw Object.assign(new Error("Sign in again."), { status: 401 });
  const { data: m } = await db.from("household_members").select("user_id")
    .eq("household_id", householdId).eq("user_id", u.user.id).maybeSingle();
  if (!m) throw Object.assign(new Error("You're not in that household."), { status: 403 });
  return { db, userId: u.user.id };
}
export const appUrl = () => env("APP_URL");
export const cronSecret = () => env("CRON_SECRET");
