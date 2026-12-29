# Production Validation Matrix (R1–R6)

**Document ID:** `ECOBE-VALIDATION-MATRIX-001`  
**Last Verified:** `2026-12-19`  
**Evidence Pack:** [`docs/evidence/FIRST_EVIDENCE_PACK.md`](./evidence/FIRST_EVIDENCE_PACK.md)  
**Generator Command:** `npx tsx scripts/generate-evidence-pack.ts` (default offline-safe; pass `--live` for outbound checks)

---

## 1. Summary Status by Requirement Track

| Track | Scope | Local Broker / Site Status | Engine / Live Status | Overall Status |
|---|---|---|---|---|
| **R1** | Canonical Source of Truth & Architectural Boundary | **PASS** (broker/site boundary invariants verified) | **BLOCKED** (`ecobe-engine` outside sandbox) | **PARTIAL / BLOCKED (Engine)** |
| **R2** | Timeouts, Proxy Auth, Minute-Bucket Cache, Water Provenance, DNS Runbook | **PASS** (`ecobe-mvp` + `co2router-site` tests & type-check pass; DNS runbook authored) | **BLOCKED** (registrar DNS `<REDACTED_INFRA_HOST>` & offline `next/font/google` build) | **PARTIAL / BLOCKED (Live DNS)** |
| **R3** | Engine Hardening & Boundary Isolation | n/a (owned by `ecobe-engine`) | **BLOCKED** (`ecobe-engine` outside sandbox) | **BLOCKED** |
| **R4** | Assurance Readiness (Water Hashes, `SEKED_INTERNAL_V1`, Trace Chain, Replay, Outbox) | **PASS** (broker preserves real `WaterProvenance` errors without masking) | **BLOCKED** (`ecobe-engine` outside sandbox) | **BLOCKED** |
| **R5** | Production Validation Matrix & First Evidence Pack | **PASS** (`scripts/generate-evidence-pack.ts` & `FIRST_EVIDENCE_PACK.md` verified) | **BLOCKED** (live probes gated behind `--live`) | **PASS (Offline) / BLOCKED (Live)** |
| **R6** | Strategic Resolution (Gate 5 ADR, Platinum Rollups, K8s Webhook, GitLab CI) | **PASS** (Prisma validate/generate, type-check, `tsc --noEmit`, 49/49 `ecobe-mvp` tests, 14/14 `co2router-site` tests) | **BLOCKED** (live Gate 5 exit criteria G5-E1..E3, G5-D1..D2, G5-L1..L2) | **PASS (Code/Tests) / HOLD (Gate 5)** |

---

## 2. Detailed Verification Matrix

### R1 — Canonical Source of Truth & Architectural Boundary

| ID | Control / Deliverable | Repo | Verification Method / Command | Status | Observed Evidence |
|---|---|---|---|---|---|
| `R1-01` | Broker/Engine boundary (`REPO_BOUNDARY.md`, `ENGINE_INTERFACE.md`, `CO2_ROUTER_TOOLS` catalog) | `ecobe-mvp` | `npm test` (`mcp-tool-catalog.test.ts`, `mcp-protocol.test.ts`, `mcp-tool-executor.test.ts`) | **PASS** | Exit `0`; 49/49 tests pass, verifying single private-engine transport and zero local scoring reimplementation. |
| `R1-02` | Portable offline stdio MCP acceptance (`co2router-mcp.mjs`) | `ecobe-mvp` | `npm run verify:portable-offline` | **PASS** | Exit `0`; `{"offlineDecisionPassed":true,"engineRequests":1,"hostedRequests":0,"expiredLicenseRejected":true}`. |
| `R1-03` | Fix `src/routes/ci.ts -> ../lib/grid-signals/grid-signal-cache` architectural boundary violation | `ecobe-engine` | `architecture-laws.test.ts` in `C:\Users\veklom\Downloads\ecobe-engineclaude-co2router-freeze-2026-03-31\ecobe-engine` | **BLOCKED** | Outside sandbox / blocked by permissions; not read or modified. |

---

### R2 — Live Production Timeouts, Proxy Composition, Cache Discipline, Water Provenance & DNS Cutover

