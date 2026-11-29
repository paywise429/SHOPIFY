import { randomBytes } from "node:crypto";
import { useEffect, useRef, useState } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { decrypt, encrypt, EncryptionKeyError } from "../lib/crypto.server";
import { validateWebhookUrl } from "../lib/safe-http.server";
import { retryDelivery, sendTestWebhook, type WebhookConfig } from "../services/webhooks.server";
import {
  ADDRESS_MODES,
  checkConflicts,
  checkPath,
  CRM_FORMATS,
  MAPPABLE_FIELDS,
  parseMapping,
  type AddressMode,
  type CrmFormat,
  type CrmMapping,
} from "../lib/crm-format";

type ActionResult =
  | { intent: "save"; ok: true; newSecret?: string }
  | { intent: "save"; ok: false; errors: Record<string, string> }
  | { intent: "test"; ok: boolean; message: string; status?: number | null; response?: string; sent?: string }
  | { intent: "retry"; ok: boolean };


/** Reads the payload format + mapping from the form (used by both Save and Send test). */
function readFormat(fd: FormData): { format: CrmFormat; mapping: CrmMapping; errors: Record<string, string> } {
  const str = (k: string) => String(fd.get(k) ?? "").trim();
  const raw = str("crmFormat");
  const format: CrmFormat = raw === "mapping" || raw === "sendibad" || raw === "shopify" ? raw : "default";
  const errors: Record<string, string> = {};
  const fields: CrmMapping["fields"] = {};
  for (const f of MAPPABLE_FIELDS) {
    const target = str(`map_${f.key}`);
    if (!target) continue;
    const e = checkPath(target);
    if (e) errors[`map_${f.key}`] = e;
    else fields[f.key] = target;
  }
  const address = (ADDRESS_MODES.some((m) => m.value === str("mapAddress")) ? str("mapAddress") : "commune_wilaya") as AddressMode;
  const addressText = str("mapAddressText").slice(0, 200);
  let staticFields: Record<string, unknown> | undefined;
  const staticRaw = str("mapStatic");
  if (staticRaw) {
    try {
      const parsed: unknown = JSON.parse(staticRaw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
      if (staticRaw.length > 2000) errors.mapStatic = "Keep extra fields under 2000 characters.";
      const bad = Object.keys(parsed).find((k) => checkPath(k));
      if (bad) errors.mapStatic = `"${bad}" is not a valid key.`;
      staticFields = parsed as Record<string, unknown>;
    } catch {
      errors.mapStatic = 'Must be a JSON object, e.g. {"source": "shopify"}.';
    }
  }
  if (format === "mapping") {
    const targets = Object.values(fields).concat(Object.keys(staticFields ?? {})) as string[];
    const conflict = checkConflicts(targets);
    if (conflict) errors.mapping = conflict;
    if (!Object.keys(fields).length) errors.mapping = "Map at least one field.";
    if (address === "text" && !addressText) errors.mapAddressText = "Enter the fixed address text.";
  }
  return { format, mapping: { fields, address, addressText: addressText || undefined, static: staticFields }, errors };
}

const RESERVED = /^(host|content-type|content-length|connection|user-agent|x-dzcod-.*)$/i;

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const [s, deliveries] = await Promise.all([
    prisma.setting.findUnique({ where: { shop: session.shop } }),
    prisma.webhookDelivery.findMany({ where: { shop: session.shop, target: "crm" }, orderBy: { createdAt: "desc" }, take: 50 }),
  ]);
  let headerName = "";
  try {
    headerName = s?.crmHeadersEnc ? (JSON.parse(decrypt(s.crmHeadersEnc)) as { name: string }).name : "";
  } catch {
    headerName = "(unreadable — re-enter)";
  }
  return {
    enabled: s?.crmEnabled ?? false,
    url: s?.crmUrl ?? "",
    method: s?.crmMethod === "PUT" ? "PUT" : "POST",
    sendOrders: s?.webhookSendOrders ?? true,
    sendLeads: s?.webhookSendLeads ?? false,
    format: (s?.crmFormat ?? "default") as CrmFormat,
    mapping: parseMapping(s?.crmMapping),
    headerName, // the value is never sent to the browser
    headerSet: Boolean(s?.crmHeadersEnc),
    secretSet: Boolean(s?.webhookSecretEnc),
    deliveries: deliveries.map((d) => {
      const p = d.payload as { order?: { name?: string }; lead?: { phone_local?: string; name?: string } };
      return {
        id: d.id,
        event: d.event,
        ref: p.order?.name ?? (p.lead ? `${p.lead.name ?? ""} ${p.lead.phone_local ?? ""}`.trim() : ""),
        status: d.status,
        attempts: d.attempts,
        lastStatus: d.lastStatus,
        lastError: d.lastError ?? "",
        createdAt: d.createdAt.toISOString(),
      };
    }),
  };
};

