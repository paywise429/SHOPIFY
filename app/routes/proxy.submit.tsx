import type { ActionFunctionArgs } from "react-router";
import { Prisma } from "@prisma/client";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { codSubmissionSchema, FIELD_ERRORS } from "../lib/cod-schema.server";
import {
  countRecentPhoneOrders,
  dbRateLimit,
  DUPLICATE_TAG,
  findRecentDuplicate,
  IP_LIMIT,
  MIN_FILL_MS,
  parseBlocklist,
  PHONE_LIMIT,
  verifyTurnstile,
} from "../lib/antispam.server";
import { decrypt } from "../lib/crypto.server";
import { markLeadsConverted } from "../models/leads.server";
import { enqueueWebhook, getWebhookConfig } from "../services/webhooks.server";
import { orderCreatedPayload } from "../lib/webhook-payloads";
import { orderRow } from "../lib/sheets";
import { localPhone } from "../lib/order-format";
import { getSheetsConfig } from "../services/sheets.server";
import { createCodOrder } from "../services/draft-order.server";
import { notifyTelegramForOrder } from "../services/telegram.server";
import { getShippingQuote } from "../models/shipping.server";
import { DELIVERY_LABELS } from "../lib/defaults";
import { getOptionNames } from "../models/settings.server";

const json = (body: unknown, status = 200) => Response.json(body, { status });

export const loader = () => json({ ok: false, error: "method_not_allowed" }, 405);

