import { useEffect, useRef } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { decrypt, encrypt, EncryptionKeyError } from "../lib/crypto.server";
import { getSettingsView, syncStorefrontDefaults } from "../models/settings.server";
import { DEFAULT_BUTTON_TEXT, DEFAULT_TELEGRAM_TEMPLATE, TELEGRAM_PLACEHOLDERS } from "../lib/defaults";
import {
  CHAT_ID_RE,
  renderTemplate,
  SAMPLE_VARS,
  sendTelegramMessage,
  TOKEN_RE,
} from "../services/telegram.server";

type ActionResult =
  | { intent: "save"; ok: true; warning?: string }
  | { intent: "save"; ok: false; errors: Record<string, string> }
  | { intent: "test"; ok: boolean; message: string };

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  return getSettingsView(session.shop);
};

export const action = async ({ request }: ActionFunctionArgs): Promise<ActionResult> => {
  const { session, admin } = await authenticate.admin(request);
  const shop = session.shop;
  const fd = await request.formData();
  const str = (k: string) => String(fd.get(k) ?? "").trim();
  const token = str("telegramToken");
  const chatId = str("telegramChatId");
  const template = String(fd.get("telegramTemplate") ?? "").trim();
  const existing = await prisma.setting.findUnique({ where: { shop } });

  if (str("intent") === "test") {
    let useToken = token;
    try {
      if (!useToken && existing?.telegramTokenEnc) useToken = decrypt(existing.telegramTokenEnc);
    } catch (e) {
      return { intent: "test", ok: false, message: e instanceof Error ? e.message : "Cannot decrypt saved token." };
    }
    const useChat = chatId || existing?.telegramChatId || "";
    if (!useToken || !useChat) {
      return { intent: "test", ok: false, message: "Enter a bot token and chat ID first." };
    }
    const text = renderTemplate(template || DEFAULT_TELEGRAM_TEMPLATE, SAMPLE_VARS);
    const r = await sendTelegramMessage(useToken, useChat, text);
    return r.ok
      ? { intent: "test", ok: true, message: "Test message sent. Check your Telegram chat." }
      : { intent: "test", ok: false, message: r.error };
  }

  const enabled = fd.get("telegramEnabled") !== null;
  const hideBuyButton = fd.get("hideBuyButton") !== null;
  const buttonText = str("buttonText");
  const sizeOptionNames = str("sizeOptionNames");
  const colorOptionNames = str("colorOptionNames");
  const showSwatches = fd.get("showSwatches") !== null;
  const showFormImage = fd.get("showFormImage") !== null;
  const syncThemeGallery = fd.get("syncThemeGallery") !== null;
  const errors: Record<string, string> = {};
  if (sizeOptionNames.length > 300) errors.sizeOptionNames = "Too long.";
  if (colorOptionNames.length > 300) errors.colorOptionNames = "Too long.";
  if (token && !TOKEN_RE.test(token)) errors.telegramToken = "Format should be 123456789:ABC…";
  if (chatId && !CHAT_ID_RE.test(chatId)) errors.telegramChatId = "Use a numeric chat ID (e.g. -1001234567890) or @channel.";
  if (enabled && !token && !existing?.telegramTokenEnc) errors.telegramToken = "Required to enable Telegram.";
  if (enabled && !chatId) errors.telegramChatId = "Required to enable Telegram.";
  if (template.length > 3000) errors.telegramTemplate = "Keep the template under 3000 characters.";
  if (buttonText.length > 60) errors.buttonText = "Keep the button text under 60 characters.";

  let telegramTokenEnc: string | undefined;
  if (token && !errors.telegramToken) {
    try {
      telegramTokenEnc = encrypt(token);
    } catch (e) {
      if (!(e instanceof EncryptionKeyError)) throw e;
      errors.telegramToken = "Server is missing ENCRYPTION_KEY; the token cannot be stored.";
    }
  }
  if (Object.keys(errors).length) return { intent: "save", ok: false, errors };

  const data = {
    telegramEnabled: enabled,
    telegramChatId: chatId || null,
    telegramTemplate: template || null,
    hideBuyButton,
    buttonText: buttonText || null,
    sizeOptionNames: sizeOptionNames || null,
    colorOptionNames: colorOptionNames || null,
    showSwatches,
    showFormImage,
    syncThemeGallery,
    ...(telegramTokenEnc ? { telegramTokenEnc } : {}),
  };
  await prisma.setting.upsert({ where: { shop }, create: { shop, ...data }, update: data });
  const syncError = await syncStorefrontDefaults(admin, {
    hideBuyButton,
    buttonText,
    sizeOptionNames,
    colorOptionNames,
    showSwatches,
    showFormImage,
    syncThemeGallery,
  });
  return syncError
    ? { intent: "save", ok: true, warning: `Saved, but storefront defaults were not published: ${syncError}` }
    : { intent: "save", ok: true };
};