| ID | Control / Deliverable | Repo | Verification Method / Command | Status | Observed Evidence |
|---|---|---|---|---|---|
| `R2-01` | Broker route-group circuit breakers, bounded timeouts (`3000ms`/`8000ms`), `<5ms` open short-circuit, `4xx` non-tripping | `ecobe-mvp` | `npm test` (`src/__tests__/broker-resilience.test.ts`) + `npm run type-check` | **PASS** | Exit `0`; `broker-resilience.test.ts` passes within 49/49 suite; `type-check` passes with 0 errors. |
| `R2-02` | UTC `MinuteBucketCache` (60s overview, max 128 FIFO, LKG fallback, never promote degraded status) | `ecobe-mvp` | `npm test` (`src/__tests__/broker-resilience.test.ts`) | **PASS** | Exit `0`; verified single-flight coalescing, UTC bucket alignment, eviction, and degraded non-promotion. |
| `R2-03` | Dedicated `/api/v1/water/provenance` route (preserves non-200 `WaterProvenance` JSON; `unavailable` fallback only on `404`/transport/invalid JSON) | `ecobe-mvp` | `npm test` (`src/__tests__/broker-resilience.test.ts`) | **PASS** | Exit `0`; verified `503` hash-mismatch preservation and `404`/timeout fallback with `x-ecobe-degraded: water-provenance-fallback`. |
| `R2-04` | CORS header exposure (`x-ecobe-degraded`, `x-ecobe-cache-bucket`, `x-ecobe-circuit-state`, x402 headers) | `ecobe-mvp` | `vercel.json` inspection + `npm run type-check` | **PASS** | Verified in `ecobe-mvp/vercel.json`. |
| `R2-05` | Frontend proxy error wrapping (`try/catch`), bounded timeouts, internal key coverage for `ci/decisions/:id/trace*` & `replay`, `MinuteBucketCache` (60s overview / 5s control-surface), provenance normalization | `co2router-site` | `npm run type-check` & `npm test` (`src/__tests__/control-surface-resilience.test.ts`) | **PASS** | `type-check` exit `0`; `npm test` exit `0` (`14/14` tests across 5 suites pass). |
| `R2-06` | Frontend production build (`next build`) | `co2router-site` | `npm run build` | **BLOCKED** | Offline environment blocks `next/font/google` fetch for `Space Grotesk` (`fonts.googleapis.com`, observed exit `1`). |
| `R2-07` | Frontend lint script (`next lint`) | `co2router-site` | `npm run lint` | **FAIL** | Exit `1`; Next `16.3.0` removed `next lint` CLI subcommand (`Invalid project directory provided, no such directory: .../lint`). Non-blocking tooling drift. |
| `R2-08` | DNS cutover runbook (`<REDACTED_INFRA_HOST>` -> Vercel/DO; `.env.vercel.production` & `.do/app.yaml` remediation) | `ecobe-mvp` | `docs/DNS_CUTOVER_RUNBOOK.md` | **PASS** | Documented pre-cutover TTL (`300s`), env cleanup, cutover steps, `dig`/`curl`/`halogrid-release-audit.mjs` verification, and rollback. |
| `R2-09` | Registrar DNS cutover & live endpoint verification (`co2router.com`, `www.co2router.com`, `api.co2router.com`, `ecobe-mvp.vercel.app`) | `production-live` | `dig`, `halogrid-release-audit.mjs`, `.github/workflows/live-smoke.yml`, `generate-evidence-pack.ts --live` | **BLOCKED** | Sandbox network offline (`ENOTFOUND`) and registrar DNS (`<REDACTED_INFRA_HOST>`) is external. |

---

### R3 — Engine Hardening & Boundary Isolation

| ID | Control / Deliverable | Repo | Verification Method / Command | Status | Observed Evidence |
|---|---|---|---|---|---|
| `R3-01` | Disable/remove residual SaaS surfaces in engine | `ecobe-engine` | Engine test suite & route audit | **BLOCKED** | Engine repo outside sandbox / permission boundary. |
| `R3-02` | Isolate worker startup & consolidate provider readiness into `/internal/v1/health` | `ecobe-engine` | Engine startup & `/internal/v1/health` contract tests | **BLOCKED** | Engine repo outside sandbox / permission boundary. |

---

### R4 — Assurance Readiness

