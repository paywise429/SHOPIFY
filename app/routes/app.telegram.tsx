import { useRef } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { decrypt, encrypt, EncryptionKeyError } from "../lib/crypto.server";
import { DEFAULT_TELEGRAM_TEMPLATE, TELEGRAM_PLACEHOLDERS } from "../lib/defaults";
import { getSettings, saveSettings } from "../models/settings.server";
import { CHAT_ID_RE, renderTemplate, SAMPLE_VARS, sendTelegramMessage, TOKEN_RE } from "../services/telegram.server";
import { fieldErrors, isOn, SaveBanners, SaveButton, useSaveToast, type SaveResult } from "../components/save-feedback";

type TestResult = { test: true; ok: boolean; message: string };

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const s = await getSettings(session.shop);
  return {
    enabled: s?.telegramEnabled ?? false,
    tokenSet: Boolean(s?.telegramTokenEnc), // the token itself never reaches the browser
    chatId: s?.telegramChatId ?? "",
    template: s?.telegramTemplate ?? "",
  };
};

export const action = async ({ request }: ActionFunctionArgs): Promise<SaveResult | TestResult> => {
  const { session } = await authenticate.admin(request);
  const fd = await request.formData();
  const str = (k: string) => String(fd.get(k) ?? "").trim();
  const token = str("telegramToken");
  const chatId = str("telegramChatId");
  const template = str("telegramTemplate");
  const existing = await getSettings(session.shop);

  if (str("intent") === "test") {
    let useToken = token;
    try {
      if (!useToken && existing?.telegramTokenEnc) useToken = decrypt(existing.telegramTokenEnc);
    } catch (e) {
      return { test: true, ok: false, message: e instanceof Error ? e.message : "Cannot decrypt saved token." };
    }
    const useChat = chatId || existing?.telegramChatId || "";
    if (!useToken || !useChat) return { test: true, ok: false, message: "Enter a bot token and chat ID first." };
    const r = await sendTelegramMessage(useToken, useChat, renderTemplate(template || DEFAULT_TELEGRAM_TEMPLATE, SAMPLE_VARS));
    return { test: true, ok: r.ok, message: r.ok ? "Test message sent. Check your Telegram chat." : r.error };
  }

  const enabled = isOn(fd, "telegramEnabled");
  const errors: Record<string, string> = {};
  if (token && !TOKEN_RE.test(token)) errors.telegramToken = "Format should be 123456789:ABC…";
  if (chatId && !CHAT_ID_RE.test(chatId)) errors.telegramChatId = "Use a numeric chat ID (e.g. -1001234567890) or @channel.";
  if (enabled && !token && !existing?.telegramTokenEnc) errors.telegramToken = "Required to enable Telegram.";
  if (enabled && !chatId) errors.telegramChatId = "Required to enable Telegram.";
  if (template.length > 3000) errors.telegramTemplate = "Keep the template under 3000 characters.";
  let telegramTokenEnc: string | undefined;
  if (token && !errors.telegramToken) {
    try {
      telegramTokenEnc = encrypt(token);
    } catch (e) {
      if (!(e instanceof EncryptionKeyError)) throw e;
      errors.telegramToken = "Server is missing ENCRYPTION_KEY; the token cannot be stored.";
    }
  }
  if (Object.keys(errors).length) return { ok: false, errors };
  await saveSettings(session.shop, {
    telegramEnabled: enabled,
    telegramChatId: chatId || null,
    telegramTemplate: template || null,
    ...(telegramTokenEnc ? { telegramTokenEnc } : {}),
  });
  return { ok: true };
};

export default function TelegramPage() {
  const s = useLoaderData<typeof loader>();
  const save = useFetcher<SaveResult>();
  const test = useFetcher<TestResult>();
  const formRef = useRef<HTMLFormElement>(null);
  useSaveToast(save, "Telegram settings saved");
  const errors = fieldErrors(save.data);

  const runTest = () => {
    if (!formRef.current) return;
    const fd = new FormData(formRef.current);
    fd.set("intent", "test");
    test.submit(fd, { method: "post" });
  };

  return (
    <s-page heading="Telegram">
      <save.Form method="post" ref={formRef}>
        <SaveBanners result={save.data} />
        <s-section heading="Order notifications">
          <s-stack direction="block" gap="base">
            <s-switch label="Send new orders to Telegram" name="telegramEnabled" value="on" {...(s.enabled ? { checked: true } : {})}></s-switch>
            <s-password-field label="Bot token" name="telegramToken" autocomplete="off" placeholder={s.tokenSet ? "•••••••• (saved, leave empty to keep)" : "123456789:ABC…"} details="From @BotFather. Stored encrypted and never shown again." error={errors.telegramToken}></s-password-field>
            <s-text-field label="Chat ID" name="telegramChatId" value={s.chatId} placeholder="-1001234567890" details="Your user, group or channel ID. Send /start to the bot (or add it to the group) first." error={errors.telegramChatId}></s-text-field>
            <s-text-area label="Message template (HTML)" name="telegramTemplate" rows={9} value={s.template || DEFAULT_TELEGRAM_TEMPLATE} details={`Placeholders: ${TELEGRAM_PLACEHOLDERS.map((p) => `{{${p}}}`).join(" ")}. Allowed tags: <b> <i> <u> <code> <a>.`} error={errors.telegramTemplate}></s-text-area>
            <s-stack direction="inline" gap="base" alignItems="center">
              <s-button onClick={runTest} {...(test.state !== "idle" ? { loading: true } : {})}>Send test message</s-button>
              <s-text color="subdued">Uses the values above, even before saving.</s-text>
            </s-stack>
            {test.data ? <s-banner tone={test.data.ok ? "success" : "critical"}>{test.data.message}</s-banner> : null}
          </s-stack>
        </s-section>
        <SaveButton busy={save.state !== "idle"} />
      </save.Form>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