export default function SettingsPage() {
  const s = useLoaderData<typeof loader>();
  const save = useFetcher<ActionResult>();
  const test = useFetcher<ActionResult>();
  const formRef = useRef<HTMLFormElement>(null);
  const shopify = useAppBridge();
  const saving = save.state !== "idle";
  const testing = test.state !== "idle";
  const saveResult = save.data?.intent === "save" ? save.data : undefined;
  const errors = saveResult && !saveResult.ok ? saveResult.errors : {};
  const testResult = test.data?.intent === "test" ? test.data : undefined;

  useEffect(() => {
    if (save.state === "idle" && saveResult?.ok) shopify.toast.show("Settings saved");
  }, [save.state, saveResult, shopify]);

  const runTest = () => {
    if (!formRef.current) return;
    const fd = new FormData(formRef.current);
    fd.set("intent", "test");
    test.submit(fd, { method: "post" });
  };

  return (
    <s-page heading="Settings">
      <save.Form method="post" ref={formRef}>
        <input type="hidden" name="intent" value="save" />

        {saveResult?.ok && saveResult.warning ? (
          <s-banner tone="warning">{saveResult.warning}</s-banner>
        ) : null}
        {saveResult && !saveResult.ok ? (
          <s-banner tone="critical">Fix the highlighted fields and save again.</s-banner>
        ) : null}

        <s-section heading="Telegram notifications">
          <s-stack direction="block" gap="base">
            <s-switch
              label="Send new orders to Telegram"
              name="telegramEnabled"
              value="on"
              {...(s.telegramEnabled ? { checked: true } : {})}
            ></s-switch>
            <s-password-field
              label="Bot token"
              name="telegramToken"
              autocomplete="off"
              placeholder={s.telegramTokenSet ? "•••••••• (saved, leave empty to keep)" : "123456789:ABC…"}
              details="From @BotFather. Stored encrypted and never shown again."
              error={errors.telegramToken}
            ></s-password-field>
            <s-text-field
              label="Chat ID"
              name="telegramChatId"
              value={s.telegramChatId}
              placeholder="-1001234567890"
              details="Your user, group or channel ID. Send /start to the bot (or add it to the group) first."
              error={errors.telegramChatId}
            ></s-text-field>
            <s-text-area
              label="Message template (HTML)"
              name="telegramTemplate"
              rows={8}
              value={s.telegramTemplate || DEFAULT_TELEGRAM_TEMPLATE}
              details={`Placeholders: ${TELEGRAM_PLACEHOLDERS.map((p) => `{{${p}}}`).join(" ")}. Allowed tags: <b> <i> <u> <code> <a>.`}
              error={errors.telegramTemplate}
            ></s-text-area>
            <s-stack direction="inline" gap="base" alignItems="center">
              <s-button onClick={runTest} {...(testing ? { loading: true } : {})}>
                Send test message
              </s-button>
              <s-text color="subdued">Uses the values above, even before saving.</s-text>
            </s-stack>
            {testResult ? (
              <s-banner tone={testResult.ok ? "success" : "critical"}>{testResult.message}</s-banner>
            ) : null}
          </s-stack>
        </s-section>

        <s-section heading="Storefront form">
          <s-stack direction="block" gap="base">
            <s-switch
              label="Hide the theme's Add to cart / Buy now buttons"
              name="hideBuyButton"
              value="on"
              details="Default for every product page. A block can override it in the theme editor."
              {...(s.hideBuyButton ? { checked: true } : {})}
            ></s-switch>
            <s-text-field
              label="Submit button text"
              name="buttonText"
              value={s.buttonText}
              placeholder={DEFAULT_BUTTON_TEXT}
              details="Used when the block's own button text is empty."
              error={errors.buttonText}
            ></s-text-field>
          </s-stack>
        </s-section>

        <s-section heading="Product options (sizes and colors)">
          <s-stack direction="block" gap="base">
            <s-paragraph color="subdued">
              Sizes and colors come from each product&apos;s variants in Shopify. A color shows the image you
              assigned to that variant in Shopify admin (Products → variant → image).
            </s-paragraph>
            <s-text-field
              label="Option names treated as Size"
              name="sizeOptionNames"
              value={s.sizeOptionNames}
              details="Comma-separated, case-insensitive. Shown as size buttons labelled المقاس."
              error={errors.sizeOptionNames}
            ></s-text-field>
            <s-text-field
              label="Option names treated as Color"
              name="colorOptionNames"
              value={s.colorOptionNames}
              details="Comma-separated, case-insensitive. Shown as color buttons labelled اللون."
              error={errors.colorOptionNames}
            ></s-text-field>
            <s-switch
              label="Show the variant image on each color button"
              name="showSwatches"
              value="on"
              {...(s.showSwatches ? { checked: true } : {})}
            ></s-switch>
            <s-switch
              label="Show the product image in the form (changes with the color)"
              name="showFormImage"
              value="on"
              {...(s.showFormImage ? { checked: true } : {})}
            ></s-switch>
            <s-switch
              label="Also switch the theme's main product image"
              name="syncThemeGallery"
              value="on"
              details="Best effort: works with Dawn and most themes that tag gallery media with their media ID."
              {...(s.syncThemeGallery ? { checked: true } : {})}
            ></s-switch>
          </s-stack>
        </s-section>

        <s-section>
          <s-button type="submit" variant="primary" {...(saving ? { loading: true } : {})}>
            Save
          </s-button>
        </s-section>
      </save.Form>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
