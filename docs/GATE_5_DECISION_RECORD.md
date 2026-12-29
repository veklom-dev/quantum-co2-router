# Gate 5 Decision Record (ADR-005): CO2 Router Remediation, Hardening & Strategic Resolution

**Decision ID:** `ADR-005 / GATE-5`  
**Date:** `2026-12-19`  
**Status:** `CONDITIONAL HOLD` *(M1–M5 broker & frontend hardening complete and locally verified; Gate 5 production sign-off blocked pending `ecobe-engine` R1/R3/R4 closure and live DNS cutover)*  
**Repositories Covered:** `ecobe-engine` (Canonical Core Engine), `ecobe-mvp` (MCP Broker & Governance Control Plane), `co2router-site` (Public & Operator Control Surface)

---

## 1. Context

The CO2 Router platform operates across three strict boundaries:

1. **Canonical Core Engine (`ecobe-engine`)**: Authoritative carbon/water signal ingestion, region scoring, provider failover, water provenance verification, deterministic replay, and signed decision traces.
2. **MCP Broker & Governance Control Plane (`ecobe-mvp`)**: Customer-facing `/api/v1/*` API, API key & organization/project RBAC, billing/x402 settlement, portable stdio/HTTP MCP server (`CO2_ROUTER_TOOLS`), Platinum SLO/usage rollups, and thin runtime execution adapters.
3. **Public & Operator Control Surface (`co2router-site`)**: Public documentation/marketing site, HaloGrid operator console, and `/api/ecobe/*` Next.js proxy.

An end-to-end production readiness review (R1–R6) identified:
- **R1 / R3 / R4 defects in `ecobe-engine`**: `src/routes/ci.ts -> ../lib/grid-signals/grid-signal-cache` architectural boundary violation (`architecture-laws.test.ts`), residual SaaS/worker coupling, fragmented health readiness vs `/internal/v1/health`, and 4 water provenance hash mismatches in `data/normalized/water/manifest.json` alongside `SEKED_INTERNAL_V1` / hash-chained trace / deterministic replay / signed event outbox hardening.
- **R2 production timeout & provenance 404 failures across `ecobe-mvp` & `co2router-site`**: Unbounded `fetch`/`axios` calls against an unreachable `ECOBE_ENGINE_URL` (`http://<REDACTED_INFRA_HOST>:8000`), lack of route-group circuit breakers, a 1-year (`365d`) overview cache in `co2router-site`, sliding TTLs promoting degraded snapshots in `ecobe-mvp`, missing internal-key forwarding for `ci/decisions/:id/trace*` and `replay`, raw `404`/`502` handling for `/api/v1/water/provenance`, and registrar DNS for `co2router.com` / `api.co2router.com` pointing to offline Hetzner IP `<REDACTED_INFRA_HOST>`.
- **R6 strategic resolution gaps**: Missing persisted SLO and tenant usage rollups (`decision_slo_rollup`, `tenant_usage_rollup`) and missing thin enforcement adapters for Kubernetes admission control and GitLab CI pipelines.

---

## 2. Architectural Decisions

### Decision 1: Enforce Single Deterministic Engine Boundary (Zero Logic Forking)
- Neither `ecobe-mvp` nor `co2router-site` may reimplement carbon/water scoring, provider failover, or region allocation locally (`docs/REPO_BOUNDARY.md`, `docs/ENGINE_INTERFACE.md`).
- All runtime execution adapters (`ecobe.kubernetes.adapter.v1`, `ecobe.gitlab-ci.adapter.v1`, MCP `co2router_route`) forward requests through `ecobe-mvp` -> `ecobe-engine` (`POST /api/v1/ci/route` / `/internal/v1/routing-decisions`) and attach `adapterContext` for trace/replay attribution.
- When `ecobe-engine` is unreachable, degraded responses MUST declare `degraded: true`, `verificationStatus: 'unavailable'`, and `x-ecobe-degraded` / `x-co2router-degraded` headers rather than fabricating live routing or dataset hashes.

