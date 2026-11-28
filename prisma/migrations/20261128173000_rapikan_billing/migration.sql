-- CreateTable
CREATE TABLE "TrafficSample" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "rxBps" INTEGER NOT NULL DEFAULT 0,
    "txBps" INTEGER NOT NULL DEFAULT 0,
    "activeCustomers" INTEGER NOT NULL DEFAULT 0,
    "totalCustomers" INTEGER NOT NULL DEFAULT 0,
    "onlineRouters" INTEGER NOT NULL DEFAULT 0,
    "routers" TEXT
);

-- CreateIndex
CREATE INDEX "TrafficSample_at_idx" ON "TrafficSample"("at");

-- CreateIndex
CREATE UNIQUE INDEX "Customer_routerId_ipAddress_key" ON "Customer"("routerId", "ipAddress");
