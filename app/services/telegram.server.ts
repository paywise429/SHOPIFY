import prisma from "../db.server";
import { decrypt } from "../lib/crypto.server";
import { DEFAULT_TELEGRAM_TEMPLATE, TELEGRAM_PLACEHOLDERS } from "../lib/defaults";

export { TELEGRAM_PLACEHOLDERS, DEFAULT_TELEGRAM_TEMPLATE };
export type TelegramVars = Record<(typeof TELEGRAM_PLACEHOLDERS)[number], string>;

export const SAMPLE_VARS: TelegramVars = {
  order_name: "#TEST",
  name: "محمد بن علي",
  phone: "+213550123456",
  wilaya: "16 - الجزائر",
  commune: "الجزائر الوسطى",
  product: "Test product <demo>",
  variant: "M / Red",
  size: "M",
  color: "Red",
  quantity: "2",
  delivery: "توصيل للمنزل",
  shipping: "400.00 DZD",
  total: "6,000.00 DZD",
  warning: "",
};

export const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The template is merchant HTML; every substituted value is escaped. */
export function renderTemplate(template: string, vars: TelegramVars): string {
  // Unknown placeholders (e.g. a removed {{note}} in an older saved template) render empty.
  return template.replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (_match, k: string) =>
    k in vars ? escapeHtml(vars[k as keyof TelegramVars].slice(0, 500)) : "",
  );
}

export type SendResult = { ok: true } | { ok: false; error: string };

export const TOKEN_RE = /^\d{5,15}:[A-Za-z0-9_-]{30,64}$/;
export const CHAT_ID_RE = /^(-?\d{1,20}|@[A-Za-z][A-Za-z0-9_]{4,31})$/;

export async function sendTelegramMessage(token: string, chatId: string, text: string): Promise<SendResult> {
  if (!TOKEN_RE.test(token)) return { ok: false, error: "Bot token format looks wrong (expected 123456789:ABC...)." };
  let res: Response;
  try {
    res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: text.slice(0, 4096),
        parse_mode: "HTML",
        disable_web_page_preview: true,
      }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch (e) {
    const timeout = e instanceof Error && e.name === "TimeoutError";
    return { ok: false, error: timeout ? "Telegram did not respond within 10s." : "Could not reach api.telegram.org." };
  }
  const body = (await res.json().catch(() => ({}))) as { ok?: boolean; description?: string };
  if (res.ok && body.ok) return { ok: true };
  const desc = body.description ?? `HTTP ${res.status}`;
  if (res.status === 401 || res.status === 404) return { ok: false, error: `Invalid bot token (${desc}).` };
  if (/chat not found/i.test(desc)) {
    return { ok: false, error: `Chat not found: check the chat ID and send /start to the bot (or add it to the group). (${desc})` };
  }
  if (/can't parse entities/i.test(desc)) return { ok: false, error: `Template has invalid HTML: ${desc}` };
  return { ok: false, error: `Telegram error: ${desc}` };
}

/** Fire-and-forget after an order is created. Never throws. */
export async function notifyTelegramForOrder(shop: string, logId: string, vars: TelegramVars): Promise<void> {
  const setStatus = (telegramStatus: string, error?: string) =>
    prisma.orderLog.update({
      where: { id: logId },
      data: { telegramStatus, ...(error ? { lastError: `telegram: ${error}` } : {}) },
    });
  try {
    const s = await prisma.setting.findUnique({ where: { shop } });
    if (!s?.telegramEnabled || !s.telegramTokenEnc || !s.telegramChatId) {
      await setStatus("skipped");
      return;
    }
    await setStatus("pending");
    const text = renderTemplate(s.telegramTemplate || DEFAULT_TELEGRAM_TEMPLATE, vars);
    const result = await sendTelegramMessage(decrypt(s.telegramTokenEnc), s.telegramChatId, text);
    await setStatus(result.ok ? "ok" : "failed", result.ok ? undefined : result.error);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error(`[cod-form] telegram notify failed for ${shop}: ${message}`);
    await setStatus("failed", message.slice(0, 500)).catch(() => {});
  }
}
