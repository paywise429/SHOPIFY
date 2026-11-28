-- CreateTable
CREATE TABLE "OrderLog" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "clientToken" TEXT NOT NULL,
    "shopifyOrderId" TEXT,
    "shopifyOrderName" TEXT,
    "payload" JSONB NOT NULL,
    "shopifyStatus" TEXT NOT NULL DEFAULT 'pending',
    "telegramStatus" TEXT NOT NULL DEFAULT 'skipped',
    "crmStatus" TEXT NOT NULL DEFAULT 'skipped',
    "lastError" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateIndex
CREATE UNIQUE INDEX "OrderLog_clientToken_key" ON "OrderLog"("clientToken");

-- CreateIndex
CREATE INDEX "OrderLog_shop_createdAt_idx" ON "OrderLog"("shop", "createdAt");
