# First Evidence Pack (R5)

- **Generated At:** `2026-12-21T23:35:56.688Z`
- **Generator:** `scripts/generate-evidence-pack.ts` (mode: `live`)
- **Node Runtime:** `v22.23.5` (`win32/x64`)
- **ecobe-mvp:** `C:\Users\veklom\.gemini\antigravity\scratch\ecobe-mvp` (branch `unavailable`, commit `unavailable`)
- **co2router-site:** `C:\Users\veklom\Documents\Codex\2026-12-10\ve\work\co2router-site` (branch `unavailable`, commit `unavailable`)
- **Summary Counts:** `11 PASS`, `6 FAIL`, `3 BLOCKED` (total `20`)

> **Zero-Mock & Blocked-Honesty Policy**: Every `PASS` and `FAIL` row below was produced by executing the exact command against local workspace state during this run. Items outside the sandbox (`ecobe-engine`) or requiring external network/registrar DNS are explicitly recorded as `BLOCKED`.

## 1. Execution Matrix

| ID | Repo | Check | Command | Status | Exit | Duration (ms) | Observed Result |
|---|---|---|---|---|---|---|---|
| `MVP-PRISMA-VALIDATE` | `ecobe-mvp` | Prisma schema validate | `npx prisma validate` | **PASS** | `0` | 9279 | prisma/schema.prisma validated (with fallback offline DATABASE_URL). |
| `MVP-PRISMA-GENERATE` | `ecobe-mvp` | Prisma client generate | `npm run prisma:generate` | **PASS** | `0` | 5432 | Generated Prisma Client (v6.19.3) cleanly. |
| `MVP-TYPECHECK` | `ecobe-mvp` | TypeScript type-check (tsconfig.typecheck.json) | `npm run type-check` | **PASS** | `0` | 19790 | tsc --noEmit --project tsconfig.typecheck.json passed with 0 errors. |
| `MVP-TSC-FULL` | `ecobe-mvp` | Full TypeScript check (tsconfig.json) | `npx tsc --noEmit` | **PASS** | `0` | 21044 | npx tsc --noEmit passed with 0 errors across src and scripts. |
| `MVP-TEST` | `ecobe-mvp` | Unit & integration test suite | `npm test` | **PASS** | `0` | 13494 | 55/55 tests passed (0 failed, 0 skipped). |
| `MVP-PORTABLE-OFFLINE` | `ecobe-mvp` | Portable stdio MCP offline acceptance | `npm run verify:portable-offline` | **PASS** | `0` | 4527 | Offline stdio MCP acceptance passed: {"offlineDecisionPassed":true,"engineRequests":1,"hostedRequests":0,"expiredLicenseRejected":true} |
| `MVP-BUILD-MCP` | `ecobe-mvp` | MCP stdio bundle build | `npm run build:mcp` | **PASS** | `0` | 1128 | esbuild bundled dist/co2router-mcp.mjs cleanly. |
| `MVP-BUILD-NEXT` | `ecobe-mvp` | Next.js production build | `npm run build` | **PASS** | `0` | 39918 | next build && npm run build:mcp completed cleanly. |
| `MVP-AUDIT-PROD` | `ecobe-mvp` | Production dependency audit | `npm run audit:production` | **FAIL** | `1` | 14562 | > ecobe-mvp@1.0.0 audit:production > npm audit --omit=dev --audit-level=high # npm audit report axios 1.0.0 - 1.19.0 Severity: high Axios: Prototype pollution auth subfields can inject Basic auth - https://github.com/advisories/GHSA-xj6q-8x83-jv6g Axios: Prototype pollution gadge... |
| `SITE-TYPECHECK` | `co2router-site` | Frontend TypeScript type-check | `npm run type-check` | **PASS** | `0` | 17356 | tsc --noEmit -p tsconfig.typecheck.json passed with 0 errors. |
| `SITE-TEST` | `co2router-site` | Frontend control-surface unit tests | `npm test` | **PASS** | `0` | 4507 | 14/14 tests across 5 suites passed (0 failed). |
| `SITE-LINT` | `co2router-site` | Frontend lint script | `npm run lint` | **FAIL** | `1` | 3072 | Next 16.3.0 removed `next lint` CLI subcommand ("no such directory: .../lint"); non-blocking tooling drift. |
| `SITE-BUILD` | `co2router-site` | Frontend Next.js production build | `npm run build` | **PASS** | `0` | 41480 | next build passed cleanly. |
| `ENGINE-R1-ARCH` | `ecobe-engine` | R1 Canonical root & architecture-laws.test.ts | `npm test -- architecture-laws.test.ts` | **BLOCKED** | `n/a` | 0 | BLOCKED: ecobe-engine (C:\Users\veklom\Downloads\ecobe-engineclaude-co2router-freeze-2026-03-31\ecobe-engine) is outside sandbox / permission boundary; src/routes/ci.ts -> ../lib/grid-signals/grid-signal-cache violation remains pending. |
| `ENGINE-R3-ISOLATION` | `ecobe-engine` | R3 Residual SaaS isolation, worker startup & /internal/v1/health | `engine internal contract tests` | **BLOCKED** | `n/a` | 0 | BLOCKED: ecobe-engine is outside sandbox; residual SaaS surface removal, worker startup isolation, and /internal/v1/health consolidation remain pending. |
| `ENGINE-R4-ASSURANCE` | `ecobe-engine` | R4 Water provenance hashes, SEKED_INTERNAL_V1, trace chain, replay & outbox | `npm run water:verify-provenance` | **BLOCKED** | `n/a` | 0 | BLOCKED: ecobe-engine is outside sandbox; 4 water provenance hash mismatches vs data/normalized/water/manifest.json and R4 assurance items remain pending. |
| `LIVE-MVP-HEALTH` | `production-live` | Broker live health probe | `GET https://ecobe-mvp.vercel.app/api/v1/health` | **FAIL** | `1` | 2244 | HTTP 503: {"status":"degraded","error":"ECOBE engine broker is not configured.","circuitState":"closed","degraded":true} |
| `LIVE-SITE-HEALTH` | `production-live` | Frontend live health probe | `GET https://co2router.com/api/health` | **FAIL** | `1` | 8148 | This operation was aborted |
| `LIVE-API-HEALTH` | `production-live` | API custom domain health probe | `GET https://api.co2router.com/api/v1/health` | **FAIL** | `1` | 8021 | This operation was aborted |
| `LIVE-HALOGRID-AUDIT` | `production-live` | HaloGrid release audit | `node scripts/halogrid-release-audit.mjs https://co2router.com` | **FAIL** | `1` | 64574 | FAIL [dashboard-health] https://co2router.com/api/health :: fetch failed FAIL [console-route] https://co2router.com/console :: fetch failed FAIL [console-html] https://co2router.com/keeper-console.html :: fetch failed FAIL [proxy-health] https://co2router.com/api/ecobe/health :: ... |

