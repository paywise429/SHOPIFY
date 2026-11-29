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
    "buttonText" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_Setting" ("buttonText", "createdAt", "crmEnabled", "crmHeadersEnc", "crmMethod", "crmPayloadTemplate", "crmUrl", "hideBuyButton", "id", "shippingEnabled", "shop", "telegramChatId", "telegramEnabled", "telegramTemplate", "telegramTokenEnc", "updatedAt") SELECT "buttonText", "createdAt", "crmEnabled", "crmHeadersEnc", "crmMethod", "crmPayloadTemplate", "crmUrl", "hideBuyButton", "id", "shippingEnabled", "shop", "telegramChatId", "telegramEnabled", "telegramTemplate", "telegramTokenEnc", "updatedAt" FROM "Setting";
DROP TABLE "Setting";
ALTER TABLE "new_Setting" RENAME TO "Setting";
CREATE UNIQUE INDEX "Setting_shop_key" ON "Setting"("shop");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