| ID | Control / Deliverable | Repo | Verification Method / Command | Status | Observed Evidence |
|---|---|---|---|---|---|
| `R4-01` | Fix 4 water provenance hash mismatches (`water:verify-provenance` vs `data/normalized/water/manifest.json`) | `ecobe-engine` | `npm run water:verify-provenance` | **BLOCKED** | Engine repo outside sandbox / permission boundary. |
| `R4-02` | Enforce `SEKED_INTERNAL_V1` governance, hash-chained traces, deterministic replay, and signed event outbox | `ecobe-engine` | Engine assurance & internal contract tests | **BLOCKED** | Engine repo outside sandbox / permission boundary. |

---

### R5 — Production Validation Matrix & First Evidence Pack

| ID | Control / Deliverable | Repo | Verification Method / Command | Status | Observed Evidence |
|---|---|---|---|---|---|
| `R5-01` | Deterministic offline-safe evidence generator (`--live` gated for outbound probes) | `ecobe-mvp` | `npx tsx scripts/generate-evidence-pack.ts` + `npx tsc --noEmit` + `npm run type-check` | **PASS** | Both `npm run type-check` and `npx tsc --noEmit` exit `0`; `generate-evidence-pack.ts` exits `0` (`9 PASS`, `1 FAIL`, `8 BLOCKED`, total `18`). |
| `R5-02` | `ecobe-mvp` Next.js production build & dependency audit | `ecobe-mvp` | `npm run build`, `npm run audit:production` | **BLOCKED** | `npm run build` blocked by Windows sandbox `.next` read-only ACL (`CodexSandboxUsers:(I)(OI)(CI)(RX)`) / junction restriction (`os error 5` / `EPERM`); `npm run audit:production` requires outbound HTTPS (`--live`). `npm run build:mcp` passes (exit `0`). |
| `R5-03` | Live production validation pack run (`--live`) | `production-live` | `npx tsx scripts/generate-evidence-pack.ts --live` | **BLOCKED** | Offline sandbox; run from online CI/operator workstation after DNS & engine cutover. |

---

### R6 — Strategic Resolution

| ID | Control / Deliverable | Repo | Verification Method / Command | Status | Observed Evidence |
|---|---|---|---|---|---|
| `R6-01` | Gate 5 Decision Record (`ADR-005`) | `ecobe-mvp` | `docs/GATE_5_DECISION_RECORD.md` | **PASS** | Authored formal ADR documenting R1–R6 scope, accepted resilience/R6 controls, blocked items, and Gate 5 exit criteria. |
| `R6-02` | Platinum Rollups Prisma schema & SQL migration (`decision_slo_rollup`, `tenant_usage_rollup`) | `ecobe-mvp` | `npx prisma validate` (with `DATABASE_URL`) & `npm run prisma:generate` | **PASS** | Both exit `0`; schema valid and Prisma Client v6.19.3 generated cleanly. |
| `R6-03` | Platinum Rollups service & `/api/v1/rollups` RBAC/tenant isolation | `ecobe-mvp` | `npm test` (`src/__tests__/platinum-rollups.test.ts`) + `npm run type-check` | **PASS** | Exit `0`; 6 subtests cover bucket alignment, percentiles, idempotent upsert, write scopes, `__global__` admin guard, project ownership, and ISO range validation. |
| `R6-04` | Thin Adapter 1 — Kubernetes Admission Webhook (`ecobe.kubernetes.adapter.v1`) | `ecobe-mvp` | `npm test` (`src/__tests__/kubernetes-admission.test.ts`) + `adapters/kubernetes/validating-webhook.yaml` | **PASS** | Exit `0`; verifies `timingSafeEqual` token auth, 503 prod unconfigured fail-closed, Pod/Deployment/CronJob annotation extraction, decision mapping, and fail-closed timeout/error behavior. |
| `R6-05` | Thin Adapter 2 — GitLab CI Pipeline Template (`ecobe.gitlab-ci.adapter.v1`) | `ecobe-mvp` | `npm test` (`src/__tests__/gitlab-ci-adapter.test.ts`) & `co2router-site` `src/__tests__/control-surface-resilience.test.ts` | **PASS** | Exit `0`; verifies `spec:inputs` structure, dotenv output, fail-closed exit codes, zero embedded secrets, and `co2router-site/src/app/developers/adapters/page.tsx` listing. |