### Decision 2: R2 Resilience, Minute-Bucket Caching & Water Provenance Semantics
- **Route-Group Circuit Breakers (`ecobe-mvp/src/lib/circuit-breaker.ts`, `co2router-site/src/lib/control-surface/circuit-breaker.ts`)**:
  - Circuit breakers are keyed by intent (`health-probes`, `decision-write`, `decision-read`, `water-provenance`, `seked`, `convergeos`, `proxy:<prefix>`) so telemetry/read outages never trip `POST ci/route` writes or broker-local routes (`/api/v1/runs`, `/api/v1/policies`, `/api/v1/rollups`).
  - `4xx` responses (including `/water/provenance` `404`) **never** increment circuit failure counts; only transport errors, timeouts, and `5xx` responses trip the circuit (threshold `3`, cooldown `30_000ms`, `<5ms` open short-circuit).
- **Bounded Timeouts**:
  - Health probes default to `3_000ms` (`ECOBE_HEALTH_TIMEOUT_MS`, clamped `[1_000, 15_000]`).
  - Standard engine/broker calls default to `8_000ms` (`ECOBE_ENGINE_TIMEOUT_MS` / `MCP_TIMEOUT_MS`, clamped `[1_000, 60_000]`), wrapped with `AbortController` and `try/catch` (eliminating unhandled `500`s in `/api/ecobe/[...path]`, `/api/dashboard/kpis`, `/api/dashboard/regions`, and `/api/providers/health`).
- **Deterministic UTC Minute-Bucket Caching**:
  - `MinuteBucketCache` (`bucketId = Math.floor(nowMs / bucketMs)`, single-flight coalescing, bounded `maxEntries = 128` FIFO eviction, LKG stale-while-error fallback) replaces the `365d` overview pin in `co2router-site` (`60_000ms` for overview, `5_000ms` for `live-system` / `command-center`) and sliding TTLs in `ecobe-mvp/src/lib/public-overview.ts`.
  - `ecobe-mvp` **never** promotes `{ status: 'degraded' }` snapshots to LKG or pins them for a full 60s bucket.
- **`/api/v1/water/provenance` Truthfulness**:
  - Dedicated route `ecobe-mvp/src/app/api/v1/water/provenance/route.ts` and `co2router-site/src/lib/control-surface/provenance-fallback.ts` **preserve** valid non-200 `WaterProvenance` JSON bodies (such as `503` reporting real hash mismatches) and synthesize the 4 canonical `unavailable` dataset entries (`aqueduct`, `aware`, `wwf`, `nrel`) **only** on `404`, transport/timeout/open-circuit failures, or invalid JSON, with `x-ecobe-degraded: water-provenance-fallback` / `x-co2router-degraded: water-provenance-fallback`.
  - `engine-diagnostics`, `live-system`, and `command-center` inspect these headers and `body.degraded === true` so fallback envelopes never masquerade as healthy verification.
- **CORS & Proxy Auth Completeness**:
  - `ecobe-mvp/vercel.json` exposes `x-ecobe-degraded`, `x-ecobe-cache-bucket`, `x-ecobe-circuit-state`, and x402 payment headers (`PAYMENT-SIGNATURE`, `X-PAYMENT`, `PAYMENT-REQUIRED`, `PAYMENT-RESPONSE`, `X-PAYMENT-RESPONSE`).
  - `co2router-site/src/app/api/ecobe/[...path]/route.ts` injects the internal API key for `ci/decisions/:id/trace`, `trace/raw`, and `replay` behind `src/proxy.ts` operator authorization.

