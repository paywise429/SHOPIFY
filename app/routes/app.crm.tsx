import { randomBytes } from "node:crypto";
import { useEffect, useRef } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { decrypt, encrypt, EncryptionKeyError } from "../lib/crypto.server";
import { validateWebhookUrl } from "../lib/safe-http.server";
import { retryDelivery, sendTestWebhook, type WebhookConfig } from "../services/webhooks.server";

type ActionResult =
  | { intent: "save"; ok: true; newSecret?: string }
  | { intent: "save"; ok: false; errors: Record<string, string> }
  | { intent: "test"; ok: boolean; message: string }
  | { intent: "retry"; ok: boolean };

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

  if (intent === "test") {
    const urlError = url ? validateWebhookUrl(url) : "Enter a URL first.";
    if (urlError) return { intent: "test", ok: false, message: urlError };
    let header: WebhookConfig["header"] = null;
    let secret: string | null = null;
    try {
      if (headerName && headerValue) header = { name: headerName, value: headerValue };
      else if (existing?.crmHeadersEnc && !fd.get("removeHeader")) header = JSON.parse(decrypt(existing.crmHeadersEnc));
      if (existing?.webhookSecretEnc && !fd.get("removeSecret")) secret = decrypt(existing.webhookSecretEnc);
    } catch (e) {
      return { intent: "test", ok: false, message: e instanceof Error ? e.message : "Cannot decrypt saved secrets." };
    }
    const r = await sendTestWebhook({ url, method, header, secret, sendOrders: true, sendLeads: true }, shop);
    const snippet = "snippet" in r && r.snippet ? ` — ${r.snippet.slice(0, 200)}` : "";
    return r.ok
      ? { intent: "test", ok: true, message: `Delivered: HTTP ${r.status}${snippet}` }
      : { intent: "test", ok: false, message: `${r.error ?? "Failed"}` };
  }

  const enabled = fd.get("enabled") !== null;
  const errors: Record<string, string> = {};
  if (url) {
    const e = validateWebhookUrl(url);
    if (e) errors.url = e;
  } else if (enabled) errors.url = "Required to enable forwarding.";
  if (headerName && (!/^[A-Za-z0-9-]{1,64}$/.test(headerName) || RESERVED.test(headerName))) {
    errors.headerName = "Use letters, digits and dashes; standard and X-DZCOD-* headers are reserved.";
  }
  if (headerValue && (/[\r\n]/.test(headerValue) || headerValue.length > 2000)) errors.headerValue = "Invalid value.";
  if (headerValue && !headerName) errors.headerName = "Header name is required.";
  if (headerName && !headerValue && !existing?.crmHeadersEnc) errors.headerValue = "Header value is required.";
  if (Object.keys(errors).length) return { intent: "save", ok: false, errors };

  const newSecret = fd.get("generateSecret") ? randomBytes(32).toString("hex") : undefined;
  let crmHeadersEnc: string | null | undefined;
  let webhookSecretEnc: string | null | undefined;
  try {
    if (fd.get("removeHeader")) crmHeadersEnc = null;
    else if (headerName && headerValue) crmHeadersEnc = encrypt(JSON.stringify({ name: headerName, value: headerValue }));
    else if (headerName && existing?.crmHeadersEnc) {
      // Rename the header but keep the saved value.
      const prev = JSON.parse(decrypt(existing.crmHeadersEnc)) as { value: string };
      crmHeadersEnc = encrypt(JSON.stringify({ name: headerName, value: prev.value }));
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

        <s-section heading="Authentication (optional)">
          <s-stack direction="block" gap="base">
            <s-grid gridTemplateColumns="1fr 1fr" gap="base">
              <s-text-field label="Custom header name" name="headerName" value={d.headerName} placeholder="Authorization or X-Api-Key" error={errors.headerName}></s-text-field>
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
            <s-button onClick={runTest} {...(test.state !== "idle" ? { loading: true } : {})}>Send test</s-button>
          </s-stack>
          {testResult ? (
            <s-box paddingBlockStart="base">
              <s-banner tone={testResult.ok ? "success" : "critical"}>{testResult.message}</s-banner>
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
