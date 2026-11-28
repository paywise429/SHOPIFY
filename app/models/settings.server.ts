import type { AdminApiContext } from "@shopify/shopify-app-react-router/server";
import prisma from "../db.server";

import {
  DEFAULT_BUTTON_TEXT,
  DEFAULT_COLOR_NAMES,
  DEFAULT_SIZE_NAMES,
  parseNames,
} from "../lib/defaults";

/** Values safe to send to the admin UI: secrets are reduced to a flag. */
export async function getSettingsView(shop: string) {
  const s = await prisma.setting.findUnique({ where: { shop } });
  return {
    telegramEnabled: s?.telegramEnabled ?? false,
    telegramTokenSet: Boolean(s?.telegramTokenEnc),
    telegramChatId: s?.telegramChatId ?? "",
    telegramTemplate: s?.telegramTemplate ?? "",
    hideBuyButton: s?.hideBuyButton ?? true,
    buttonText: s?.buttonText ?? "",
    sizeOptionNames: s?.sizeOptionNames ?? DEFAULT_SIZE_NAMES.join(", "),
    colorOptionNames: s?.colorOptionNames ?? DEFAULT_COLOR_NAMES.join(", "),
    showSwatches: s?.showSwatches ?? true,
    showFormImage: s?.showFormImage ?? true,
    syncThemeGallery: s?.syncThemeGallery ?? true,
    dupCheckEnabled: s?.dupCheckEnabled ?? true,
    rateLimitEnabled: s?.rateLimitEnabled ?? true,
    phoneBlocklist: s?.phoneBlocklist ?? "",
    turnstileSiteKey: s?.turnstileSiteKey ?? "",
    turnstileSecretSet: Boolean(s?.turnstileSecretEnc),
    leadsEnabled: s?.leadsEnabled ?? false,
  };
}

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

export type StorefrontDefaults = {
  hideBuyButton: boolean;
  buttonText: string;
  sizeOptionNames: string;
  colorOptionNames: string;
  showSwatches: boolean;
  showFormImage: boolean;
  syncThemeGallery: boolean;
  turnstileSiteKey: string;
  leadsEnabled: boolean;
};

/**
 * Storefront defaults: buy-button hiding, button text, and how product options render.
 * variant_ui = {"s":[size names],"c":[color names],"sw":1,"img":1,"gal":1}
 */
export const syncStorefrontDefaults = (admin: AdminApiContext, v: StorefrontDefaults) =>
  setAppMetafields(admin, [
    { key: "hide_buy_button", type: "boolean", value: String(v.hideBuyButton) },
    { key: "button_text", type: "single_line_text_field", value: v.buttonText || DEFAULT_BUTTON_TEXT },
    {
      key: "variant_ui",
      type: "json",
      value: JSON.stringify({
        s: parseNames(v.sizeOptionNames, DEFAULT_SIZE_NAMES),
        c: parseNames(v.colorOptionNames, DEFAULT_COLOR_NAMES),
        sw: v.showSwatches ? 1 : 0,
        img: v.showFormImage ? 1 : 0,
        gal: v.syncThemeGallery ? 1 : 0,
      }),
    },
    // Public site key only; the secret never leaves the server.
    { key: "antispam", type: "json", value: JSON.stringify({ ts: v.turnstileSiteKey || "" }) },
    { key: "leads", type: "json", value: JSON.stringify({ e: v.leadsEnabled ? 1 : 0 }) },
  ]);
