import { randomBytes } from "node:crypto";
import prisma from "../db.server";
import { decrypt, encrypt } from "../lib/crypto.server";
import { safeRequest } from "../lib/safe-http.server";
import { SHEETS_URL_RE, type SheetCell } from "../lib/sheets";

// Google Sheets via the merchant's Apps Script Web App. Apps Script answers a POST with a
// 302 to script.googleusercontent.com; only that exact host is followed (see safeRequest).
const GOOGLE_REDIRECT = { allowHosts: ["script.googleusercontent.com"], max: 3 };

export type SheetsConfig = { url: string; token: string; sendOrders: boolean; sendLeads: boolean };
export type SheetsType = "order" | "lead" | "test";

export async function getSheetsConfig(shop: string): Promise<SheetsConfig | null> {
  const s = await prisma.setting.findUnique({ where: { shop } });
  if (!s?.sheetsEnabled || !s.sheetsUrl || !s.sheetsTokenEnc) return null;
  return {
    url: s.sheetsUrl,
    token: decrypt(s.sheetsTokenEnc),
    sendOrders: s.sheetsSendOrders,
    sendLeads: s.sheetsSendLeads,
  };
}

/** The shared token embedded in the merchant's Apps Script (created on first use). */
export async function ensureSheetsToken(shop: string, regenerate = false): Promise<string> {
  const s = await prisma.setting.findUnique({ where: { shop }, select: { sheetsTokenEnc: true } });
  if (s?.sheetsTokenEnc && !regenerate) return decrypt(s.sheetsTokenEnc);
  const token = randomBytes(24).toString("base64url");
  const sheetsTokenEnc = encrypt(token);
  await prisma.setting.upsert({ where: { shop }, create: { shop, sheetsTokenEnc }, update: { sheetsTokenEnc } });
  return token;
}

export async function sendSheetsRow(
  cfg: { url: string; token: string },
  type: SheetsType,
  id: string,
  row: SheetCell[],
): Promise<{ ok: boolean; status: number | null; error: string | null }> {
  if (!SHEETS_URL_RE.test(cfg.url)) {
    return { ok: false, status: null, error: "Not an Apps Script Web App URL (https://script.google.com/macros/s/…/exec)." };
  }
  const res = await safeRequest(
    cfg.url,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": "dz-cod-form-sheets/1" },
      body: JSON.stringify({ token: cfg.token, type, id, row }),
      timeoutMs: 20_000,
    },
    GOOGLE_REDIRECT,
  );
  if ("error" in res) return { ok: false, status: null, error: res.error };
  let reply: { ok?: boolean; error?: string } | null = null;
  try {
    reply = JSON.parse(res.body);
  } catch {
    reply = null;
  }
  if (res.status === 200 && reply?.ok) return { ok: true, status: 200, error: null };
  const error = !reply
    ? `HTTP ${res.status}: Google returned a page instead of JSON. Deploy the script as a Web app with access "Anyone".`
    : reply.error === "bad_token"
      ? "Token mismatch: paste the latest script from this page and deploy a new version."
      : `Apps Script error: ${reply.error ?? `HTTP ${res.status}`}`;
  return { ok: false, status: res.status, error };
}
