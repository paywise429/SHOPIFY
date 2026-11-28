import prisma from "../db.server";
import { normalizeDzPhone } from "./phone";

export const MIN_FILL_MS = 2_000;
export const IP_LIMIT = { max: 5, windowMs: 10 * 60_000 };
export const PHONE_LIMIT = { max: 5, windowMs: 24 * 60 * 60_000 };
export const DUPLICATE_WINDOW_MS = 24 * 60 * 60_000;
export const DUPLICATE_TAG = "suspected-duplicate";

/**
 * DB-backed sliding-window limiter: records a hit and returns false when the
 * key already has `max` hits inside the window. Old rows are pruned occasionally.
 */
export async function dbRateLimit(key: string, max: number, windowMs: number): Promise<boolean> {
  const since = new Date(Date.now() - windowMs);
  const count = await prisma.rateLimitHit.count({ where: { key, createdAt: { gte: since } } });
  if (count >= max) return false;
  await prisma.rateLimitHit.create({ data: { key } });
  if (Math.random() < 0.02) {
    await prisma.rateLimitHit
      .deleteMany({ where: { createdAt: { lt: new Date(Date.now() - 24 * 60 * 60_000) } } })
      .catch(() => {});
  }
  return true;
}

/** Orders already accepted for this phone in the last 24h (any product). */
export const countRecentPhoneOrders = (shop: string, phone: string) =>
  prisma.orderLog.count({
    where: {
      shop,
      phone,
      shopifyStatus: "ok",
      createdAt: { gte: new Date(Date.now() - PHONE_LIMIT.windowMs) },
    },
  });

/** Most recent order (name) with the same phone and product within 24h, if any. */
export async function findRecentDuplicate(shop: string, phone: string, productId: string) {
  const row = await prisma.orderLog.findFirst({
    where: {
      shop,
      phone,
      productId,
      shopifyStatus: "ok",
      createdAt: { gte: new Date(Date.now() - DUPLICATE_WINDOW_MS) },
    },
    orderBy: { createdAt: "desc" },
    select: { shopifyOrderName: true },
  });
  return row ? row.shopifyOrderName ?? "?" : null;
}

/** Textarea (one per line, or comma-separated) -> set of normalized +213… numbers. */
export function parseBlocklist(raw: string | null | undefined): Set<string> {
  const out = new Set<string>();
  for (const line of (raw ?? "").split(/[\n,،;]+/)) {
    const p = normalizeDzPhone(line.trim());
    if (p) out.add(p);
  }
  return out;
}

export type TurnstileResult = "ok" | "failed" | "unreachable";

/** Cloudflare Turnstile server-side verification. */
export async function verifyTurnstile(secret: string, token: string, ip?: string): Promise<TurnstileResult> {
  try {
    const body = new URLSearchParams({ secret, response: token });
    if (ip) body.set("remoteip", ip);
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      body,
      signal: AbortSignal.timeout(5_000),
    });
    const json = (await res.json()) as { success?: boolean };
    return json.success ? "ok" : "failed";
  } catch {
    return "unreachable";
  }
}