export const action = async ({ request }: ActionFunctionArgs): Promise<ActionResult> => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const fd = await request.formData();
  const str = (k: string) => String(fd.get(k) ?? "").trim();
  const intent = str("intent");

  if (intent === "retry") return { intent: "retry", ok: await retryDelivery(shop, str("id")) };

  const existing = await prisma.setting.findUnique({ where: { shop } });
  const url = str("url");
  const method = str("method") === "PUT" ? "PUT" : "POST";
  const headerName = str("headerName");
  const headerValue = str("headerValue");

  const fmt = readFormat(fd);
  // Header is optional for every format (Sendibad's token lives in the webhook URL).
  const effectiveHeaderName = headerName;

  if (intent === "test") {
    const urlError = url ? validateWebhookUrl(url) : "Enter a URL first.";
    if (urlError) return { intent: "test", ok: false, message: urlError };
    const fmtError = Object.values(fmt.errors)[0];
    if (fmtError) return { intent: "test", ok: false, message: `Fix the payload format first: ${fmtError}` };
    let header: WebhookConfig["header"] = null;
    let secret: string | null = null;
    try {
      if (effectiveHeaderName && headerValue) header = { name: effectiveHeaderName, value: headerValue };
      else if (existing?.crmHeadersEnc && !fd.get("removeHeader")) {
        const saved = JSON.parse(decrypt(existing.crmHeadersEnc)) as { name: string; value: string };
        header = { name: effectiveHeaderName || saved.name, value: saved.value };
      }
      if (existing?.webhookSecretEnc && !fd.get("removeSecret")) secret = decrypt(existing.webhookSecretEnc);
    } catch (e) {
      return { intent: "test", ok: false, message: e instanceof Error ? e.message : "Cannot decrypt saved secrets." };
    }
    const r = await sendTestWebhook(
      { url, method, header, secret, sendOrders: true, sendLeads: true, format: fmt.format, mapping: fmt.mapping },
      shop,
    );
    return {
      intent: "test",
      ok: r.ok,
      status: r.status,
      message: r.ok ? `Delivered: HTTP ${r.status}` : r.status ? `Your endpoint answered HTTP ${r.status}` : (r.error ?? "Failed"),
      response: r.snippet,
      sent: r.sentBody ? JSON.stringify(JSON.parse(r.sentBody), null, 2) : "",
    };
  }

  const enabled = fd.get("enabled") !== null;
  const errors: Record<string, string> = { ...fmt.errors };
  if (url) {
    const e = validateWebhookUrl(url);
    if (e) errors.url = e;
  } else if (enabled) errors.url = "Required to enable forwarding.";
  if (headerName && (!/^[A-Za-z0-9-]{1,64}$/.test(headerName) || RESERVED.test(headerName))) {
    errors.headerName = "Use letters, digits and dashes; standard and X-DZCOD-* headers are reserved.";
  }
  if (headerValue && (/[\r\n]/.test(headerValue) || headerValue.length > 2000)) errors.headerValue = "Invalid value.";
  if (headerValue && !effectiveHeaderName) errors.headerName = "Header name is required.";
  if (effectiveHeaderName && !headerValue && !existing?.crmHeadersEnc) {
    errors.headerValue = "Header value is required.";
  }
  if (Object.keys(errors).length) return { intent: "save", ok: false, errors };

  const newSecret = fd.get("generateSecret") ? randomBytes(32).toString("hex") : undefined;
  let crmHeadersEnc: string | null | undefined;
  let webhookSecretEnc: string | null | undefined;
  try {
    if (fd.get("removeHeader")) crmHeadersEnc = null;
    else if (effectiveHeaderName && headerValue) {
      crmHeadersEnc = encrypt(JSON.stringify({ name: effectiveHeaderName, value: headerValue }));
    } else if (effectiveHeaderName && existing?.crmHeadersEnc) {
      // Rename the header but keep the saved value.
      const prev = JSON.parse(decrypt(existing.crmHeadersEnc)) as { value: string };
      crmHeadersEnc = encrypt(JSON.stringify({ name: effectiveHeaderName, value: prev.value }));
    }
    if (newSecret) webhookSecretEnc = encrypt(newSecret);
    else if (fd.get("removeSecret")) webhookSecretEnc = null;
  } catch (e) {
    if (!(e instanceof EncryptionKeyError)) throw e;
    return { intent: "save", ok: false, errors: { headerValue: "Server is missing ENCRYPTION_KEY; secrets cannot be stored." } };
  }

  const data = {
    crmEnabled: enabled,
    crmUrl: url || null,
    crmMethod: method,
    webhookSendOrders: fd.get("sendOrders") !== null,
    webhookSendLeads: fd.get("sendLeads") !== null,
    crmFormat: fmt.format,
    crmMapping: JSON.stringify(fmt.mapping),
    ...(crmHeadersEnc !== undefined ? { crmHeadersEnc } : {}),
    ...(webhookSecretEnc !== undefined ? { webhookSecretEnc } : {}),
  };
  await prisma.setting.upsert({ where: { shop }, create: { shop, ...data }, update: data });
  return { intent: "save", ok: true, newSecret };
};

