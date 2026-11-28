import type { ActionFunctionArgs } from "react-router";
import { Prisma } from "@prisma/client";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { codSubmissionSchema, FIELD_ERRORS } from "../lib/cod-schema.server";
import { rateLimit } from "../lib/rate-limit.server";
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
  const staleMs = 2 * 60_000; // a pending row older than this is treated as crashed
  if (log?.shopifyStatus === "pending" && Date.now() - log.updatedAt.getTime() < staleMs) {
    return json({ ok: false, error: "in_progress" }, 409);
  }

  if (!log) {
    const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
    if (!rateLimit(`${shop}|${ip}`)) return json({ ok: false, error: "rate_limited" }, 429);
    try {
      log = await prisma.orderLog.create({
        data: { shop, clientToken: data.clientToken, payload: data },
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
    const order = await createCodOrder(admin, data, delivery, await getOptionNames(shop));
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
    });
    return json({ ok: true, orderName: order.orderName });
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