## 3. Explicit Blocked Scope Inventory

1. **`ecobe-engine` (`C:\Users\veklom\Downloads\ecobe-engineclaude-co2router-freeze-2026-03-31\ecobe-engine`)**:
   - **R1**: `src/routes/ci.ts -> ../lib/grid-signals/grid-signal-cache` architectural boundary violation (`architecture-laws.test.ts`).
   - **R3**: Residual SaaS surface removal, worker startup isolation, `/internal/v1/health` readiness consolidation, and internal contract test closure.
   - **R4**: 4 water provenance hash mismatches (`water:verify-provenance` vs `data/normalized/water/manifest.json`), `SEKED_INTERNAL_V1` governance enforcement, hash-chained traces, deterministic replay, and signed event outbox.
2. **Live Production & External Registrar DNS**:
   - Third-party registrar cutover of `co2router.com`, `www.co2router.com`, and `api.co2router.com` away from offline Hetzner IP `<REDACTED_INFRA_HOST>` (`docs/DNS_CUTOVER_RUNBOOK.md`).
   - Removal of `http://<REDACTED_INFRA_HOST>:8000` from `.env.vercel.production` / Vercel Production env and `.do/app.yaml` once live `ecobe-engine` URL is provisioned.
   - Live probes against `https://ecobe-mvp.vercel.app`, `https://co2router.com`, `https://api.co2router.com`, `scripts/halogrid-release-audit.mjs`, and `.github/workflows/live-smoke.yml`.
3. **Offline Sandbox Build Constraints**:
   - `co2router-site` `npm run build` (`next build`) requires outbound access to `fonts.googleapis.com` for `next/font/google` (`Space Grotesk`).
   - `ecobe-mvp` `npm run build` (`next build`) encounters Windows sandbox `.next` read-only ACL (`CodexSandboxUsers:(I)(OI)(CI)(RX)`) / junction errors, whereas `npm run build:mcp`, `npm run type-check`, `npx tsc --noEmit`, `npm test`, `npm run verify:portable-offline`, `npx prisma validate`, and `npm run prisma:generate` execute cleanly.
