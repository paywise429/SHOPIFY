import type { AdminApiContext } from "@shopify/shopify-app-react-router/server";
import prisma from "../db.server";
import type { DeliveryType } from "../lib/defaults";
import { setAppMetafields } from "./settings.server";

export type RateRow = { wilayaCode: string; homePrice: number | null; deskPrice: number | null };

export async function getShippingView(shop: string) {
  const [setting, rows] = await Promise.all([
    prisma.setting.findUnique({ where: { shop }, select: { shippingEnabled: true } }),
    prisma.shippingRate.findMany({ where: { shop } }),
  ]);
  const rates: Record<string, { home: number | null; desk: number | null }> = {};
  for (const r of rows) rates[r.wilayaCode] = { home: r.homePrice, desk: r.deskPrice };
  return { enabled: setting?.shippingEnabled ?? false, rates };
}

export async function saveShipping(shop: string, enabled: boolean, rows: RateRow[]) {
  await prisma.$transaction([
    prisma.setting.upsert({
      where: { shop },
      create: { shop, shippingEnabled: enabled },
      update: { shippingEnabled: enabled },
    }),
    ...rows.map((r) =>
      prisma.shippingRate.upsert({
        where: { shop_wilayaCode: { shop, wilayaCode: r.wilayaCode } },
        create: { shop, ...r },
        update: { homePrice: r.homePrice, deskPrice: r.deskPrice },
      }),
    ),
  ]);
}

/** Compact form for the storefront: {"e":1,"h":{"16":400},"d":{"16":300}} */
export function storefrontPayload(enabled: boolean, rows: RateRow[]) {
  const h: Record<string, number> = {};
  const d: Record<string, number> = {};
  for (const r of rows) {
    if (r.homePrice != null) h[r.wilayaCode] = r.homePrice;
    if (r.deskPrice != null) d[r.wilayaCode] = r.deskPrice;
  }
  return { e: enabled ? 1 : 0, h, d };
}

export const syncShippingMetafield = (admin: AdminApiContext, enabled: boolean, rows: RateRow[]) =>
  setAppMetafields(admin, [
    { key: "shipping", type: "json", value: JSON.stringify(storefrontPayload(enabled, rows)) },
  ]);

export type ShippingQuote =
  | { enabled: false }
  | { enabled: true; type: DeliveryType; price: number | null };

/** Server-side price lookup; the storefront's displayed price is never trusted. */
export async function getShippingQuote(shop: string, wilayaCode: string, type: DeliveryType): Promise<ShippingQuote> {
  const setting = await prisma.setting.findUnique({ where: { shop }, select: { shippingEnabled: true } });
  if (!setting?.shippingEnabled) return { enabled: false };
  const rate = await prisma.shippingRate.findUnique({ where: { shop_wilayaCode: { shop, wilayaCode } } });
  const price = type === "home" ? rate?.homePrice : rate?.deskPrice;
  return { enabled: true, type, price: price ?? null };
}
