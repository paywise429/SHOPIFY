import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { getSettings } from "../models/settings.server";

// Overview: one line per area, each linking to its own page.
export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const since = new Date(Date.now() - 7 * 24 * 60 * 60_000);
  const [s, orders, openLeads, failedHooks] = await Promise.all([
    getSettings(shop),
    prisma.orderLog.count({ where: { shop, shopifyStatus: "ok", createdAt: { gte: since } } }),
    prisma.lead.count({ where: { shop, status: "open", createdAt: { gte: since } } }),
    prisma.webhookDelivery.count({ where: { shop, status: "failed", createdAt: { gte: since } } }),
  ]);
  return {
    orders,
    areas: [
      { href: "/app/form", title: "Form", on: true, text: s?.stickyEnabled === false ? "Sticky button off" : "Sticky button on" },
      { href: "/app/shipping", title: "Shipping rates", on: Boolean(s?.shippingEnabled), text: s?.shippingEnabled ? `Delivery: ${s.deliveryMode}` : "Delivery pricing off" },
      { href: "/app/telegram", title: "Telegram", on: Boolean(s?.telegramEnabled), text: s?.telegramEnabled ? "Sending new orders" : "Off" },
      { href: "/app/antispam", title: "Anti-spam", on: s?.dupCheckEnabled !== false || s?.rateLimitEnabled !== false, text: `Repeat flag ${s?.dupCheckEnabled === false ? "off" : "on"} · Rate limits ${s?.rateLimitEnabled === false ? "off" : "on"}` },
      { href: "/app/leads", title: "Leads", on: Boolean(s?.leadsEnabled), text: s?.leadsEnabled ? `${openLeads} not ordered (7 days)` : "Capture off" },
      { href: "/app/pixels", title: "Pixels", on: Boolean(s?.metaPixelId || s?.tiktokPixelId), text: [s?.metaPixelId && "Meta", s?.tiktokPixelId && "TikTok"].filter(Boolean).join(" + ") || "None" },
      { href: "/app/sheets", title: "Google Sheets", on: Boolean(s?.sheetsEnabled), text: s?.sheetsEnabled ? [s.sheetsSendOrders && "Orders", s.sheetsSendLeads && "Leads"].filter(Boolean).join(" + ") || "Nothing selected" : "Not connected" },
      { href: "/app/crm", title: "Link CRM", on: Boolean(s?.crmEnabled), text: s?.crmEnabled ? (failedHooks ? `${failedHooks} failed deliveries (7 days)` : "Forwarding") : "Not linked" },
    ],
  };
};

export default function Index() {
  const { orders, areas } = useLoaderData<typeof loader>();
  return (
    <s-page heading="DZ COD Form">
      <s-section heading={`${orders} COD orders in the last 7 days`}>
        <s-table>
          <s-table-header-row>
            <s-table-header listSlot="primary">Area</s-table-header>
            <s-table-header listSlot="inline">Status</s-table-header>
            <s-table-header listSlot="labeled">Details</s-table-header>
          </s-table-header-row>
          <s-table-body>
            {areas.map((a) => (
              <s-table-row key={a.href}>
                <s-table-cell><s-link href={a.href}>{a.title}</s-link></s-table-cell>
                <s-table-cell><s-badge tone={a.on ? "success" : "neutral"}>{a.on ? "On" : "Off"}</s-badge></s-table-cell>
                <s-table-cell>{a.text}</s-table-cell>
              </s-table-row>
            ))}
          </s-table-body>
        </s-table>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
