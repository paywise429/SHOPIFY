import type { LoaderFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { findLocation, findWilaya } from "../lib/algeria.server";
import { toCsv } from "../lib/csv";
import { localPhone } from "../lib/order-format";
import { listLeads } from "../models/leads.server";

// GET /app/leads/export?status=open|converted|all -> CSV (fetched with the App Bridge session token).
export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const raw = new URL(request.url).searchParams.get("status");
  const status = raw === "converted" || raw === "all" ? raw : "open";
  const leads = await listLeads(session.shop, status, 5000);
  const csv = toCsv(
    ["captured_at", "status", "name", "phone", "phone_local", "wilaya_code", "wilaya", "commune", "product", "order"],
    leads.map((l) => {
      const loc = l.wilayaCode
        ? (l.commune && findLocation(l.wilayaCode, l.commune)) || findWilaya(l.wilayaCode)
        : null;
      return [
        l.createdAt.toISOString(),
        l.status,
        l.name,
        l.phone,
        localPhone(l.phone),
        l.wilayaCode,
        loc ? `${loc.wilayaFr} (${loc.wilayaAr})` : "",
        l.commune,
        l.productTitle,
        l.orderName,
      ];
    }),
  );
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="leads-${status}-${new Date().toISOString().slice(0, 10)}.csv"`,
    },
  });
};
