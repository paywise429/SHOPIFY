import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { encrypt, EncryptionKeyError } from "../lib/crypto.server";
import { normalizeDzPhone } from "../lib/phone";
import { getSettings, publishStorefront, saveSettings } from "../models/settings.server";
import { fieldErrors, isOn, published, SaveBanners, SaveButton, useSaveToast, type SaveResult } from "../components/save-feedback";

const KEY_RE = /^[A-Za-z0-9_-]{10,100}$/;

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const s = await getSettings(session.shop);
  return {
    dupCheckEnabled: s?.dupCheckEnabled ?? true,
    rateLimitEnabled: s?.rateLimitEnabled ?? true,
    phoneBlocklist: s?.phoneBlocklist ?? "",
    turnstileSiteKey: s?.turnstileSiteKey ?? "",
    turnstileSecretSet: Boolean(s?.turnstileSecretEnc),
  };
};

export const action = async ({ request }: ActionFunctionArgs): Promise<SaveResult> => {
  const { session, admin } = await authenticate.admin(request);
  const fd = await request.formData();
  const str = (k: string) => String(fd.get(k) ?? "").trim();
  const blocklist = str("phoneBlocklist");
  const siteKey = str("turnstileSiteKey");
  const secret = str("turnstileSecret");
  const existing = await getSettings(session.shop);
  const errors: Record<string, string> = {};
  const bad = blocklist.split(/[\n,،;]+/).map((l) => l.trim()).filter((l) => l && !normalizeDzPhone(l));
  if (bad.length) errors.phoneBlocklist = `Not valid Algerian numbers: ${bad.slice(0, 5).join(", ")}`;
  if (blocklist.length > 20_000) errors.phoneBlocklist = "Blocklist is too long.";
  if (siteKey && !KEY_RE.test(siteKey)) errors.turnstileSiteKey = "This doesn't look like a Turnstile site key.";
  if (secret && !KEY_RE.test(secret)) errors.turnstileSecret = "This doesn't look like a Turnstile secret key.";
  if (siteKey && !secret && !existing?.turnstileSecretEnc) errors.turnstileSecret = "Required when a site key is set.";
  let turnstileSecretEnc: string | undefined;
  if (secret && !errors.turnstileSecret) {
    try {
      turnstileSecretEnc = encrypt(secret);
    } catch (e) {
      if (!(e instanceof EncryptionKeyError)) throw e;
      errors.turnstileSecret = "Server is missing ENCRYPTION_KEY; the secret cannot be stored.";
    }
  }
  if (Object.keys(errors).length) return { ok: false, errors };
  await saveSettings(session.shop, {
    dupCheckEnabled: isOn(fd, "dupCheckEnabled"),
    rateLimitEnabled: isOn(fd, "rateLimitEnabled"),
    phoneBlocklist: blocklist || null,
    turnstileSiteKey: siteKey || null,
    ...(turnstileSecretEnc ? { turnstileSecretEnc } : {}),
  });
  return published(await publishStorefront(admin, session.shop));
};

export default function AntispamPage() {
  const s = useLoaderData<typeof loader>();
  const save = useFetcher<SaveResult>();
  useSaveToast(save, "Anti-spam settings saved");
  const errors = fieldErrors(save.data);
  const on = (v: boolean) => (v ? { checked: true } : {});

  return (
    <s-page heading="Anti-spam">
      <save.Form method="post">
        <SaveBanners result={save.data} />
        <s-section heading="Fake and repeat orders">
          <s-stack direction="block" gap="base">
            <s-switch label="Flag repeat orders (same phone + same product within 24 hours)" name="dupCheckEnabled" value="on" details="The order is still created, tagged suspected-duplicate and marked in the note and Telegram. Turn off while testing." {...on(s.dupCheckEnabled)}></s-switch>
            <s-switch label="Rate limits" name="rateLimitEnabled" value="on" details="Max 5 submissions per IP per 10 minutes and 5 orders per phone per 24 hours. Turn off while testing." {...on(s.rateLimitEnabled)}></s-switch>
            <s-text-area label="Blocked phone numbers" name="phoneBlocklist" rows={4} value={s.phoneBlocklist} placeholder={"0550123456\n0661234567"} details="One per line. These customers see a normal success message, but no order is created." error={errors.phoneBlocklist}></s-text-area>
          </s-stack>
        </s-section>
        <s-section heading="Cloudflare Turnstile (optional)">
          <s-stack direction="block" gap="base">
            <s-paragraph color="subdued">An invisible captcha. Leave the site key empty to keep it off; turn it on only if you get bot spam.</s-paragraph>
            <s-text-field label="Turnstile site key" name="turnstileSiteKey" value={s.turnstileSiteKey} autocomplete="off" error={errors.turnstileSiteKey}></s-text-field>
            <s-password-field label="Turnstile secret key" name="turnstileSecret" autocomplete="off" placeholder={s.turnstileSecretSet ? "•••••••• (saved, leave empty to keep)" : ""} details="Stored encrypted. Clear the site key above to disable Turnstile." error={errors.turnstileSecret}></s-password-field>
          </s-stack>
        </s-section>
        <SaveButton busy={save.state !== "idle"} />
      </save.Form>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