export const action = async ({ request }: ActionFunctionArgs) => {
  if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);

  // Throws a 400/401 response when the App Proxy signature is invalid.
  const { session, admin } = await authenticate.public.appProxy(request);
  if (!session || !admin) return json({ ok: false, error: "app_not_installed" }, 503);
  const shop = session.shop;

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== "object") throw new Error("not an object");
    body = parsed as Record<string, unknown>;
  } catch {
    return json({ ok: false, error: "invalid_json" }, 400);
  }

  // Honeypot: pretend success, do nothing.
  if (typeof body.website === "string" && body.website.trim() !== "") return json({ ok: true });

  const result = codSubmissionSchema.safeParse(body);
  if (!result.success) {
    const errors: Record<string, string> = {};
    for (const issue of result.error.issues) {
      const field = String(issue.path[0] ?? "form");
      const key = field === "variantId" ? "variant" : field;
      errors[key] ??= FIELD_ERRORS[field] ?? "قيمة غير صحيحة";
    }
    return json({ ok: false, errors }, 422);
  }
  const data = result.data;

  // Delivery price comes from the DB, never from the storefront.
  const quote = await getShippingQuote(shop, data.location.wilayaCode, data.delivery);
  if (quote.enabled && quote.price == null) {
    return json({ ok: false, errors: { delivery: FIELD_ERRORS.delivery } }, 422);
  }
  const delivery = quote.enabled && quote.price != null ? { type: quote.type, price: quote.price } : undefined;

  // Idempotency: same clientToken returns the earlier result.
  let log = await prisma.orderLog.findUnique({ where: { clientToken: data.clientToken } });
  if (log && log.shop !== shop) return json({ ok: false, error: "invalid_token" }, 409);
  if (log?.shopifyStatus === "ok") return json({ ok: true, orderName: log.shopifyOrderName });
  if (log?.shopifyStatus === "blocked") return json({ ok: true });
  const staleMs = 2 * 60_000; // a pending row older than this is treated as crashed
  if (log?.shopifyStatus === "pending" && Date.now() - log.updatedAt.getTime() < staleMs) {
    return json({ ok: false, error: "in_progress" }, 409);
  }

  const settings = await prisma.setting.findUnique({ where: { shop } });
  const flags = new Set((log?.flags ?? "").split(",").filter(Boolean));

  // Anti-spam checks run once per clientToken (a retry of the same submission skips them).
  if (!log) {
    const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";

    // Filled faster than a human could: soft reject, a real customer simply resubmits.
    if (data.t != null && data.t < MIN_FILL_MS) return json({ ok: false, error: "too_fast" }, 422);

    // Blocklisted phone: record it, pretend success so pranksters get no signal.
    if (parseBlocklist(settings?.phoneBlocklist).has(data.phone)) {
      await prisma.orderLog
        .create({
          data: {
            shop,
            clientToken: data.clientToken,
            phone: data.phone,
            payload: data,
            shopifyStatus: "blocked",
            flags: "blocklisted",
          },
        })
        .catch(() => {});
      return json({ ok: true });
    }

    if (settings?.rateLimitEnabled ?? true) {
      if (!(await dbRateLimit(`ip:${shop}:${ip}`, IP_LIMIT.max, IP_LIMIT.windowMs))) {
        return json({ ok: false, error: "rate_limited" }, 429);
      }
      if ((await countRecentPhoneOrders(shop, data.phone)) >= PHONE_LIMIT.max) {
        return json({ ok: false, error: "rate_limited" }, 429);
      }
    }

    if (settings?.turnstileSiteKey && settings.turnstileSecretEnc) {
      if (!data.turnstile) return json({ ok: false, errors: { captcha: FIELD_ERRORS.captcha } }, 422);
      const check = await verifyTurnstile(decrypt(settings.turnstileSecretEnc), data.turnstile, ip);
      if (check === "failed") return json({ ok: false, errors: { captcha: FIELD_ERRORS.captcha } }, 422);
      if (check === "unreachable") flags.add("captcha-unverified"); // fail open, but flag it
    }

    try {
      log = await prisma.orderLog.create({
        data: { shop, clientToken: data.clientToken, phone: data.phone, payload: data },
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
        return json({ ok: false, error: "in_progress" }, 409);
      }
      throw e;
    }
  } else {
    await prisma.orderLog.update({ where: { id: log.id }, data: { shopifyStatus: "pending" } });
  }

  try {
    const logId = log.id;
    let warning = "";
    const order = await createCodOrder(admin, data, {
      delivery,
      optionNames: await getOptionNames(shop),
      beforeCreate: async (productId) => {
        await prisma.orderLog.update({ where: { id: logId }, data: { productId } });
        const noteLines: string[] = [];
        if (settings?.dupCheckEnabled ?? true) {
          const previous = await findRecentDuplicate(shop, data.phone, productId);
          if (previous) {
            flags.add(DUPLICATE_TAG);
            noteLines.push(`⚠️ Doublon possible: ${previous} (même téléphone, même produit, < 24h)`);
            warning = `⚠️ طلب مكرر محتمل (${previous})`;
          }
        }
        return { tags: [...flags], noteLines };
      },
    });
    if (!order.ok) {
      await prisma.orderLog.update({
        where: { id: log.id },
        data: { shopifyStatus: "failed", lastError: order.error, attempts: { increment: 1 } },
      });
      if (order.reason === "variant_unavailable") {
        return json({ ok: false, errors: { variant: FIELD_ERRORS.variantId } }, 422);
      }
      return json({ ok: false, error: "order_failed" }, 502);
    }
    await prisma.orderLog.update({
      where: { id: log.id },
      data: {
        shopifyStatus: "ok",
        shopifyOrderId: order.orderId,
        shopifyOrderName: order.orderName,
        flags: flags.size ? [...flags].join(",") : null,
        lastError: null,
        attempts: { increment: 1 },
      },
    });
    // Non-blocking: the customer gets the response without waiting for Telegram.
    const loc = data.location;
    void notifyTelegramForOrder(shop, log.id, {
      order_name: order.orderName,
      name: data.name,
      phone: data.phone,
      wilaya: `${loc.wilayaCode} - ${loc.wilayaAr}`,
      commune: loc.communeAr,
      product: order.productTitle,
      variant: order.variantTitle === "Default Title" ? "-" : order.variantTitle,
      size: order.size || "-",
      color: order.color || "-",
      quantity: String(data.quantity),
      delivery: delivery ? DELIVERY_LABELS[delivery.type].ar : "-",
      shipping: order.shipping,
      total: order.total,
      warning,
    });

    // Also non-blocking: close the abandoned-form lead and forward to the external CRM / API.
    const logRef = log.id;
    void (async () => {
      await markLeadsConverted(shop, data.clientToken, data.phone, order.orderName);

      const sheets = await getSheetsConfig(shop).catch(() => null);
      if (sheets?.sendOrders) {
        const loc = data.location;
        const row = orderRow({
          date: new Date(),
          orderName: order.orderName,
          name: data.name,
          phoneLocal: localPhone(data.phone),
          wilaya: `${loc.wilayaCode} - ${loc.wilayaFr} (${loc.wilayaAr})`,
          commune: `${loc.communeFr} (${loc.communeAr})`,
          delivery,
          product: order.productTitle,
          variant: order.variantTitle,
          quantity: data.quantity,
          total: Number(order.totalAmount),
          tags: ["COD", ...flags],
        });
        await enqueueWebhook(shop, "sheets.order", { type: "order", row }, { orderLogId: logRef }, "sheets");
      }

      const cfg = await getWebhookConfig(shop);
      if (!cfg?.sendOrders) return;
      const payload = orderCreatedPayload({
        shop,
        orderId: order.orderId,
        orderName: order.orderName,
        totalAmount: order.totalAmount,
        currencyCode: order.currencyCode,
        flags: [...flags],
        name: data.name,
        phone: data.phone,
        location: data.location,
        delivery,
        productId: order.productId,
        productTitle: order.productTitle,
        variantId: order.variantId,
        variantTitle: order.variantTitle,
        size: order.size,
        color: order.color,
        quantity: data.quantity,
        unitPrice: order.unitPrice,
        sku: order.sku,
      });
      await enqueueWebhook(shop, "order.created", payload, { orderLogId: logRef });
    })().catch((e) => console.error(`[cod-form] post-order tasks failed for ${shop}: ${String(e)}`));

    // total/currency let the storefront report the real order value to ad pixels.
    return json({ ok: true, orderName: order.orderName, total: order.totalAmount, currency: order.currencyCode });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error(`[cod-form] order creation failed for ${shop}: ${message}`);
    await prisma.orderLog.update({
      where: { id: log.id },
      data: { shopifyStatus: "failed", lastError: message.slice(0, 1000), attempts: { increment: 1 } },
    });
    return json({ ok: false, error: "order_failed" }, 502);
  }
};
