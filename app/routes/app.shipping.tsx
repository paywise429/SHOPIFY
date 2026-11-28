import { useEffect, useRef } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { listWilayas } from "../lib/algeria.server";
import { getShippingView, saveShipping, syncShippingMetafield, type RateRow } from "../models/shipping.server";
import { DELIVERY_MODES, type DeliveryMode } from "../lib/defaults";

const MAX_PRICE = 100_000;

type ActionResult = { ok: true; warning?: string } | { ok: false; errors: string[] };

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const view = await getShippingView(session.shop);
  // version remounts the form after each save so fields show stored values.
  return { ...view, wilayas: listWilayas(), version: Date.now() };
};

/** "" -> null (not offered); otherwise a whole number 0..MAX_PRICE. */
function parsePrice(raw: FormDataEntryValue | null): number | null | "invalid" {
  const v = String(raw ?? "").trim();
  if (v === "") return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 && n <= MAX_PRICE ? n : "invalid";
}

export const action = async ({ request }: ActionFunctionArgs): Promise<ActionResult> => {
  const { session, admin } = await authenticate.admin(request);
  const fd = await request.formData();
  const enabled = fd.get("shippingEnabled") !== null;
  const rawMode = String(fd.get("deliveryMode") ?? "both");
  const mode: DeliveryMode = (DELIVERY_MODES as string[]).includes(rawMode) ? (rawMode as DeliveryMode) : "both";
  const applyDefaults = fd.get("intent") === "apply_defaults";
  const errors: string[] = [];
  const rows: RateRow[] = [];

  const defHome = parsePrice(fd.get("defaultHome"));
  const defDesk = parsePrice(fd.get("defaultDesk"));
  if (applyDefaults && (defHome === "invalid" || defDesk === "invalid")) {
    return { ok: false, errors: [`Default prices must be whole numbers between 0 and ${MAX_PRICE}.`] };
  }

  for (const w of listWilayas()) {
    const home = applyDefaults ? defHome : parsePrice(fd.get(`home_${w.code}`));
    const desk = applyDefaults ? defDesk : parsePrice(fd.get(`desk_${w.code}`));
    if (home === "invalid" || desk === "invalid") {
      errors.push(`${w.code} - ${w.fr}: prices must be whole numbers between 0 and ${MAX_PRICE}.`);
      continue;
    }
    rows.push({ wilayaCode: w.code, homePrice: home, deskPrice: desk });
  }
  if (errors.length) return { ok: false, errors };

  await saveShipping(session.shop, enabled, mode, rows);
  const syncError = await syncShippingMetafield(admin, enabled, mode, rows);
  return syncError ? { ok: true, warning: `Saved, but the storefront was not updated: ${syncError}` } : { ok: true };
};

export default function ShippingPage() {
  const data = useLoaderData<typeof loader>();
  const fetcher = useFetcher<ActionResult>();
  const shopify = useAppBridge();
  const busy = fetcher.state !== "idle";
  const formRef = useRef<HTMLFormElement>(null);

  const applyDefaults = () => {
    if (!formRef.current) return;
    const fd = new FormData(formRef.current);
    fd.set("intent", "apply_defaults");
    fetcher.submit(fd, { method: "post" });
  };
  const result = fetcher.data;

  useEffect(() => {
    if (fetcher.state === "idle" && result?.ok) shopify.toast.show("Shipping rates saved");
  }, [fetcher.state, result, shopify]);

  const price = (v: number | null | undefined) => (v == null ? "" : String(v));

  return (
    <s-page heading="Shipping rates">
      <fetcher.Form method="post" key={data.version} ref={formRef}>
        {result && !result.ok ? (
          <s-banner tone="critical">{result.errors.join(" ")}</s-banner>
        ) : null}
        {result?.ok && result.warning ? <s-banner tone="warning">{result.warning}</s-banner> : null}

        <s-section heading="Delivery pricing">
          <s-stack direction="block" gap="base">
            <s-switch
              label="Charge delivery per wilaya in the COD form"
              name="shippingEnabled"
              value="on"
              details="Customers choose Home delivery or Stop desk; the price is added to the order as a shipping line."
              {...(data.enabled ? { checked: true } : {})}
            ></s-switch>
            <s-select label="Delivery options shown in the form" name="deliveryMode" value={data.mode}>
              <s-option value="both">Both (customer chooses)</s-option>
              <s-option value="home">Home delivery only</s-option>
              <s-option value="desk">Stop desk only</s-option>
            </s-select>
            <s-paragraph color="subdued">
              Prices are in the shop currency, whole units. Leave a cell empty if that delivery type is not
              offered for the wilaya; if both are empty, orders from that wilaya are blocked.
            </s-paragraph>
          </s-stack>
        </s-section>

        <s-section heading="Quick fill">
          <s-grid gridTemplateColumns="1fr 1fr auto" gap="base" alignItems="end">
            <s-number-field label="Home delivery (all wilayas)" name="defaultHome" min={0} max={MAX_PRICE} step={1}></s-number-field>
            <s-number-field label="Stop desk (all wilayas)" name="defaultDesk" min={0} max={MAX_PRICE} step={1}></s-number-field>
            <s-button onClick={applyDefaults} {...(busy ? { loading: true } : {})}>
              Apply to all
            </s-button>
          </s-grid>
        </s-section>

        <s-section heading="Per wilaya">
          <s-table>
            <s-table-header-row>
              <s-table-header listSlot="primary">Wilaya</s-table-header>
              <s-table-header listSlot="labeled" format="numeric">Home delivery</s-table-header>
              <s-table-header listSlot="labeled" format="numeric">Stop desk</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {data.wilayas.map((w) => (
                <s-table-row key={w.code}>
                  <s-table-cell>
                    {w.code} - {w.fr} ({w.ar})
                  </s-table-cell>
                  <s-table-cell>
                    <s-number-field
                      label={`Home delivery ${w.fr}`}
                      labelAccessibilityVisibility="exclusive"
                      name={`home_${w.code}`}
                      value={price(data.rates[w.code]?.home)}
                      min={0}
                      max={MAX_PRICE}
                      step={1}
                    ></s-number-field>
                  </s-table-cell>
                  <s-table-cell>
                    <s-number-field
                      label={`Stop desk ${w.fr}`}
                      labelAccessibilityVisibility="exclusive"
                      name={`desk_${w.code}`}
                      value={price(data.rates[w.code]?.desk)}
                      min={0}
                      max={MAX_PRICE}
                      step={1}
                    ></s-number-field>
                  </s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        </s-section>

        <s-section>
          <s-button type="submit" variant="primary" {...(busy ? { loading: true } : {})}>
            Save
          </s-button>
        </s-section>
      </fetcher.Form>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
