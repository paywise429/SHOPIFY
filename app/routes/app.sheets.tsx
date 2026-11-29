import { useRef } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { EncryptionKeyError } from "../lib/crypto.server";
import { buildAppsScript, SHEETS_URL_RE } from "../lib/sheets";
import { getSettings, saveSettings } from "../models/settings.server";
import { ensureSheetsToken, sendSheetsRow } from "../services/sheets.server";
import { retryDelivery } from "../services/webhooks.server";
import { fieldErrors, isOn, SaveBanners, useSaveToast, type SaveResult } from "../components/save-feedback";

type Result = SaveResult | { test: true; ok: boolean; message: string } | { regenerated: true } | { retried: boolean };

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  let token = "";
  let keyError = false;
  try {
    token = await ensureSheetsToken(shop);
  } catch (e) {
    if (!(e instanceof EncryptionKeyError)) throw e;
    keyError = true;
  }
  const [s, deliveries] = await Promise.all([
    getSettings(shop),
    prisma.webhookDelivery.findMany({ where: { shop, target: "sheets" }, orderBy: { createdAt: "desc" }, take: 20 }),
  ]);
  return {
    keyError,
    // The token is shown inside the script because the merchant must paste it into Apps Script.
    script: buildAppsScript(token || "SET_ENCRYPTION_KEY_ON_THE_SERVER_FIRST"),
    enabled: s?.sheetsEnabled ?? false,
    url: s?.sheetsUrl ?? "",
    sendOrders: s?.sheetsSendOrders ?? true,
    sendLeads: s?.sheetsSendLeads ?? false,
    deliveries: deliveries.map((d) => {
      const row = (d.payload as { row?: unknown[] }).row ?? [];
      return {
        id: d.id,
        kind: d.event === "sheets.lead" ? "Lead" : "Order",
        ref: String(row[1] ?? ""), // order number, or the lead's name
        status: d.status,
        attempts: d.attempts,
        lastError: d.lastError ?? "",
        createdAt: d.createdAt.toISOString(),
      };
    }),
  };
};

export const action = async ({ request }: ActionFunctionArgs): Promise<Result> => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const fd = await request.formData();
  const intent = String(fd.get("intent") ?? "save");
  const url = String(fd.get("url") ?? "").trim();

  if (intent === "retry") return { retried: await retryDelivery(shop, String(fd.get("id"))) };
  if (intent === "regenerate") {
    await ensureSheetsToken(shop, true);
    return { regenerated: true };
  }
  if (intent === "test") {
    const target = url || (await getSettings(shop))?.sheetsUrl || "";
    if (!SHEETS_URL_RE.test(target)) {
      return { test: true, ok: false, message: "Paste the Web app URL first (https://script.google.com/macros/s/…/exec)." };
    }
    const now = new Date();
    const r = await sendSheetsRow({ url: target, token: await ensureSheetsToken(shop) }, "test", `test-${now.getTime()}`, [
      now.toISOString(), "TEST", "Test customer", "0550000000", "16 - Alger (الجزائر)", "Alger Centre (الجزائر الوسطى)",
      "Home", "Test product", "", 1, 400, 3400, "Test row from DZ COD Form — you can delete it",
    ]);
    return {
      test: true,
      ok: r.ok,
      message: r.ok ? "Connected: a TEST row was added to the Orders tab." : r.error ?? "Failed",
    };
  }

  const enabled = isOn(fd, "enabled");
  const errors: Record<string, string> = {};
  if (url && !SHEETS_URL_RE.test(url)) errors.url = "Must be an Apps Script Web app URL ending in /exec.";
  if (enabled && !url) errors.url = "Required to enable Google Sheets.";
  if (Object.keys(errors).length) return { ok: false, errors };
  await saveSettings(shop, {
    sheetsEnabled: enabled,
    sheetsUrl: url || null,
    sheetsSendOrders: isOn(fd, "sendOrders"),
    sheetsSendLeads: isOn(fd, "sendLeads"),
  });
  return { ok: true };
};

const TONE: Record<string, "success" | "critical" | "warning" | "info"> = {
  ok: "success",
  failed: "critical",
  pending: "warning",
  sending: "info",
};