### Decision 3: R6 Platinum Rollups (`ecobe-mvp`)
- **Schema (`prisma/schema.prisma`, `prisma/migrations/20261219000000_platinum_rollups/migration.sql`)**:
  - Added `DecisionSloRollup` (`@@map("decision_slo_rollup")`) keyed uniquely by `(scopeKey, bucketStart, bucketMinutes, routePath)` with server-computed `scopeKey` (`"__global__"` or `organizationId`) and `withinBudget` (`p95TotalMs <= sloBudgetMs`).
  - Added `TenantUsageRollup` (`@@map("tenant_usage_rollup")`) keyed uniquely by `(scopeKey, bucketStart, bucketGranularity, metric)` with `scopeKey = "${organizationId}:${projectId ?? '__all__'}"`.
- **Service & API (`src/lib/rollups.ts`, `src/app/api/v1/rollups/route.ts`)**:
  - `GET /api/v1/rollups`: requires `dashboard:read`, enforces `assertOrganizationAccess` (platform-admin only for `__global__` or cross-tenant queries), validates ISO datetimes strictly (`400` on invalid or `from > to`), and clamps `limit` to `[1, 500]`.
  - `POST /api/v1/rollups`: requires `rollups:write` / `runs:write` / platform admin (never `dashboard:read` alone), restricts `__global__` writes to platform admins (`403` otherwise), validates non-empty non-negative sample arrays, and verifies `projectId` belongs to `organizationId` before idempotent upsert.

### Decision 4: R6 Thin Execution Adapters (`ecobe.kubernetes.adapter.v1` & `ecobe.gitlab-ci.adapter.v1`)
- **Kubernetes ValidatingAdmissionWebhook (`src/lib/adapters/kubernetes-admission.ts`, `src/app/api/v1/adapters/kubernetes/admission/route.ts`, `adapters/kubernetes/validating-webhook.yaml`)**:
  - Identity: `ecobe.kubernetes.adapter.v1` (`runtime: 'kubernetes'`, `controlPoint: 'ValidatingAdmissionWebhook'`).
  - Extracts workload annotations across Pod metadata, Deployment/Job `spec.template.metadata.annotations`, and CronJob `spec.jobTemplate.spec.template.metadata.annotations`.
  - Bounded engine call (`<= 5_000ms`, default `4_000ms`) so webhook replies stay well within `timeoutSeconds: 10`.
  - **Fail-Closed Default**: `run_now` / `reroute` -> `allowed: true`; `delay` / `throttle` -> `allowed: false` (`429`); `deny` -> `allowed: false` (`403`); engine unreachable/timeout/config error -> `allowed: false` (`503`) unless `co2router.com/fail-open: "true"`.
  - **Authentication**: Length-checked `timingSafeEqual` against `CO2ROUTER_K8S_WEBHOOK_TOKEN` or `authenticateApiKey(request)` fallback; production fails closed (`503`) if neither is configured and returns `401` on invalid/missing credentials.
- **GitLab CI Pipeline Template (`adapters/gitlab-ci/co2router-gate.gitlab-ci.yml`, `src/lib/adapters/gitlab-ci.ts`)**:
  - Identity: `ecobe.gitlab-ci.adapter.v1` (`runtime: 'gitlab_ci'`).
  - Uses GitLab `spec:inputs` (`broker_url`, `allowed_regions`, `estimated_kwh`, `policy_profile`, `fail_open` default `false`, `stage` default `.pre`), calls `POST /api/v1/ci/route` with `$CO2ROUTER_API_KEY` and CI metadata, enforces fail-closed exit codes, and emits `co2router.env` dotenv report artifacts.
  - Listed in `co2router-site/src/app/developers/adapters/page.tsx` alongside `ecobe.kubernetes.adapter.v1`.
  - Validated structurally via zero-dependency `validateGitLabTemplateContent()` checks (enforcing `spec:inputs`, `.co2router_gate`, `artifacts:reports:dotenv`, zero tabs, zero embedded secret literals).

---

## 3. Blocked Scope & Consequences

The following items remain **BLOCKED** by environment and permission boundaries in this workspace and MUST NOT be misrepresented as complete:

