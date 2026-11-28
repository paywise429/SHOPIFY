import { useState } from "react";
import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData, useNavigate } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { findWilaya } from "../lib/algeria.server";
import { displayPhone } from "../lib/order-format";
import { listLeads } from "../models/leads.server";

type Status = "open" | "converted" | "all";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const raw = new URL(request.url).searchParams.get("status");
  const status: Status = raw === "converted" || raw === "all" ? raw : "open";
  const [leads, setting] = await Promise.all([
    listLeads(session.shop, status, 200),
    prisma.setting.findUnique({ where: { shop: session.shop }, select: { leadsEnabled: true } }),
  ]);
  return {
    status,
    enabled: setting?.leadsEnabled ?? false,
    leads: leads.map((l) => ({
      id: l.id,
      createdAt: l.createdAt.toISOString(),
      name: l.name ?? "",
      phone: l.phone,
      phoneDisplay: displayPhone(l.phone),
      wilaya: l.wilayaCode ? `${l.wilayaCode} - ${findWilaya(l.wilayaCode)?.wilayaFr ?? ""}` : "",
      commune: l.commune ?? "",
      product: l.productTitle ?? "",
      status: l.status,
      orderName: l.orderName ?? "",
    })),
  };
};

export default function LeadsPage() {
  const { status, enabled, leads } = useLoaderData<typeof loader>();
  const navigate = useNavigate();
  const shopify = useAppBridge();
  const [exporting, setExporting] = useState(false);

  // Fetch (App Bridge adds the session token), then save the file client-side.
  const exportCsv = async () => {
    setExporting(true);
    try {
      const res = await fetch(`/app/leads/export?status=${status}`);
      if (!res.ok) throw new Error(String(res.status));
      const url = URL.createObjectURL(await res.blob());
      const a = Object.assign(document.createElement("a"), {
        href: url,
        download: `leads-${status}-${new Date().toISOString().slice(0, 10)}.csv`,
      });
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      shopify.toast.show("Export failed", { isError: true });
    } finally {
      setExporting(false);
    }
  };

  return (
    <s-page heading="Leads (abandoned forms)">
      {!enabled ? (
        <s-banner tone="info">
          Lead capture is off. Turn on &quot;Save partially filled forms as leads&quot; in Settings.
        </s-banner>
      ) : null}
      <s-section>
        <s-grid gridTemplateColumns="1fr auto" gap="base" alignItems="end">
          <s-select
            label="Show"
            name="status"
            value={status}
            onChange={(e) => navigate(`?status=${e.currentTarget.value}`)}
          >
            <s-option value="open">Not ordered yet</s-option>
            <s-option value="converted">Ordered</s-option>
            <s-option value="all">All</s-option>
          </s-select>
          <s-button onClick={exportCsv} {...(exporting ? { loading: true } : {})}>
            Export CSV
          </s-button>
        </s-grid>
      </s-section>
      <s-section padding="none">
        {leads.length === 0 ? (
          <s-box padding="base">
            <s-paragraph color="subdued">No leads yet.</s-paragraph>
          </s-box>
        ) : (
          <s-table>
            <s-table-header-row>
              <s-table-header listSlot="primary">Customer</s-table-header>
              <s-table-header listSlot="labeled">Phone</s-table-header>
              <s-table-header listSlot="labeled">Wilaya / commune</s-table-header>
              <s-table-header listSlot="labeled">Product</s-table-header>
              <s-table-header listSlot="inline">Status</s-table-header>
              <s-table-header listSlot="labeled">Captured</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {leads.map((l) => (
                <s-table-row key={l.id}>
                  <s-table-cell>{l.name || "—"}</s-table-cell>
                  <s-table-cell>
                    <s-link href={`tel:${l.phone}`}>{l.phoneDisplay}</s-link>
                  </s-table-cell>
                  <s-table-cell>
                    {l.wilaya}
                    {l.commune ? ` / ${l.commune}` : ""}
                  </s-table-cell>
                  <s-table-cell>{l.product}</s-table-cell>
                  <s-table-cell>
                    {l.status === "converted" ? (
                      <s-badge tone="success">Ordered {l.orderName}</s-badge>
                    ) : (
                      <s-badge tone="warning">Not ordered</s-badge>
                    )}
                  </s-table-cell>
                  <s-table-cell>{new Date(l.createdAt).toLocaleString()}</s-table-cell>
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
