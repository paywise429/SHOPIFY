-- AlterTable
ALTER TABLE "OrderLog" ADD COLUMN "flags" TEXT;
ALTER TABLE "OrderLog" ADD COLUMN "phone" TEXT;
ALTER TABLE "OrderLog" ADD COLUMN "productId" TEXT;

-- CreateTable
CREATE TABLE "RateLimitHit" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "key" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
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
INSERT INTO "new_Setting" ("buttonText", "colorOptionNames", "createdAt", "crmEnabled", "crmHeadersEnc", "crmMethod", "crmPayloadTemplate", "crmUrl", "deliveryMode", "hideBuyButton", "id", "shippingEnabled", "shop", "showFormImage", "showSwatches", "sizeOptionNames", "syncThemeGallery", "telegramChatId", "telegramEnabled", "telegramTemplate", "telegramTokenEnc", "updatedAt") SELECT "buttonText", "colorOptionNames", "createdAt", "crmEnabled", "crmHeadersEnc", "crmMethod", "crmPayloadTemplate", "crmUrl", "deliveryMode", "hideBuyButton", "id", "shippingEnabled", "shop", "showFormImage", "showSwatches", "sizeOptionNames", "syncThemeGallery", "telegramChatId", "telegramEnabled", "telegramTemplate", "telegramTokenEnc", "updatedAt" FROM "Setting";
DROP TABLE "Setting";
ALTER TABLE "new_Setting" RENAME TO "Setting";
CREATE UNIQUE INDEX "Setting_shop_key" ON "Setting"("shop");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE INDEX "RateLimitHit_key_createdAt_idx" ON "RateLimitHit"("key", "createdAt");

-- CreateIndex
CREATE INDEX "OrderLog_shop_phone_createdAt_idx" ON "OrderLog"("shop", "phone", "createdAt");