const STATUS_TONE: Record<string, "success" | "critical" | "warning" | "info"> = {
  ok: "success",
  failed: "critical",
  pending: "warning",
  sending: "info",
  skipped: "info",
};

export default function LinkCrmPage() {
  const d = useLoaderData<typeof loader>();
  const save = useFetcher<ActionResult>();
  const test = useFetcher<ActionResult>();
  const retry = useFetcher<ActionResult>();
  const formRef = useRef<HTMLFormElement>(null);
  const shopify = useAppBridge();
  const saveResult = save.data?.intent === "save" ? save.data : undefined;
  const errors = saveResult && !saveResult.ok ? saveResult.errors : {};
  const testResult = test.data?.intent === "test" ? test.data : undefined;
  const [format, setFormat] = useState<CrmFormat>(d.format);
  const [addressMode, setAddressMode] = useState(d.mapping.address);
  const pre = { margin: 0, maxHeight: 260, overflow: "auto", fontSize: 12, whiteSpace: "pre-wrap" as const };

  useEffect(() => {
    if (save.state === "idle" && saveResult?.ok) shopify.toast.show("CRM link saved");
  }, [save.state, saveResult, shopify]);

  const runTest = () => {
    if (!formRef.current) return;
    const fd = new FormData(formRef.current);
    fd.set("intent", "test");
    test.submit(fd, { method: "post" });
  };

  return (
    <s-page heading="Link CRM">
      <save.Form method="post" ref={formRef}>
        <input type="hidden" name="intent" value="save" />
        {saveResult?.ok && saveResult.newSecret ? (
          <s-banner tone="warning" heading="Copy your new signing secret now — it won't be shown again">
            <s-text type="strong">{saveResult.newSecret}</s-text>
          </s-banner>
        ) : null}
        {saveResult && !saveResult.ok ? <s-banner tone="critical">Fix the highlighted fields and save again.</s-banner> : null}

        <s-section heading="Webhook / API endpoint">
          <s-stack direction="block" gap="base">
            <s-paragraph color="subdued">
              Sends a JSON copy of each new order (and, optionally, abandoned-form leads) to your CRM, Google
              Sheets automation, Zapier/Make, or your own API. Nothing is stored as a CRM inside this app.
            </s-paragraph>
            <s-switch label="Enable forwarding" name="enabled" value="on" {...(d.enabled ? { checked: true } : {})}></s-switch>
            <s-grid gridTemplateColumns="1fr auto" gap="base" alignItems="end">
              <s-text-field label="Endpoint URL (https)" name="url" value={d.url} placeholder="https://example.com/webhooks/cod" error={errors.url}></s-text-field>
              <s-select label="Method" name="method" value={d.method}>
                <s-option value="POST">POST</s-option>
                <s-option value="PUT">PUT</s-option>
              </s-select>
            </s-grid>
            <s-checkbox label="Send new orders (order.created)" name="sendOrders" value="on" {...(d.sendOrders ? { checked: true } : {})}></s-checkbox>
            <s-checkbox
              label="Send abandoned-form leads (lead.abandoned)"
              name="sendLeads"
              value="on"
              details="Sent once, 30 minutes after capture, if the customer hasn't ordered. Requires lead capture in Settings."
              {...(d.sendLeads ? { checked: true } : {})}
            ></s-checkbox>
          </s-stack>
        </s-section>

        <s-section heading="Payload format">
          <s-stack direction="block" gap="base">
            <s-select
              label="Format"
              name="crmFormat"
              value={format}
              onChange={(e) => setFormat(e.currentTarget.value as CrmFormat)}
              details="Default JSON suits custom endpoints, Zapier and Make. Use a mapping when your CRM expects its own field names."
            >
              {CRM_FORMATS.map((f) => (
                <s-option key={f.value} value={f.value}>{f.label}</s-option>
              ))}
            </s-select>
            {errors.mapping ? <s-banner tone="critical">{errors.mapping}</s-banner> : null}

            {/* Kept in the DOM (hidden) so switching format never loses the mapping. */}
            <div hidden={format !== "mapping"}>
              <s-stack direction="block" gap="base">
                <s-paragraph color="subdued">
                  Type the JSON key your CRM expects next to each field. Leave empty to leave it out. Use dots for
                  nesting, e.g. customer.name. Numbers are sent as numbers.
                </s-paragraph>
                <s-grid gridTemplateColumns="1fr 1fr" gap="base">
                  {MAPPABLE_FIELDS.map((f) => (
                    <s-text-field
                      key={f.key}
                      label={f.label}
                      name={`map_${f.key}`}
                      value={d.mapping.fields[f.key] ?? ""}
                      autocomplete="off"
                      error={errors[`map_${f.key}`]}
                    ></s-text-field>
                  ))}
                </s-grid>
                <s-text-area
                  label="Extra fixed fields (JSON, optional)"
                  name="mapStatic"
                  rows={3}
                  value={d.mapping.static ? JSON.stringify(d.mapping.static) : ""}
                  placeholder='{"source": "shopify", "store_id": 12}'
                  details="Added to every request, e.g. a store ID your CRM requires. Mapped fields win on conflicts."
                  error={errors.mapStatic}
                ></s-text-area>
              </s-stack>
            </div>

            <div hidden={format !== "sendibad" && format !== "shopify"}>
              <s-paragraph color="subdued">
                {format === "sendibad"
                  ? "Paste your Sendibad Shopify webhook URL (https://api.sendibad.shop/api/hooks/shopify/createdOrder/…) above. The token is in the URL, so no header is needed."
                  : "For CRMs that accept Shopify order webhooks."}{" "}
                Sends Shopify order webhook JSON: id, order_number, name, phone (+213…), currency, total_price,
                subtotal_price, total_shipping_price_set, note, tags (delivery type), customer, shipping_address
                (address1, city = commune, province = wilaya, province_code, country DZ) and line_items (title,
                variant_title, sku, quantity, price). Abandoned leads are not sent with this preset.
              </s-paragraph>
            </div>

            <div hidden={format === "default"}>
              <s-grid gridTemplateColumns="1fr 1fr" gap="base">
                <s-select
                  label="Address (the form has no street field)"
                  name="mapAddress"
                  value={addressMode}
                  onChange={(e) => setAddressMode(e.currentTarget.value as AddressMode)}
                >
                  {ADDRESS_MODES.map((m) => (
                    <s-option key={m.value} value={m.value}>{m.label}</s-option>
                  ))}
                </s-select>
                <s-text-field
                  label="Fixed address text"
                  name="mapAddressText"
                  value={d.mapping.addressText ?? ""}
                  disabled={addressMode !== "text"}
                  error={errors.mapAddressText}
                ></s-text-field>
              </s-grid>
            </div>
          </s-stack>
        </s-section>

        <s-section heading="Authentication (optional)">
          <s-stack direction="block" gap="base">
            <s-grid gridTemplateColumns="1fr 1fr" gap="base">
              <s-text-field label="Custom header name" name="headerName" value={d.headerName} placeholder="Authorization or X-Api-Key (optional)" error={errors.headerName}></s-text-field>
              <s-password-field
                label="Header value"
                name="headerValue"
                autocomplete="off"
                placeholder={d.headerSet ? "•••••••• (saved, leave empty to keep)" : "Bearer …"}
                error={errors.headerValue}
              ></s-password-field>
            </s-grid>
            {d.headerSet ? <s-checkbox label="Remove saved header" name="removeHeader" value="on"></s-checkbox> : null}
            <s-paragraph color="subdued">
              Signing secret: each request carries X-DZCOD-Timestamp and X-DZCOD-Signature = &quot;sha256=&quot; +
              HMAC-SHA256(secret, timestamp + &quot;.&quot; + raw body), so your endpoint can verify it came from this app.
              {d.secretSet ? " A secret is saved." : " No secret saved."}
            </s-paragraph>
            <s-checkbox label={d.secretSet ? "Generate a new signing secret (replaces the old one)" : "Generate a signing secret"} name="generateSecret" value="on"></s-checkbox>
            {d.secretSet ? <s-checkbox label="Remove signing secret" name="removeSecret" value="on"></s-checkbox> : null}
          </s-stack>
        </s-section>

        <s-section>
          <s-stack direction="inline" gap="base" alignItems="center">
            <s-button type="submit" variant="primary" {...(save.state !== "idle" ? { loading: true } : {})}>Save</s-button>
            <s-button onClick={runTest} {...(test.state !== "idle" ? { loading: true } : {})}>Send test (sample order)</s-button>
          </s-stack>
          {testResult ? (
            <s-box paddingBlockStart="base">
              <s-stack direction="block" gap="base">
                <s-banner tone={testResult.ok ? "success" : "critical"}>{testResult.message}</s-banner>
                {testResult.response ? (
                  <s-box padding="base" background="subdued" borderRadius="base">
                    <s-text type="strong">Response body</s-text>
                    <pre style={pre}>{testResult.response}</pre>
                  </s-box>
                ) : null}
                {testResult.sent ? (
                  <s-box padding="base" background="subdued" borderRadius="base">
                    <s-text type="strong">Payload sent (sample order)</s-text>
                    <pre style={pre}>{testResult.sent}</pre>
                  </s-box>
                ) : null}
              </s-stack>
            </s-box>
          ) : null}
        </s-section>
      </save.Form>

      <s-section heading="Recent deliveries" padding="none">
        {d.deliveries.length === 0 ? (
          <s-box padding="base"><s-paragraph color="subdued">No deliveries yet.</s-paragraph></s-box>
        ) : (
          <s-table>
            <s-table-header-row>
              <s-table-header listSlot="primary">Event</s-table-header>
              <s-table-header listSlot="labeled">Order / lead</s-table-header>
              <s-table-header listSlot="inline">Status</s-table-header>
              <s-table-header listSlot="labeled">Attempts</s-table-header>
              <s-table-header listSlot="labeled">Last error</s-table-header>
              <s-table-header listSlot="labeled">Time</s-table-header>
              <s-table-header>Action</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {d.deliveries.map((x) => (
                <s-table-row key={x.id}>
                  <s-table-cell>{x.event}</s-table-cell>
                  <s-table-cell>{x.ref}</s-table-cell>
                  <s-table-cell>
                    <s-badge tone={STATUS_TONE[x.status] ?? "info"}>
                      {x.status}
                      {x.lastStatus ? ` (${x.lastStatus})` : ""}
                    </s-badge>
                  </s-table-cell>
                  <s-table-cell>{x.attempts}</s-table-cell>
                  <s-table-cell>{x.lastError}</s-table-cell>
                  <s-table-cell>{new Date(x.createdAt).toLocaleString()}</s-table-cell>
                  <s-table-cell>
                    {x.status === "failed" || x.status === "pending" ? (
                      <s-button
                        variant="tertiary"
                        onClick={() => retry.submit({ intent: "retry", id: x.id }, { method: "post" })}
                      >
                        Retry
                      </s-button>
                    ) : null}
                  </s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        )}
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