export default function SheetsPage() {
  const d = useLoaderData<typeof loader>();
  const save = useFetcher<Result>();
  const test = useFetcher<Result>();
  const regen = useFetcher<Result>();
  const retry = useFetcher<Result>();
  const formRef = useRef<HTMLFormElement>(null);
  const shopify = useAppBridge();
  useSaveToast(save, "Google Sheets settings saved");
  const errors = fieldErrors(save.data);
  const testResult = test.data && "test" in test.data ? test.data : undefined;
  const on = (v: boolean) => (v ? { checked: true } : {});

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(d.script);
    } catch {
      // Clipboard API can be blocked inside the admin iframe: fall back to a hidden textarea.
      const ta = Object.assign(document.createElement("textarea"), { value: d.script });
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    shopify.toast.show("Script copied");
  };

  const runTest = () => {
    if (!formRef.current) return;
    const fd = new FormData(formRef.current);
    fd.set("intent", "test");
    test.submit(fd, { method: "post" });
  };

  return (
    <s-page heading="Google Sheets">
      {d.keyError ? (
        <s-banner tone="critical">The server is missing ENCRYPTION_KEY, so a secure token can&apos;t be created yet.</s-banner>
      ) : null}
      {regen.data && "regenerated" in regen.data ? (
        <s-banner tone="warning">New token created. Copy the updated script below into Apps Script and deploy a new version, or rows will be rejected.</s-banner>
      ) : null}

      <s-section heading="1. Add the script to your sheet">
        <s-stack direction="block" gap="base">
          <s-ordered-list>
            <s-list-item>Open your Google Sheet → Extensions → Apps Script.</s-list-item>
            <s-list-item>Replace everything in Code.gs with the script below, then click Save.</s-list-item>
            <s-list-item>Deploy → New deployment → type Web app. Execute as: Me. Who has access: Anyone. Click Deploy and allow access.</s-list-item>
            <s-list-item>Copy the Web app URL (ends with /exec), paste it below, and click Send test row.</s-list-item>
          </s-ordered-list>
          <s-paragraph color="subdued">
            Rows go to tabs named Orders and Leads (created automatically, with headers). If you change the script later,
            use Deploy → Manage deployments → Edit → New version so the URL stays the same.
          </s-paragraph>
          <s-stack direction="inline" gap="base">
            <s-button variant="primary" onClick={copy}>Copy script</s-button>
            <s-button onClick={() => regen.submit({ intent: "regenerate" }, { method: "post" })} {...(regen.state !== "idle" ? { loading: true } : {})}>
              Regenerate token
            </s-button>
          </s-stack>
          <s-box padding="base" background="subdued" borderRadius="base">
            <pre style={{ margin: 0, maxHeight: 320, overflow: "auto", fontSize: 12, lineHeight: 1.45, whiteSpace: "pre" }}>{d.script}</pre>
          </s-box>
        </s-stack>
      </s-section>

      <save.Form method="post" ref={formRef}>
        <SaveBanners result={save.data} />
        <s-section heading="2. Connect">
          <s-stack direction="block" gap="base">
            <s-switch label="Send rows to Google Sheets" name="enabled" value="on" {...on(d.enabled)}></s-switch>
            <s-text-field label="Apps Script Web app URL" name="url" value={d.url} placeholder="https://script.google.com/macros/s/…/exec" error={errors.url}></s-text-field>
            <s-checkbox label="New orders (Orders tab)" name="sendOrders" value="on" {...on(d.sendOrders)}></s-checkbox>
            <s-checkbox label="Abandoned leads (Leads tab)" name="sendLeads" value="on" details="Added 30 minutes after capture if the customer hasn't ordered. Requires lead capture (Leads page)." {...on(d.sendLeads)}></s-checkbox>
            <s-stack direction="inline" gap="base">
              <s-button type="submit" variant="primary" {...(save.state !== "idle" ? { loading: true } : {})}>Save</s-button>
              <s-button onClick={runTest} {...(test.state !== "idle" ? { loading: true } : {})}>Send test row</s-button>
            </s-stack>
            {testResult ? <s-banner tone={testResult.ok ? "success" : "critical"}>{testResult.message}</s-banner> : null}
          </s-stack>
        </s-section>
      </save.Form>

      <s-section heading="Recent rows" padding="none">
        {d.deliveries.length === 0 ? (
          <s-box padding="base"><s-paragraph color="subdued">Nothing sent yet.</s-paragraph></s-box>
        ) : (
          <s-table>
            <s-table-header-row>
              <s-table-header listSlot="primary">Row</s-table-header>
              <s-table-header listSlot="inline">Status</s-table-header>
              <s-table-header listSlot="labeled">Attempts</s-table-header>
              <s-table-header listSlot="labeled">Last error</s-table-header>
              <s-table-header listSlot="labeled">Time</s-table-header>
              <s-table-header>Action</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {d.deliveries.map((x) => (
                <s-table-row key={x.id}>
                  <s-table-cell>{x.kind} {x.ref}</s-table-cell>
                  <s-table-cell><s-badge tone={TONE[x.status] ?? "info"}>{x.status}</s-badge></s-table-cell>
                  <s-table-cell>{x.attempts}</s-table-cell>
                  <s-table-cell>{x.lastError}</s-table-cell>
                  <s-table-cell>{new Date(x.createdAt).toLocaleString()}</s-table-cell>
                  <s-table-cell>
                    {x.status === "failed" || x.status === "pending" ? (
                      <s-button variant="tertiary" onClick={() => retry.submit({ intent: "retry", id: x.id }, { method: "post" })}>Retry</s-button>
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
