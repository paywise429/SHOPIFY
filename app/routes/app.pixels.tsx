import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { getSettings, publishStorefront, saveSettings } from "../models/settings.server";
import { fieldErrors, published, SaveBanners, SaveButton, useSaveToast, type SaveResult } from "../components/save-feedback";

const META_RE = /^\d{10,20}$/;
const TIKTOK_RE = /^[A-Z0-9]{10,40}$/;

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const s = await getSettings(session.shop);
  return { meta: s?.metaPixelId ?? "", tiktok: s?.tiktokPixelId ?? "" };
};

export const action = async ({ request }: ActionFunctionArgs): Promise<SaveResult> => {
  const { session, admin } = await authenticate.admin(request);
  const fd = await request.formData();
  const meta = String(fd.get("metaPixelId") ?? "").replace(/\s/g, "");
  const tiktok = String(fd.get("tiktokPixelId") ?? "").replace(/\s/g, "").toUpperCase();
  const errors: Record<string, string> = {};
  if (meta && !META_RE.test(meta)) errors.metaPixelId = "A Meta Pixel ID is a number of 10–20 digits.";
  if (tiktok && !TIKTOK_RE.test(tiktok)) errors.tiktokPixelId = "A TikTok Pixel ID looks like C1A2B3C4D5E6F7G8H9I0.";
  if (Object.keys(errors).length) return { ok: false, errors };
  await saveSettings(session.shop, { metaPixelId: meta || null, tiktokPixelId: tiktok || null });
  return published(await publishStorefront(admin, session.shop));
};

export default function PixelsPage() {
  const s = useLoaderData<typeof loader>();
  const save = useFetcher<SaveResult>();
  useSaveToast(save, "Pixels saved");
  const errors = fieldErrors(save.data);

  return (
    <s-page heading="Pixels">
      <save.Form method="post">
        <SaveBanners result={save.data} />
        <s-section heading="Conversion tracking">
          <s-stack direction="block" gap="base">
            <s-paragraph color="subdued">
              The COD form fires Lead when a customer types a valid phone number, and Purchase (TikTok: CompletePayment)
              when an order succeeds, with value, currency, content IDs, name and quantity. Leave a field empty to
              disable that pixel. If your theme already loads the pixel, it is reused and nothing is fired twice.
            </s-paragraph>
            <s-text-field label="Meta (Facebook) Pixel ID" name="metaPixelId" value={s.meta} placeholder="123456789012345" autocomplete="off" error={errors.metaPixelId}></s-text-field>
            <s-text-field label="TikTok Pixel ID" name="tiktokPixelId" value={s.tiktok} placeholder="C1A2B3C4D5E6F7G8H9I0" autocomplete="off" error={errors.tiktokPixelId}></s-text-field>
          </s-stack>
        </s-section>
        <SaveButton busy={save.state !== "idle"} />
      </save.Form>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
