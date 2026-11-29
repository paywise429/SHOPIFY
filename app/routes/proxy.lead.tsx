import type { ActionFunctionArgs } from "react-router";
import { z } from "zod";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { normalizeDzPhone } from "../lib/phone";
import { dbRateLimit, parseBlocklist } from "../lib/antispam.server";
import { upsertLead } from "../models/leads.server";

// Storefront: POST /apps/cod-form/lead — partial form (valid phone) for abandoned-form capture.

const json = (body: unknown, status = 200) => Response.json(body, { status });

const leadSchema = z.object({
  clientToken: z.string().regex(/^[A-Za-z0-9-]{8,64}$/),
  phone: z.string().max(30),
  name: z.string().trim().max(100).optional(),
  wilaya: z.string().regex(/^(\d{2})?$/).optional(),
  commune: z.string().trim().max(100).optional(),
  productId: z.union([z.string(), z.number()]).transform(String).optional(),
  productTitle: z.string().trim().max(255).optional(),
  variantId: z.union([z.string(), z.number()]).transform(String).optional(),
  website: z.string().optional(),
});

export const loader = () => json({ ok: false, error: "method_not_allowed" }, 405);

export const action = async ({ request }: ActionFunctionArgs) => {
  if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);
  const { session } = await authenticate.public.appProxy(request);
  if (!session) return json({ ok: false }, 503);
  const shop = session.shop;

  const settings = await prisma.setting.findUnique({ where: { shop } });
  if (!settings?.leadsEnabled) return json({ ok: false, error: "disabled" });

  const parsed = leadSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return json({ ok: false, error: "invalid" }, 422);
  const d = parsed.data;
  if (d.website) return json({ ok: true }); // honeypot
  const phone = normalizeDzPhone(d.phone);
  if (!phone) return json({ ok: false, error: "invalid_phone" }, 422);
  if (parseBlocklist(settings.phoneBlocklist).has(phone)) return json({ ok: true });

  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!(await dbRateLimit(`lead:${shop}:${ip}`, 30, 10 * 60_000))) return json({ ok: false }, 429);

  // The order for this form may already exist (lead request raced the submit): nothing to capture.
  const ordered = await prisma.orderLog.findUnique({ where: { clientToken: d.clientToken }, select: { shopifyStatus: true } });
  if (ordered && ordered.shopifyStatus !== "failed") return json({ ok: true });

  await upsertLead(shop, {
    clientToken: d.clientToken,
    phone,
    name: d.name,
    wilaya: d.wilaya,
    commune: d.commune,
    productId: d.productId ? `gid://shopify/Product/${d.productId.replace(/\D/g, "")}` : undefined,
    productTitle: d.productTitle,
    variantId: d.variantId ? `gid://shopify/ProductVariant/${d.variantId.replace(/\D/g, "")}` : undefined,
  });
  return json({ ok: true });
};
