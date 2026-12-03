// Bank CSV import, tuned for Chase "Download account activity" files (checking and credit card).
import { merchantKey } from "./finance";

const CHASE_MAP: Record<string, string> = { "Food & Drink": "Dining", Groceries: "Groceries", Gas: "Transport", Automotive: "Transport", Travel: "Travel", Shopping: "Shopping", Entertainment: "Entertainment", "Health & Wellness": "Health", "Bills & Utilities": "Utilities", Home: "Housing", Personal: "Personal", "Gifts & Donations": "Gifts", "Fees & Adjustments": "Fees", Education: "Other", "Professional Services": "Other" };

export function parseCSV(text: string) {
  const rows: string[][] = []; let row: string[] = [], f = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ",") { row.push(f); f = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(f); f = ""; if (row.some((x) => x.trim())) rows.push(row); row = []; }
    else f += c;
  }
  row.push(f); if (row.some((x) => x.trim())) rows.push(row);
  return rows;
}
const pad = (n: number) => String(n).padStart(2, "0");
function toISO(s: string) {
  s = s.trim(); let m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (m) return `${m[3].length === 2 ? "20" + m[3] : m[3]}-${pad(+m[1])}-${pad(+m[2])}`;
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? m[0] : null;
}
async function sha(s: string) {
  const b = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(s));
  return "csv_" + [...new Uint8Array(b)].slice(0, 8).map((x) => x.toString(16).padStart(2, "0")).join("");
}
const num = (s?: string) => parseFloat(String(s ?? "").replace(/[$,]/g, ""));

export async function readBankCSV(text: string, skipTransfers: boolean) {
  const rows = parseCSV(text);
  if (rows.length < 2) throw new Error("That file has no transactions.");
  const H = rows[0].map((h) => h.trim().toLowerCase());
  const col = (...n: string[]) => { for (const x of n) { const i = H.indexOf(x); if (i >= 0) return i; } return -1; };
  const iDate = col("transaction date", "posting date", "date", "post date"), iDesc = col("description", "payee", "merchant", "name"),
    iAmt = col("amount"), iType = col("type"), iCat = col("category"), iDebit = col("debit"), iCredit = col("credit");
  if (iDate < 0 || iDesc < 0 || (iAmt < 0 && iDebit < 0))
    throw new Error("Couldn't find date, description and amount columns. Download the CSV from Chase's “Download account activity”.");
  const xferRe = /payment thank you|autopay|credit crd|epay|online transfer|transfer (to|from)|zelle payment from|directpay|automatic payment/i, xferTypes = /^(payment|acct_xfer|loan_pmt)$/i;
  const out: { date: string; amount: number; note: string; category: string; merchant: string; external_id: string }[] = [];
  let skipped = 0, income = 0;
  for (const r of rows.slice(1)) {
    const date = toISO(r[iDate] || ""), desc = (r[iDesc] || "").trim(); if (!date || !desc) continue;
    const amt = iAmt >= 0 ? num(r[iAmt]) : -(num(r[iDebit]) || 0) + (num(r[iCredit]) || 0);
    if (isNaN(amt)) continue;
    if (skipTransfers && (xferRe.test(desc) || xferTypes.test(iType >= 0 ? (r[iType] || "").trim() : ""))) { skipped++; continue; }
    if (amt >= 0) { income++; continue; }
    out.push({ date, amount: Math.round(-amt * 100) / 100, note: desc, category: CHASE_MAP[iCat >= 0 ? (r[iCat] || "").trim() : ""] || "Uncategorized",
      merchant: merchantKey(desc), external_id: await sha(`${date}|${amt.toFixed(2)}|${desc.toLowerCase()}`) });
  }
  return { rows: out, skipped, income };
}
