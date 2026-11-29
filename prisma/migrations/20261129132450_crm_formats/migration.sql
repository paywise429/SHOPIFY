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
    "crmFormat" TEXT NOT NULL DEFAULT 'default',
    "crmMapping" TEXT,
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
INSERT INTO "new_Setting" ("buttonText", "colorOptionNames", "createdAt", "crmEnabled", "crmHeadersEnc", "crmMethod", "crmPayloadTemplate", "crmUrl", "deliveryMode", "dupCheckEnabled", "hideBuyButton", "id", "leadsEnabled", "metaPixelId", "phoneBlocklist", "rateLimitEnabled", "sheetsEnabled", "sheetsSendLeads", "sheetsSendOrders", "sheetsTokenEnc", "sheetsUrl", "shippingEnabled", "shop", "showFormImage", "showSwatches", "sizeOptionNames", "stickyEnabled", "stickyText", "syncThemeGallery", "telegramChatId", "telegramEnabled", "telegramTemplate", "telegramTokenEnc", "tiktokPixelId", "turnstileSecretEnc", "turnstileSiteKey", "updatedAt", "webhookSecretEnc", "webhookSendLeads", "webhookSendOrders") SELECT "buttonText", "colorOptionNames", "createdAt", "crmEnabled", "crmHeadersEnc", "crmMethod", "crmPayloadTemplate", "crmUrl", "deliveryMode", "dupCheckEnabled", "hideBuyButton", "id", "leadsEnabled", "metaPixelId", "phoneBlocklist", "rateLimitEnabled", "sheetsEnabled", "sheetsSendLeads", "sheetsSendOrders", "sheetsTokenEnc", "sheetsUrl", "shippingEnabled", "shop", "showFormImage", "showSwatches", "sizeOptionNames", "stickyEnabled", "stickyText", "syncThemeGallery", "telegramChatId", "telegramEnabled", "telegramTemplate", "telegramTokenEnc", "tiktokPixelId", "turnstileSecretEnc", "turnstileSiteKey", "updatedAt", "webhookSecretEnc", "webhookSendLeads", "webhookSendOrders" FROM "Setting";
DROP TABLE "Setting";
ALTER TABLE "new_Setting" RENAME TO "Setting";
CREATE UNIQUE INDEX "Setting_shop_key" ON "Setting"("shop");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
