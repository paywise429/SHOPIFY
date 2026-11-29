-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_OrderLog" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "clientToken" TEXT NOT NULL,
    "shopifyOrderId" TEXT,
    "shopifyOrderName" TEXT,
    "phone" TEXT,
    "productId" TEXT,
    "flags" TEXT,
    "payload" JSONB NOT NULL,
    "shopifyStatus" TEXT NOT NULL DEFAULT 'pending',
    "telegramStatus" TEXT NOT NULL DEFAULT 'skipped',
    "crmStatus" TEXT NOT NULL DEFAULT 'skipped',
    "sheetsStatus" TEXT NOT NULL DEFAULT 'skipped',
    "lastError" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_OrderLog" ("attempts", "clientToken", "createdAt", "crmStatus", "flags", "id", "lastError", "payload", "phone", "productId", "shop", "shopifyOrderId", "shopifyOrderName", "shopifyStatus", "telegramStatus", "updatedAt") SELECT "attempts", "clientToken", "createdAt", "crmStatus", "flags", "id", "lastError", "payload", "phone", "productId", "shop", "shopifyOrderId", "shopifyOrderName", "shopifyStatus", "telegramStatus", "updatedAt" FROM "OrderLog";
DROP TABLE "OrderLog";
ALTER TABLE "new_OrderLog" RENAME TO "OrderLog";
CREATE UNIQUE INDEX "OrderLog_clientToken_key" ON "OrderLog"("clientToken");
CREATE INDEX "OrderLog_shop_createdAt_idx" ON "OrderLog"("shop", "createdAt");
CREATE INDEX "OrderLog_shop_phone_createdAt_idx" ON "OrderLog"("shop", "phone", "createdAt");
CREATE TABLE "new_Setting" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "telegramEnabled" BOOLEAN NOT NULL DEFAULT false,
    "telegramTokenEnc" TEXT,
    "telegramChatId" TEXT,
    "telegramTemplate" TEXT,
    "crmEnabled" BOOLEAN NOT NULL DEFAULT false,
    "crmUrl" TEXT,
    "crmMethod" TEXT NOT NULL DEFAULT 'POST',
    "crmHeadersEnc" TEXT,
    "crmPayloadTemplate" TEXT,
    "webhookSecretEnc" TEXT,
    "webhookSendOrders" BOOLEAN NOT NULL DEFAULT true,
    "webhookSendLeads" BOOLEAN NOT NULL DEFAULT false,
    "leadsEnabled" BOOLEAN NOT NULL DEFAULT false,
    "stickyEnabled" BOOLEAN NOT NULL DEFAULT true,
    "stickyText" TEXT,
    "metaPixelId" TEXT,
    "tiktokPixelId" TEXT,
    "sheetsEnabled" BOOLEAN NOT NULL DEFAULT false,
    "sheetsUrl" TEXT,
    "sheetsTokenEnc" TEXT,
    "sheetsSendOrders" BOOLEAN NOT NULL DEFAULT true,
    "sheetsSendLeads" BOOLEAN NOT NULL DEFAULT false,
    "hideBuyButton" BOOLEAN NOT NULL DEFAULT true,
    "shippingEnabled" BOOLEAN NOT NULL DEFAULT false,
    "deliveryMode" TEXT NOT NULL DEFAULT 'both',
    "sizeOptionNames" TEXT,
    "colorOptionNames" TEXT,
    "showSwatches" BOOLEAN NOT NULL DEFAULT true,
    "showFormImage" BOOLEAN NOT NULL DEFAULT true,
    "syncThemeGallery" BOOLEAN NOT NULL DEFAULT true,
    "dupCheckEnabled" BOOLEAN NOT NULL DEFAULT true,
    "rateLimitEnabled" BOOLEAN NOT NULL DEFAULT true,
    "phoneBlocklist" TEXT,
    "turnstileSiteKey" TEXT,
    "turnstileSecretEnc" TEXT,
    "buttonText" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_Setting" ("buttonText", "colorOptionNames", "createdAt", "crmEnabled", "crmHeadersEnc", "crmMethod", "crmPayloadTemplate", "crmUrl", "deliveryMode", "dupCheckEnabled", "hideBuyButton", "id", "leadsEnabled", "metaPixelId", "phoneBlocklist", "rateLimitEnabled", "shippingEnabled", "shop", "showFormImage", "showSwatches", "sizeOptionNames", "stickyEnabled", "stickyText", "syncThemeGallery", "telegramChatId", "telegramEnabled", "telegramTemplate", "telegramTokenEnc", "tiktokPixelId", "turnstileSecretEnc", "turnstileSiteKey", "updatedAt", "webhookSecretEnc", "webhookSendLeads", "webhookSendOrders") SELECT "buttonText", "colorOptionNames", "createdAt", "crmEnabled", "crmHeadersEnc", "crmMethod", "crmPayloadTemplate", "crmUrl", "deliveryMode", "dupCheckEnabled", "hideBuyButton", "id", "leadsEnabled", "metaPixelId", "phoneBlocklist", "rateLimitEnabled", "shippingEnabled", "shop", "showFormImage", "showSwatches", "sizeOptionNames", "stickyEnabled", "stickyText", "syncThemeGallery", "telegramChatId", "telegramEnabled", "telegramTemplate", "telegramTokenEnc", "tiktokPixelId", "turnstileSecretEnc", "turnstileSiteKey", "updatedAt", "webhookSecretEnc", "webhookSendLeads", "webhookSendOrders" FROM "Setting";
DROP TABLE "Setting";
ALTER TABLE "new_Setting" RENAME TO "Setting";
CREATE UNIQUE INDEX "Setting_shop_key" ON "Setting"("shop");
CREATE TABLE "new_WebhookDelivery" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "target" TEXT NOT NULL DEFAULT 'crm',
    "event" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastStatus" INTEGER,
    "lastError" TEXT,
    "orderLogId" TEXT,
    "leadId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_WebhookDelivery" ("attempts", "createdAt", "event", "id", "lastError", "lastStatus", "leadId", "nextAttemptAt", "orderLogId", "payload", "shop", "status", "updatedAt") SELECT "attempts", "createdAt", "event", "id", "lastError", "lastStatus", "leadId", "nextAttemptAt", "orderLogId", "payload", "shop", "status", "updatedAt" FROM "WebhookDelivery";
DROP TABLE "WebhookDelivery";
ALTER TABLE "new_WebhookDelivery" RENAME TO "WebhookDelivery";
CREATE INDEX "WebhookDelivery_status_nextAttemptAt_idx" ON "WebhookDelivery"("status", "nextAttemptAt");
CREATE INDEX "WebhookDelivery_shop_createdAt_idx" ON "WebhookDelivery"("shop", "createdAt");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
