import type { AdminApiContext } from "@shopify/shopify-app-react-router/server";
import prisma from "../db.server";
import type { DeliveryMode, DeliveryType } from "../lib/defaults";
import { setAppMetafields } from "./settings.server";

export type RateRow = { wilayaCode: string; homePrice: number | null; deskPrice: number | null };

export async function getShippingView(shop: string) {
  const [setting, rows] = await Promise.all([
    prisma.setting.findUnique({ where: { shop }, select: { shippingEnabled: true, deliveryMode: true } }),
    prisma.shippingRate.findMany({ where: { shop } }),
  ]);
  const rates: Record<string, { home: number | null; desk: number | null }> = {};
  for (const r of rows) rates[r.wilayaCode] = { home: r.homePrice, desk: r.deskPrice };
  return {
    enabled: setting?.shippingEnabled ?? false,
    mode: (setting?.deliveryMode ?? "both") as DeliveryMode,
    rates,
  };
}

export async function saveShipping(shop: string, enabled: boolean, mode: DeliveryMode, rows: RateRow[]) {
  await prisma.$transaction([
    prisma.setting.upsert({
      where: { shop },
      create: { shop, shippingEnabled: enabled, deliveryMode: mode },
      update: { shippingEnabled: enabled, deliveryMode: mode },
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

/** Compact form for the storefront: {"e":1,"m":"both","h":{"16":400},"d":{"16":300}} */
export function storefrontPayload(enabled: boolean, mode: DeliveryMode, rows: RateRow[]) {
  const h: Record<string, number> = {};
  const d: Record<string, number> = {};
  for (const r of rows) {
    if (r.homePrice != null) h[r.wilayaCode] = r.homePrice;
    if (r.deskPrice != null) d[r.wilayaCode] = r.deskPrice;
  }
  return { e: enabled ? 1 : 0, m: mode, h, d };
}

export const syncShippingMetafield = (
  admin: AdminApiContext,
  enabled: boolean,
  mode: DeliveryMode,
  rows: RateRow[],
) =>
  setAppMetafields(admin, [
    { key: "shipping", type: "json", value: JSON.stringify(storefrontPayload(enabled, mode, rows)) },
  ]);

export type ShippingQuote =
  | { enabled: false }
  | { enabled: true; type: DeliveryType; price: number | null };

/**
 * Server-side price lookup; the storefront's displayed price is never trusted.
 * When the shop offers a single delivery mode, that mode is used whatever was requested.
 */
export async function getShippingQuote(
  shop: string,
  wilayaCode: string,
  requested: DeliveryType,
): Promise<ShippingQuote> {
  const setting = await prisma.setting.findUnique({
    where: { shop },
    select: { shippingEnabled: true, deliveryMode: true },
  });
  if (!setting?.shippingEnabled) return { enabled: false };
  const type: DeliveryType = setting.deliveryMode === "home" || setting.deliveryMode === "desk" ? setting.deliveryMode : requested;
  const rate = await prisma.shippingRate.findUnique({ where: { shop_wilayaCode: { shop, wilayaCode } } });
  const price = type === "home" ? rate?.homePrice : rate?.deskPrice;
  return { enabled: true, type, price: price ?? null };
}
