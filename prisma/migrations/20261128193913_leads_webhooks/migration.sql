-- CreateTable
CREATE TABLE "Lead" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "clientToken" TEXT NOT NULL,
    "name" TEXT,
    "phone" TEXT NOT NULL,
    "wilayaCode" TEXT,
    "commune" TEXT,
    "productId" TEXT,
    "productTitle" TEXT,
    "variantId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'open',
    "orderName" TEXT,
    "notifiedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "WebhookDelivery" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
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

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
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
INSERT INTO "new_Setting" ("buttonText", "colorOptionNames", "createdAt", "crmEnabled", "crmHeadersEnc", "crmMethod", "crmPayloadTemplate", "crmUrl", "deliveryMode", "dupCheckEnabled", "hideBuyButton", "id", "phoneBlocklist", "rateLimitEnabled", "shippingEnabled", "shop", "showFormImage", "showSwatches", "sizeOptionNames", "syncThemeGallery", "telegramChatId", "telegramEnabled", "telegramTemplate", "telegramTokenEnc", "turnstileSecretEnc", "turnstileSiteKey", "updatedAt") SELECT "buttonText", "colorOptionNames", "createdAt", "crmEnabled", "crmHeadersEnc", "crmMethod", "crmPayloadTemplate", "crmUrl", "deliveryMode", "dupCheckEnabled", "hideBuyButton", "id", "phoneBlocklist", "rateLimitEnabled", "shippingEnabled", "shop", "showFormImage", "showSwatches", "sizeOptionNames", "syncThemeGallery", "telegramChatId", "telegramEnabled", "telegramTemplate", "telegramTokenEnc", "turnstileSecretEnc", "turnstileSiteKey", "updatedAt" FROM "Setting";
DROP TABLE "Setting";
ALTER TABLE "new_Setting" RENAME TO "Setting";
CREATE UNIQUE INDEX "Setting_shop_key" ON "Setting"("shop");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE UNIQUE INDEX "Lead_clientToken_key" ON "Lead"("clientToken");

-- CreateIndex
CREATE INDEX "Lead_shop_createdAt_idx" ON "Lead"("shop", "createdAt");

-- CreateIndex
CREATE INDEX "Lead_shop_phone_idx" ON "Lead"("shop", "phone");

-- CreateIndex
CREATE INDEX "Lead_status_createdAt_idx" ON "Lead"("status", "createdAt");

-- CreateIndex
CREATE INDEX "WebhookDelivery_status_nextAttemptAt_idx" ON "WebhookDelivery"("status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "WebhookDelivery_shop_createdAt_idx" ON "WebhookDelivery"("shop", "createdAt");