1. **`ecobe-engine` (`C:\Users\veklom\Downloads\ecobe-engineclaude-co2router-freeze-2026-03-31\ecobe-engine`) — BLOCKED**:
   - **R1**: Remediate `src/routes/ci.ts -> ../lib/grid-signals/grid-signal-cache` architectural boundary violation so `architecture-laws.test.ts` passes.
   - **R3**: Disable/remove residual SaaS surfaces in the engine, isolate worker startup, consolidate provider readiness into `/internal/v1/health`, and close engine internal contract tests.
   - **R4**: Resolve the 4 water provenance hash mismatches (`water:verify-provenance` vs `data/normalized/water/manifest.json`), enforce `SEKED_INTERNAL_V1` governance, and close hash-chained traces, deterministic replay verification, and signed event outbox inside `ecobe-engine`.
2. **External Infrastructure & Live Network Probes — BLOCKED**:
   - **R2 DNS & Env Cutover**: Registrar cutover of `co2router.com`, `www.co2router.com`, and `api.co2router.com` away from `<REDACTED_INFRA_HOST>` and removal of `http://<REDACTED_INFRA_HOST>:8000` from live Vercel/DigitalOcean secrets (`docs/DNS_CUTOVER_RUNBOOK.md`).
   - **R5 Live Verification**: Outbound probes (`https://ecobe-mvp.vercel.app`, `https://co2router.com`, `https://api.co2router.com`, `scripts/halogrid-release-audit.mjs`, `.github/workflows/live-smoke.yml`, `npm audit`) cannot run in the offline sandbox.
   - **Local Build Caveats**:
     - `co2router-site` `npm run build` fails offline while fetching `Space Grotesk` from `fonts.googleapis.com` (`next/font/google`).
     - `ecobe-mvp` `npm run build` fails inside the Windows sandbox due to OS ACL/junction restrictions on `.next` (`os error 5` / `EPERM`), while `npm run build:mcp`, `prisma validate`, `prisma generate`, `type-check`, `npm test` (49/49), and `verify:portable-offline` pass locally.

---

## 4. Gate 5 Exit Criteria (Required to Flip Status from `CONDITIONAL HOLD` to `APPROVED`)

| Gate ID | Exit Criterion | Owner | Verification Artifact |
|---|---|---|---|
| **G5-E1** | `ecobe-engine` `architecture-laws.test.ts` passes (`0` violations on `src/routes/ci.ts`) | Core Engine Maintainer | Engine CI / `npm test` log |
| **G5-E2** | `ecobe-engine` residual SaaS surfaces removed/disabled, worker startup isolated, `/internal/v1/health` consolidated, internal contract suite green | Core Engine Maintainer | Engine internal contract test output + `/internal/v1/health` 200 payload |
| **G5-E3** | `ecobe-engine` `water:verify-provenance` passes with `0` hash mismatches against `manifest.json`; `SEKED_INTERNAL_V1`, hash-chained trace, deterministic replay, and signed outbox verified | Core Engine Maintainer | `water:verify-provenance` output & R4 assurance receipt |
| **G5-D1** | Live `ecobe-engine` deployed on reachable HTTPS/private host; `http://<REDACTED_INFRA_HOST>:8000` removed from Vercel Production & `.do/app.yaml` | Platform Ops | Sanitized env diff & `/api/v1/ready` HTTP `200` |
| **G5-D2** | Registrar DNS for `co2router.com`, `www.co2router.com`, `api.co2router.com` cut over away from `<REDACTED_INFRA_HOST>` | Platform Ops | `dig +short` outputs (`docs/DNS_CUTOVER_RUNBOOK.md` §5) |
| **G5-L1** | `co2router-site` `npm run build` (online) + `node scripts/halogrid-release-audit.mjs https://co2router.com` + `.github/workflows/live-smoke.yml` pass | Platform Ops | Audit & workflow run logs |
| **G5-L2** | `npx tsx scripts/generate-evidence-pack.ts --live` passes in `ecobe-mvp` with zero `BLOCKED` or failed production gates | Release Manager | Updated `docs/evidence/FIRST_EVIDENCE_PACK.md` |
