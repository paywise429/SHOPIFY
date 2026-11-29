-- CreateTable
CREATE TABLE "Setting" (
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
    "buttonText" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateIndex
CREATE UNIQUE INDEX "Setting_shop_key" ON "Setting"("shop");
