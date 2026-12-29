-- CreateTable
CREATE TABLE "decision_slo_rollup" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT,
    "scopeKey" TEXT NOT NULL DEFAULT '__global__',
    "bucketStart" TIMESTAMP(3) NOT NULL,
    "bucketMinutes" INTEGER NOT NULL DEFAULT 1,
    "routePath" TEXT NOT NULL,
    "sampleCount" INTEGER NOT NULL DEFAULT 0,
    "degradedCount" INTEGER NOT NULL DEFAULT 0,
    "errorCount" INTEGER NOT NULL DEFAULT 0,
    "p50TotalMs" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "p95TotalMs" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "p99TotalMs" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "p95ComputeMs" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "sloBudgetMs" DOUBLE PRECISION NOT NULL DEFAULT 100,
    "withinBudget" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "decision_slo_rollup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant_usage_rollup" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "projectId" TEXT,
    "scopeKey" TEXT NOT NULL,
    "bucketStart" TIMESTAMP(3) NOT NULL,
    "bucketGranularity" TEXT NOT NULL DEFAULT 'hour',
    "metric" TEXT NOT NULL,
    "runCount" INTEGER NOT NULL DEFAULT 0,
    "blockedCount" INTEGER NOT NULL DEFAULT 0,
    "totalQuantity" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "totalAmountUsd" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tenant_usage_rollup_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "decision_slo_rollup_scopeKey_bucketStart_bucketMinutes_rout_key" ON "decision_slo_rollup"("scopeKey", "bucketStart", "bucketMinutes", "routePath");

-- CreateIndex
CREATE INDEX "decision_slo_rollup_organizationId_bucketStart_idx" ON "decision_slo_rollup"("organizationId", "bucketStart");

-- CreateIndex
CREATE INDEX "decision_slo_rollup_routePath_bucketStart_idx" ON "decision_slo_rollup"("routePath", "bucketStart");

-- CreateIndex
CREATE UNIQUE INDEX "tenant_usage_rollup_scopeKey_bucketStart_bucketGranularity__key" ON "tenant_usage_rollup"("scopeKey", "bucketStart", "bucketGranularity", "metric");

-- CreateIndex
CREATE INDEX "tenant_usage_rollup_organizationId_bucketStart_idx" ON "tenant_usage_rollup"("organizationId", "bucketStart");

-- AddForeignKey
ALTER TABLE "decision_slo_rollup" ADD CONSTRAINT "decision_slo_rollup_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_usage_rollup" ADD CONSTRAINT "tenant_usage_rollup_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_usage_rollup" ADD CONSTRAINT "tenant_usage_rollup_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;
