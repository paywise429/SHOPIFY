import { createHmac, randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import prisma from "../db.server";
import { decrypt } from "../lib/crypto.server";
import { safeRequest } from "../lib/safe-http.server";
import type { SheetCell } from "../lib/sheets";
import { getSheetsConfig, sendSheetsRow } from "./sheets.server";
import { formatPayload, parseMapping, type CrmFormat, type CrmMapping } from "../lib/crm-format";
import { orderCreatedPayload } from "../lib/webhook-payloads";
import { findLocation } from "../lib/algeria.server";

// Forwards orders / abandoned leads to the merchant's external CRM or API.
// Deliveries are stored in the DB and retried by the background loop (jobs.server.ts).

export type WebhookEvent = "order.created" | "lead.abandoned" | "test";
export type DeliveryTarget = "crm" | "sheets";
type QueuedEvent = Exclude<WebhookEvent, "test"> | "sheets.order" | "sheets.lead";
export const MAX_ATTEMPTS = 3;
const BACKOFF_MS = [60_000, 5 * 60_000]; // after attempt 1, after attempt 2
const LEASE_MS = 2 * 60_000;

export type WebhookConfig = {
  url: string;
  method: "POST" | "PUT";
  header: { name: string; value: string } | null;
  secret: string | null;
  sendOrders: boolean;
  sendLeads: boolean;
  format: CrmFormat;
  mapping: CrmMapping;
};

/** Decrypted config, or null when forwarding is disabled / not configured. */
export async function getWebhookConfig(shop: string): Promise<WebhookConfig | null> {
  const s = await prisma.setting.findUnique({ where: { shop } });
  if (!s?.crmEnabled || !s.crmUrl) return null;
  const header = s.crmHeadersEnc ? (JSON.parse(decrypt(s.crmHeadersEnc)) as { name: string; value: string }) : null;
  return {
    url: s.crmUrl,
    method: s.crmMethod === "PUT" ? "PUT" : "POST",
    header,
    secret: s.webhookSecretEnc ? decrypt(s.webhookSecretEnc) : null,
    sendOrders: s.webhookSendOrders,
    // Shopify-webhook presets (Sendibad, generic) have no lead equivalent.
    sendLeads: s.webhookSendLeads && !["sendibad", "shopify"].includes(s.crmFormat),
    format: (["mapping", "sendibad", "shopify"].includes(s.crmFormat) ? s.crmFormat : "default") as CrmFormat,
    mapping: parseMapping(s.crmMapping),
  };
}

/** Hex HMAC-SHA256 of `${timestamp}.${body}`; receivers recompute it to verify the sender. */
export const signPayload = (secret: string, timestamp: string, body: string) =>
  createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");

export async function sendWebhook(cfg: WebhookConfig, event: WebhookEvent, deliveryId: string, payload: unknown) {
  const formatted = formatPayload(cfg.format, cfg.mapping, payload);
  if (formatted === null) {
    return { ok: true, skipped: true, status: null, error: null, sentBody: "", snippet: "" };
  }
  // The signature covers the exact bytes sent, whatever the format.
  const body = JSON.stringify(formatted);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const headers: Record<string, string> = {
    "Content-Type": "application/json; charset=utf-8",
    "User-Agent": "dz-cod-form-webhooks/1",
    "X-DZCOD-Event": event,
    "X-DZCOD-Delivery": deliveryId,
    "X-DZCOD-Timestamp": timestamp,
  };
  if (cfg.secret) headers["X-DZCOD-Signature"] = `sha256=${signPayload(cfg.secret, timestamp, body)}`;
  if (cfg.header) headers[cfg.header.name] = cfg.header.value;
  const res = await safeRequest(cfg.url, { method: cfg.method, headers, body });
  if ("error" in res) return { ok: false, skipped: false, status: null, error: res.error, sentBody: body, snippet: "" };
  const ok = res.status >= 200 && res.status < 300;
  return {
    ok,
    skipped: false,
    status: res.status,
    error: ok ? null : `HTTP ${res.status}: ${res.body.slice(0, 300)}`,
    sentBody: body,
    snippet: res.body.slice(0, 1000),
  };
}

/** Queues a delivery and attempts it immediately (non-blocking for the caller). */
export async function enqueueWebhook(
  shop: string,
  event: QueuedEvent,
  payload: Prisma.InputJsonValue,
  refs: { orderLogId?: string; leadId?: string } = {},
  target: DeliveryTarget = "crm",
) {
  const row = await prisma.webhookDelivery.create({ data: { shop, event, payload, target, ...refs } });
  if (refs.orderLogId) {
    await prisma.orderLog.update({ where: { id: refs.orderLogId }, data: { [statusField(target)]: "pending" } });
  }
  void processDelivery(row.id).catch((e) => console.error(`[cod-form] webhook ${row.id}: ${String(e)}`));
  return row.id;
}

/** Claims and sends one delivery. Safe to call concurrently: only one caller wins the claim. */
export async function processDelivery(id: string) {
  const now = new Date();
  const claim = await prisma.webhookDelivery.updateMany({
    where: { id, status: { in: ["pending", "sending"] }, nextAttemptAt: { lte: now } },
    data: { status: "sending", nextAttemptAt: new Date(now.getTime() + LEASE_MS), attempts: { increment: 1 } },
  });
  if (claim.count !== 1) return;
  const row = await prisma.webhookDelivery.findUniqueOrThrow({ where: { id } });

  let result: { ok: boolean; status: number | null; error: string | null; skipped?: boolean };
  try {
    if (row.target === "sheets") {
      const cfg = await getSheetsConfig(row.shop);
      const p = row.payload as { type: "order" | "lead"; row: SheetCell[] };
      result = cfg
        ? await sendSheetsRow(cfg, p.type, row.id, p.row)
        : { ok: false, status: null, error: "Google Sheets is disabled or has no Web App URL." };
    } else {
      const cfg = await getWebhookConfig(row.shop);
      result = cfg
        ? await sendWebhook(cfg, row.event as WebhookEvent, row.id, row.payload)
        : { ok: false, status: null, error: "Webhook forwarding is disabled or has no URL." };
    }
  } catch (e) {
    result = { ok: false, status: null, error: e instanceof Error ? e.message : String(e) };
  }

  const finalFail = !result.ok && row.attempts >= MAX_ATTEMPTS;
  const status = result.skipped ? "skipped" : result.ok ? "ok" : finalFail ? "failed" : "pending";
  await prisma.webhookDelivery.update({
    where: { id },
    data: {
      status,
      lastStatus: result.status,
      lastError: result.error?.slice(0, 500) ?? null,
      nextAttemptAt: new Date(Date.now() + (BACKOFF_MS[row.attempts - 1] ?? 0)),
    },
  });
  if (row.orderLogId) {
    await prisma.orderLog.update({
      where: { id: row.orderLogId },
      data: { [statusField(row.target as DeliveryTarget)]: status },
    }).catch(() => {});
  }
}

/** Due deliveries (new, waiting for backoff, or abandoned mid-send). */
export async function runDueDeliveries(limit = 20) {
  const due = await prisma.webhookDelivery.findMany({
    where: { status: { in: ["pending", "sending"] }, nextAttemptAt: { lte: new Date() } },
    orderBy: { nextAttemptAt: "asc" },
    take: limit,
    select: { id: true },
  });
  for (const d of due) await processDelivery(d.id).catch(() => {});
}

/** Manual retry from the admin: resets the attempt budget. */
export async function retryDelivery(shop: string, id: string) {
  const res = await prisma.webhookDelivery.updateMany({
    where: { id, shop, status: { in: ["failed", "pending"] } },
    data: { status: "pending", attempts: 0, nextAttemptAt: new Date() },
  });
  if (res.count) await processDelivery(id);
  return res.count === 1;
}

/** Sends a sample order (marked as a test) through the selected format. */
export async function sendTestWebhook(cfg: WebhookConfig, shop: string) {
  const sample = orderCreatedPayload({
    shop,
    orderId: "gid://shopify/Order/0",
    orderName: "#TEST-1001",
    totalAmount: "3400.00",
    currencyCode: "DZD",
    flags: ["test"],
    name: "Test Customer",
    phone: "+213550123456",
    location: findLocation("16", "Bab Ezzouar")!,
    delivery: { type: "home", price: 400 },
    productId: "gid://shopify/Product/0",
    productTitle: "Test product",
    variantId: "gid://shopify/ProductVariant/0",
    variantTitle: "M / Red",
    size: "M",
    color: "Red",
    quantity: 1,
    unitPrice: "3000.00",
    sku: "TEST-SKU",
  });
  return sendWebhook(cfg, "test", `test-${randomUUID()}`, { ...sample, test: true });
}

const statusField = (target: DeliveryTarget) => (target === "sheets" ? "sheetsStatus" : "crmStatus");
