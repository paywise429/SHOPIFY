import { useEffect, useRef } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { decrypt, encrypt, EncryptionKeyError } from "../lib/crypto.server";
import { normalizeDzPhone } from "../lib/phone";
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
  const dupCheckEnabled = fd.get("dupCheckEnabled") !== null;
  const rateLimitEnabled = fd.get("rateLimitEnabled") !== null;
  const leadsEnabled = fd.get("leadsEnabled") !== null;
  const phoneBlocklist = String(fd.get("phoneBlocklist") ?? "").trim();
  const turnstileSiteKey = str("turnstileSiteKey");
  const turnstileSecret = str("turnstileSecret");
  const errors: Record<string, string> = {};
  const badPhones = phoneBlocklist
    .split(/[\n,،;]+/)
    .map((l) => l.trim())
    .filter((l) => l && !normalizeDzPhone(l));
  if (badPhones.length) errors.phoneBlocklist = `Not valid Algerian numbers: ${badPhones.slice(0, 5).join(", ")}`;
  if (phoneBlocklist.length > 20_000) errors.phoneBlocklist = "Blocklist is too long.";
  if (turnstileSiteKey && !/^[A-Za-z0-9_-]{10,100}$/.test(turnstileSiteKey)) {
    errors.turnstileSiteKey = "This doesn't look like a Turnstile site key.";
  }
  if (turnstileSecret && !/^[A-Za-z0-9_-]{10,100}$/.test(turnstileSecret)) {
    errors.turnstileSecret = "This doesn't look like a Turnstile secret key.";
  }
  if (turnstileSiteKey && !turnstileSecret && !existing?.turnstileSecretEnc) {
    errors.turnstileSecret = "Required when a site key is set.";
  }
  if (sizeOptionNames.length > 300) errors.sizeOptionNames = "Too long.";
  if (colorOptionNames.length > 300) errors.colorOptionNames = "Too long.";
  if (token && !TOKEN_RE.test(token)) errors.telegramToken = "Format should be 123456789:ABC…";
  if (chatId && !CHAT_ID_RE.test(chatId)) errors.telegramChatId = "Use a numeric chat ID (e.g. -1001234567890) or @channel.";
  if (enabled && !token && !existing?.telegramTokenEnc) errors.telegramToken = "Required to enable Telegram.";
  if (enabled && !chatId) errors.telegramChatId = "Required to enable Telegram.";
  if (template.length > 3000) errors.telegramTemplate = "Keep the template under 3000 characters.";
  if (buttonText.length > 60) errors.buttonText = "Keep the button text under 60 characters.";

  let telegramTokenEnc: string | undefined;
  let turnstileSecretEnc: string | undefined;
  try {
    if (token && !errors.telegramToken) telegramTokenEnc = encrypt(token);
    if (turnstileSecret && !errors.turnstileSecret) turnstileSecretEnc = encrypt(turnstileSecret);
  } catch (e) {
    if (!(e instanceof EncryptionKeyError)) throw e;
    errors[token ? "telegramToken" : "turnstileSecret"] = "Server is missing ENCRYPTION_KEY; secrets cannot be stored.";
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
    dupCheckEnabled,
    rateLimitEnabled,
    leadsEnabled,
    phoneBlocklist: phoneBlocklist || null,
    turnstileSiteKey: turnstileSiteKey || null,
    ...(telegramTokenEnc ? { telegramTokenEnc } : {}),
    ...(turnstileSecretEnc ? { turnstileSecretEnc } : {}),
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
    turnstileSiteKey,
    leadsEnabled,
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

        <s-section heading="Abandoned-form capture">
          <s-stack direction="block" gap="base">
            <s-switch
              label="Save partially filled forms as leads"
              name="leadsEnabled"
              value="on"
              details="Once a valid phone number is typed, name, phone, wilaya and product are saved (shown in Leads). The form shows a one-line notice. Leads are deleted after 90 days."
              {...(s.leadsEnabled ? { checked: true } : {})}
            ></s-switch>
          </s-stack>
        </s-section>

        <s-section heading="Anti-spam">
          <s-stack direction="block" gap="base">
            <s-switch
              label="Flag repeat orders (same phone + same product within 24 hours)"
              name="dupCheckEnabled"
              value="on"
              details="The order is still created, tagged suspected-duplicate and marked in the note and Telegram. Turn off while testing."
              {...(s.dupCheckEnabled ? { checked: true } : {})}
            ></s-switch>
            <s-switch
              label="Rate limits"
              name="rateLimitEnabled"
              value="on"
              details="Max 5 submissions per IP per 10 minutes and 5 orders per phone per 24 hours. Turn off while testing."
              {...(s.rateLimitEnabled ? { checked: true } : {})}
            ></s-switch>
            <s-text-area
              label="Blocked phone numbers"
              name="phoneBlocklist"
              rows={4}
              value={s.phoneBlocklist}
              placeholder={"0550123456\n0661234567"}
              details="One per line. These customers see a normal success message, but no order is created."
              error={errors.phoneBlocklist}
            ></s-text-area>
            <s-paragraph color="subdued">
              Optional: Cloudflare Turnstile (an invisible captcha). Leave the site key empty to keep it off; turn it
              on only if you get bot spam, because it adds a check for every customer.
            </s-paragraph>
            <s-text-field
              label="Turnstile site key"
              name="turnstileSiteKey"
              value={s.turnstileSiteKey}
              autocomplete="off"
              error={errors.turnstileSiteKey}
            ></s-text-field>
            <s-password-field
              label="Turnstile secret key"
              name="turnstileSecret"
              autocomplete="off"
              placeholder={s.turnstileSecretSet ? "•••••••• (saved, leave empty to keep)" : ""}
              details="Stored encrypted. Clear the site key above to disable Turnstile."
              error={errors.turnstileSecret}
            ></s-password-field>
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
