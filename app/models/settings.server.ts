import type { AdminApiContext } from "@shopify/shopify-app-react-router/server";
import prisma from "../db.server";

import { DEFAULT_BUTTON_TEXT } from "../lib/defaults";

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

/**
 * Publishes storefront defaults as app-owned metafields on the AppInstallation,
 * readable in the theme block as app.metafields.dzcod.*
 */
export async function syncStorefrontDefaults(
  admin: AdminApiContext,
  values: { hideBuyButton: boolean; buttonText: string },
): Promise<string | null> {
  const inst = await admin.graphql(APP_INSTALLATION);
  const instJson = (await inst.json()) as { data?: { currentAppInstallation: { id: string } } };
  const ownerId = instJson.data?.currentAppInstallation.id;
  if (!ownerId) return "Could not resolve app installation.";

  const res = await admin.graphql(METAFIELDS_SET, {
    variables: {
      metafields: [
        {
          ownerId,
          namespace: "dzcod",
          key: "hide_buy_button",
          type: "boolean",
          value: String(values.hideBuyButton),
        },
        {
          ownerId,
          namespace: "dzcod",
          key: "button_text",
          type: "single_line_text_field",
          value: values.buttonText || DEFAULT_BUTTON_TEXT,
        },
      ],
    },
  });
  const json = (await res.json()) as {
    data?: { metafieldsSet: { userErrors: { field?: string[]; message: string }[] } };
  };
  const errors = json.data?.metafieldsSet.userErrors ?? [];
  return errors.length ? errors.map((e) => e.message).join("; ") : null;
}
