import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { getSettings, publishStorefront, saveSettings } from "../models/settings.server";
import { DEFAULT_BUTTON_TEXT, DEFAULT_COLOR_NAMES, DEFAULT_SIZE_NAMES } from "../lib/defaults";
import { fieldErrors, isOn, published, SaveBanners, SaveButton, useSaveToast, type SaveResult } from "../components/save-feedback";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const s = await getSettings(session.shop);
  return {
    hideBuyButton: s?.hideBuyButton ?? true,
    buttonText: s?.buttonText ?? "",
    stickyEnabled: s?.stickyEnabled ?? true,
    stickyText: s?.stickyText ?? "",
    sizeOptionNames: s?.sizeOptionNames ?? DEFAULT_SIZE_NAMES.join(", "),
    colorOptionNames: s?.colorOptionNames ?? DEFAULT_COLOR_NAMES.join(", "),
    showSwatches: s?.showSwatches ?? true,
    showFormImage: s?.showFormImage ?? true,
    syncThemeGallery: s?.syncThemeGallery ?? true,
  };
};

export const action = async ({ request }: ActionFunctionArgs): Promise<SaveResult> => {
  const { session, admin } = await authenticate.admin(request);
  const fd = await request.formData();
  const str = (k: string) => String(fd.get(k) ?? "").trim();
  const errors: Record<string, string> = {};
  for (const [k, max] of [["buttonText", 60], ["stickyText", 60], ["sizeOptionNames", 300], ["colorOptionNames", 300]] as const) {
    if (str(k).length > max) errors[k] = `Keep this under ${max} characters.`;
  }
  if (Object.keys(errors).length) return { ok: false, errors };

  await saveSettings(session.shop, {
    hideBuyButton: isOn(fd, "hideBuyButton"),
    buttonText: str("buttonText") || null,
    stickyEnabled: isOn(fd, "stickyEnabled"),
    stickyText: str("stickyText") || null,
    sizeOptionNames: str("sizeOptionNames") || null,
    colorOptionNames: str("colorOptionNames") || null,
    showSwatches: isOn(fd, "showSwatches"),
    showFormImage: isOn(fd, "showFormImage"),
    syncThemeGallery: isOn(fd, "syncThemeGallery"),
  });
  return published(await publishStorefront(admin, session.shop));
};

export default function FormPage() {
  const s = useLoaderData<typeof loader>();
  const save = useFetcher<SaveResult>();
  useSaveToast(save, "Form settings saved");
  const errors = fieldErrors(save.data);
  const on = (v: boolean) => (v ? { checked: true } : {});

  return (
    <s-page heading="Form">
      <save.Form method="post">
        <SaveBanners result={save.data} />
        <s-section heading="Buttons">
          <s-stack direction="block" gap="base">
            <s-text-field label="Submit button text" name="buttonText" value={s.buttonText} placeholder={DEFAULT_BUTTON_TEXT} details="Used when the theme block's own button text is empty." error={errors.buttonText}></s-text-field>
            <s-switch label="Hide the theme's Add to cart / Buy now buttons" name="hideBuyButton" value="on" details="Default for every product page; a block can override it in the theme editor." {...on(s.hideBuyButton)}></s-switch>
          </s-stack>
        </s-section>

        <s-section heading="Sticky order button (mobile)">
          <s-stack direction="block" gap="base">
            <s-switch label="Show a sticky order button on phones" name="stickyEnabled" value="on" details="Appears at the bottom of the screen while the order form is out of view; tapping it scrolls to the form." {...on(s.stickyEnabled)}></s-switch>
            <s-text-field label="Sticky button text" name="stickyText" value={s.stickyText} placeholder={s.buttonText || DEFAULT_BUTTON_TEXT} details="Leave empty to reuse the submit button text." error={errors.stickyText}></s-text-field>
          </s-stack>
        </s-section>

        <s-section heading="Sizes and colors">
          <s-stack direction="block" gap="base">
            <s-paragraph color="subdued">
              Sizes and colors come from each product&apos;s variants. A color shows the image assigned to that variant in Shopify admin.
            </s-paragraph>
            <s-text-field label="Option names treated as Size" name="sizeOptionNames" value={s.sizeOptionNames} details="Comma-separated, case-insensitive. Shown as buttons labelled المقاس." error={errors.sizeOptionNames}></s-text-field>
            <s-text-field label="Option names treated as Color" name="colorOptionNames" value={s.colorOptionNames} details="Comma-separated, case-insensitive. Shown as buttons labelled اللون." error={errors.colorOptionNames}></s-text-field>
            <s-switch label="Show the variant image on each color button" name="showSwatches" value="on" {...on(s.showSwatches)}></s-switch>
            <s-switch label="Show the product image in the form (changes with the color)" name="showFormImage" value="on" {...on(s.showFormImage)}></s-switch>
            <s-switch label="Also switch the theme's main product image" name="syncThemeGallery" value="on" details="Best effort: works with Dawn and themes that tag gallery media with their media ID." {...on(s.syncThemeGallery)}></s-switch>
          </s-stack>
        </s-section>
        <SaveButton busy={save.state !== "idle"} />
      </save.Form>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
