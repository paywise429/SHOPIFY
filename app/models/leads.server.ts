import prisma from "../db.server";
import { findLocation, findWilaya } from "../lib/algeria.server";
import { leadAbandonedPayload } from "../lib/webhook-payloads";
import { enqueueWebhook, getWebhookConfig } from "../services/webhooks.server";
import { getSheetsConfig } from "../services/sheets.server";
import { leadRow } from "../lib/sheets";
import { localPhone } from "../lib/order-format";

export const ABANDONED_AFTER_MS = 30 * 60_000;
const CONVERT_LOOKBACK_MS = 7 * 24 * 60 * 60_000;
const RETENTION_MS = 90 * 24 * 60 * 60_000;

export type LeadInput = {
  clientToken: string;
  phone: string;
  name?: string;
  wilaya?: string;
  commune?: string;
  productId?: string;
  productTitle?: string;
  variantId?: string;
};

/** One lead per form render; later updates refine it. Converted leads are never reopened. */
export async function upsertLead(shop: string, d: LeadInput) {
  const existing = await prisma.lead.findUnique({ where: { clientToken: d.clientToken } });
  if (existing && (existing.shop !== shop || existing.status !== "open")) return;
  const data = {
    phone: d.phone,
    name: d.name || null,
    wilayaCode: d.wilaya || null,
    commune: d.commune || null,
    productId: d.productId || null,
    productTitle: d.productTitle || null,
    variantId: d.variantId || null,
  };
  if (existing) await prisma.lead.update({ where: { id: existing.id }, data });
  else await prisma.lead.create({ data: { shop, clientToken: d.clientToken, ...data } });
}

/** The submitted form's lead, plus any open lead from the same phone in the last 7 days. */
export const markLeadsConverted = (shop: string, clientToken: string, phone: string, orderName: string) =>
  prisma.lead.updateMany({
    where: {
      shop,
      status: "open",
      OR: [{ clientToken }, { phone, createdAt: { gte: new Date(Date.now() - CONVERT_LOOKBACK_MS) } }],
    },
    data: { status: "converted", orderName },
  });

export const listLeads = (shop: string, status: "open" | "converted" | "all", take = 200) =>
  prisma.lead.findMany({
    where: { shop, ...(status === "all" ? {} : { status }) },
    orderBy: { createdAt: "desc" },
    take,
  });

/**
 * Leads still open 30 min after capture are "abandoned": queue a lead.abandoned
 * webhook once (if the shop forwards leads). Only leads from the last 7 days are
 * considered, so enabling the option later doesn't flood the CRM with history.
 */
export async function sweepAbandonedLeads(limit = 50) {
  const now = Date.now();
  const leads = await prisma.lead.findMany({
    where: {
      status: "open",
      notifiedAt: null,
      createdAt: { lte: new Date(now - ABANDONED_AFTER_MS), gte: new Date(now - CONVERT_LOOKBACK_MS) },
    },
    orderBy: { createdAt: "asc" },
    take: limit,
  });
  type Targets = { crm: Awaited<ReturnType<typeof getWebhookConfig>>; sheets: Awaited<ReturnType<typeof getSheetsConfig>> };
  const configs = new Map<string, Targets>();
  for (const lead of leads) {
    if (!configs.has(lead.shop)) {
      configs.set(lead.shop, {
        crm: await getWebhookConfig(lead.shop).catch(() => null),
        sheets: await getSheetsConfig(lead.shop).catch(() => null),
      });
    }
    const { crm, sheets } = configs.get(lead.shop)!;
    // Mark first so a crash can't double-send; the delivery rows then carry the retries.
    await prisma.lead.update({ where: { id: lead.id }, data: { notifiedAt: new Date() } });
    const where = lead.wilayaCode
      ? (lead.commune && findLocation(lead.wilayaCode, lead.commune)) || findWilaya(lead.wilayaCode)
      : null;
    if (crm?.sendLeads) {
      await enqueueWebhook(lead.shop, "lead.abandoned", leadAbandonedPayload(lead, where), { leadId: lead.id });
    }
    if (sheets?.sendLeads) {
      const loc = lead.wilayaCode && lead.commune ? findLocation(lead.wilayaCode, lead.commune) : null;
      const row = leadRow({
        date: lead.createdAt,
        name: lead.name ?? "",
        phoneLocal: localPhone(lead.phone),
        wilaya: where ? `${where.wilayaCode} - ${where.wilayaFr} (${where.wilayaAr})` : "",
        commune: loc ? `${loc.communeFr} (${loc.communeAr})` : (lead.commune ?? ""),
        product: lead.productTitle ?? "",
      });
      await enqueueWebhook(lead.shop, "sheets.lead", { type: "lead", row }, { leadId: lead.id }, "sheets");
    }
  }
}

/** Personal-data retention: delete leads older than 90 days. */
export const purgeOldLeads = () =>
  prisma.lead.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - RETENTION_MS) } } });
