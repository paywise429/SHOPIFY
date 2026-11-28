import prisma from "../db.server";
import { purgeOldLeads, sweepAbandonedLeads } from "../models/leads.server";
import { runDueDeliveries } from "./webhooks.server";

// Simple DB-backed job loop (no Redis): webhook retries + abandoned-lead sweep.
// Safe with several app instances: deliveries are claimed atomically in processDelivery.

const TICK_MS = 30_000;

declare global {
  // eslint-disable-next-line no-var
  var dzcodJobsStarted: boolean | undefined;
}

async function tick() {
  await runDueDeliveries().catch((e) => console.error(`[cod-form] webhook loop: ${String(e)}`));
  await sweepAbandonedLeads().catch((e) => console.error(`[cod-form] lead sweep: ${String(e)}`));
  if (Math.random() < 0.01) {
    await purgeOldLeads().catch(() => {});
    await prisma.webhookDelivery
      .deleteMany({ where: { status: "ok", createdAt: { lt: new Date(Date.now() - 30 * 24 * 60 * 60_000) } } })
      .catch(() => {});
  }
}

export function startBackgroundJobs() {
  if (globalThis.dzcodJobsStarted || process.env.DZCOD_DISABLE_JOBS === "1") return;
  globalThis.dzcodJobsStarted = true;
  let running = false;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    void tick().finally(() => {
      running = false;
    });
  }, TICK_MS);
  timer.unref();
}
