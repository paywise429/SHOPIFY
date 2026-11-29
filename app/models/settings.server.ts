import type { Prisma } from "@prisma/client";
import type { AdminApiContext } from "@shopify/shopify-app-react-router/server";
import prisma from "../db.server";

import {
  DEFAULT_BUTTON_TEXT,
  DEFAULT_COLOR_NAMES,
  DEFAULT_SIZE_NAMES,
  parseNames,
} from "../lib/defaults";

export type SettingRow = NonNullable<Awaited<ReturnType<typeof prisma.setting.findUnique>>>;
export type SettingPatch = Omit<Prisma.SettingUncheckedCreateInput, "id" | "shop" | "createdAt" | "updatedAt">;

/** Raw row (or null). Pages pick what they need; never send *Enc fields to the browser. */
export const getSettings = (shop: string) => prisma.setting.findUnique({ where: { shop } });

/** Saves only the given fields; other pages' settings are untouched. */
export const saveSettings = (shop: string, data: SettingPatch) =>
  prisma.setting.upsert({ where: { shop }, create: { shop, ...data }, update: data });

/** Lowercased option names the server treats as Size / Color. */
export async function getOptionNames(shop: string) {
  const s = await prisma.setting.findUnique({
    where: { shop },
    select: { sizeOptionNames: true, colorOptionNames: true },
  });
  return {
    size: parseNames(s?.sizeOptionNames, DEFAULT_SIZE_NAMES),
    color: parseNames(s?.colorOptionNames, DEFAULT_COLOR_NAMES),
  };
}

const APP_INSTALLATION = `#graphql
  query DzCodAppInstallation {
    currentAppInstallation {
      id
    }
  }`;

const METAFIELDS_SET = `#graphql
  mutation DzCodMetafieldsSet($metafields: [MetafieldsSetInput!]!) {
    metafieldsSet(metafields: $metafields) {
      metafields {
        key
        namespace
      }
      userErrors {
        field
        message
      }
    }
  }`;

type AppMetafield = { key: string; type: string; value: string };

/**
 * Writes app-owned metafields on the AppInstallation (namespace "dzcod"),
 * readable in the theme block as app.metafields.dzcod.<key>.
 * Returns an error message, or null on success.
 */
export async function setAppMetafields(admin: AdminApiContext, fields: AppMetafield[]): Promise<string | null> {
  const inst = await admin.graphql(APP_INSTALLATION);
  const instJson = (await inst.json()) as { data?: { currentAppInstallation: { id: string } } };
  const ownerId = instJson.data?.currentAppInstallation.id;
  if (!ownerId) return "Could not resolve app installation.";

  const res = await admin.graphql(METAFIELDS_SET, {
    variables: { metafields: fields.map((f) => ({ ownerId, namespace: "dzcod", ...f })) },
  });
  const json = (await res.json()) as {
    data?: { metafieldsSet: { userErrors: { field?: string[]; message: string }[] } };
  };
  const errors = json.data?.metafieldsSet.userErrors ?? [];
  return errors.length ? errors.map((e) => e.message).join("; ") : null;
}

/**
 * Publishes every storefront-facing setting as app-owned metafields, read from the DB,
 * so each admin page can save its own fields and then republish safely.
 * Secrets never leave the server: only public values (Turnstile site key, pixel IDs).
 */
export async function publishStorefront(admin: AdminApiContext, shop: string): Promise<string | null> {
  const s = await getSettings(shop);
  const buttonText = s?.buttonText || DEFAULT_BUTTON_TEXT;
  return setAppMetafields(admin, [
    { key: "hide_buy_button", type: "boolean", value: String(s?.hideBuyButton ?? true) },
    { key: "button_text", type: "single_line_text_field", value: buttonText },
    {
      key: "variant_ui",
      type: "json",
      value: JSON.stringify({
        s: parseNames(s?.sizeOptionNames, DEFAULT_SIZE_NAMES),
        c: parseNames(s?.colorOptionNames, DEFAULT_COLOR_NAMES),
        sw: (s?.showSwatches ?? true) ? 1 : 0,
        img: (s?.showFormImage ?? true) ? 1 : 0,
        gal: (s?.syncThemeGallery ?? true) ? 1 : 0,
      }),
    },
    { key: "antispam", type: "json", value: JSON.stringify({ ts: s?.turnstileSiteKey || "" }) },
    { key: "leads", type: "json", value: JSON.stringify({ e: s?.leadsEnabled ? 1 : 0 }) },
    {
      key: "sticky",
      type: "json",
      // Empty text = the theme block falls back to its own submit button text.
      value: JSON.stringify({ e: (s?.stickyEnabled ?? true) ? 1 : 0, t: s?.stickyText || "" }),
    },
    { key: "pixels", type: "json", value: JSON.stringify({ fb: s?.metaPixelId || "", tt: s?.tiktokPixelId || "" }) },
  ]);
}
