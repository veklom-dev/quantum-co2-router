# DNS Cutover & Upstream Engine Endpoint Runbook (R2)

**Document ID:** `ECOBE-RUNBOOK-DNS-001`  
**Scope:** `co2router.com`, `www.co2router.com`, `api.co2router.com`, `ecobe-mvp` (Vercel / DigitalOcean App Platform), and `co2router-site` (Vercel)  
**Status:** Ready for Operator Execution (Blocked in sandbox pending third-party registrar access & live `ecobe-engine` deployment)

---

## 1. Incident & Root Cause Summary

1. **Stale Registrar DNS (`<REDACTED_INFRA_HOST>`)**:
   - At the third-party DNS registrar, the `A` records for `co2router.com` and `api.co2router.com` (and/or wildcard/www records) currently point to an offline Hetzner host IP (`<REDACTED_INFRA_HOST>`).
   - Meanwhile, the live frontend (`co2router-site`) is deployed on Vercel (`https://co2router-site-nldens2io-dksummers-projects.vercel.app`) and the MCP/governance broker (`ecobe-mvp`) is deployed on Vercel (`https://ecobe-mvp.vercel.app`) and DigitalOcean App Platform (`.do/app.yaml`).
2. **Stale Upstream Engine Configuration (`http://<REDACTED_INFRA_HOST>:8000`)**:
   - `ecobe-mvp/.env.vercel.production` and `ecobe-mvp/.do/app.yaml` currently configure `ECOBE_ENGINE_URL` and `ECOBE_API_URL` as `http://<REDACTED_INFRA_HOST>:8000` (with CRLF `\r\n` trailing artifacts present in `.env.vercel.production`).
   - Until `ECOBE_ENGINE_URL` / `ECOBE_API_URL` point to a live, reachable `ecobe-engine` deployment (and registrar DNS points to Vercel/DigitalOcean targets), requests routed through `co2router.com` or `api.co2router.com` fail DNS/TCP connectivity or trigger `ecobe-mvp` R2 degraded circuit-breaker short-circuiting (`503` + `x-ecobe-circuit-state: open`).

---

## 2. Target Production Topology

| Hostname / Variable | Current (Broken) Value | Target Value | Hosting / Control Plane |
|---|---|---|---|
| `co2router.com` (apex) | `A <REDACTED_INFRA_HOST>` | Vercel Apex `A` (`76.76.21.21` or Vercel project-assigned `A`/ALIAS) | Vercel (`co2router-site`) |
| `www.co2router.com` | Points to Hetzner / unaligned | `CNAME` -> `cname.vercel-dns.com` (or Vercel project-assigned CNAME) | Vercel (`co2router-site`) |
| `api.co2router.com` | `A <REDACTED_INFRA_HOST>` | `CNAME` -> `ecobe-mvp` Vercel/DigitalOcean App Platform target hostname | `ecobe-mvp` Broker |
| `co2router-site` `MCP_API_URL` | `https://ecobe-mvp.vercel.app` | `https://api.co2router.com` (after cutover) or `https://ecobe-mvp.vercel.app` | `co2router-site` -> `ecobe-mvp` |
| `ecobe-mvp` `ECOBE_ENGINE_URL` / `ECOBE_API_URL` | `http://<REDACTED_INFRA_HOST>:8000` | Live HTTPS/private `ecobe-engine` URL (e.g., `https://<engine-service>.ondigitalocean.app` or internal VPC endpoint) | `ecobe-mvp` -> `ecobe-engine` |
| `ecobe-mvp` `NEXT_PUBLIC_APP_URL` | `https://co2router.tech` | `https://co2router.com` | `ecobe-mvp` |

> **Security Boundary Rule (`docs/REPO_BOUNDARY.md`, `docs/ENGINE_HARDENING_PLAN.md`)**:
> - `ecobe-engine` MUST remain private behind `Authorization: Bearer <ECOBE_ENGINE_INTERNAL_KEY>` (never exposed directly to browsers).
> - Production `ecobe-mvp` rejects insecure public `http://` engine URLs (`src/__tests__/mcp-tool-executor.test.ts`). Use `https://` (or private VPC/loopback only for local verification).
> - `USE_LOCAL_GOVERNANCE_FALLBACK` MUST remain `"false"` in production.

---

## 3. Pre-Cutover Checklist (T-24 Hours to T-1 Hour)

1. **Lower Registrar TTL (`300s`)**:
   - In the third-party DNS registrar console, lower TTL on `co2router.com`, `www.co2router.com`, and `api.co2router.com` to **`300` seconds** (5 minutes) at least one full previous-TTL window before cutover.
   - Verify current DNS TTL via `dig +nocmd co2router.com A +noall +answer` and `dig +nocmd api.co2router.com A +noall +answer`.
2. **Verify Live `ecobe-engine` Replacement Endpoint**:
   - Confirm `ecobe-engine` R1/R3/R4 remediation is complete and deployed to its live target host (separate from `<REDACTED_INFRA_HOST>`).
   - Probe the engine directly from an authorized ops runner (with `ECOBE_ENGINE_INTERNAL_KEY`):
     ```bash
     curl -fsS -H "Authorization: Bearer $ECOBE_ENGINE_INTERNAL_KEY" \
       "$NEW_ENGINE_URL/internal/v1/health"
     curl -fsS -H "Authorization: Bearer $ECOBE_ENGINE_INTERNAL_KEY" \
       "$NEW_ENGINE_URL/api/v1/water/provenance"
     ```
3. **Update `ecobe-mvp` Environment Variables (`.env.vercel.production` & `.do/app.yaml`)**:
   - Remove every reference to `<REDACTED_INFRA_HOST>:8000` from:
     - Vercel Production project environment (`vercel env rm` / `vercel env add` for `ECOBE_ENGINE_URL`, `ECOBE_API_URL`, `NEXT_PUBLIC_APP_URL`, ensuring **no trailing `\r\n`** in any value).
     - `ecobe-mvp/.do/app.yaml` (`services[0].envs` keys `ECOBE_ENGINE_URL`, `ECOBE_API_URL`, `NEXT_PUBLIC_APP_URL`).
   - Confirm `ECOBE_ENGINE_TIMEOUT_MS` is set to `8000` (or desired `[1000, 60000]` value) and `ECOBE_HEALTH_TIMEOUT_MS` is `3000`.
   - Confirm `ECOBE_ENGINE_INTERNAL_KEY` matches the live `ecobe-engine` service's internal auth key.
   - Trigger a clean deployment of `ecobe-mvp` and confirm `https://ecobe-mvp.vercel.app/api/v1/health` and `/api/v1/ready` return HTTP `200` with `x-ecobe-circuit-state: closed` and zero `x-ecobe-degraded` header.
4. **Pre-Bind Custom Domains & TLS Certificates**:
   - In **Vercel (`ecobe-mvp` / DigitalOcean App Platform)**: add `api.co2router.com` as a custom domain and inspect the exact assigned `CNAME` target.
   - In **Vercel (`co2router-site`)**: confirm `co2router.com` and `www.co2router.com` are attached to the `co2router-site` project and note the exact Vercel-assigned `A` / `CNAME` values.

---

## 4. Cutover Execution Procedure

Execute in a planned maintenance window with `dig`, `curl`, and Vercel/DO dashboards open:

1. **Step 1 — Cut Over Broker API Domain (`api.co2router.com`)**:
   - Update `api.co2router.com` at the third-party registrar from `A <REDACTED_INFRA_HOST>` to the Vercel or DigitalOcean App Platform target `CNAME` (TTL `300s`).
   - Wait for propagation (`dig +short api.co2router.com @1.1.1.1` and `@8.8.8.8`) and verify TLS certificate issuance.
   - Verify broker endpoints on `https://api.co2router.com`:
     ```bash
     curl -fsSi https://api.co2router.com/api/v1/health
     curl -fsSi https://api.co2router.com/api/v1/ready
     curl -fsSi https://api.co2router.com/api/v1/water/provenance
     curl -fsSi https://api.co2router.com/api/v1/public/overview
     ```
2. **Step 2 — Update Frontend Broker Target (`co2router-site`)**:
   - Confirm `MCP_API_URL` in `co2router-site` Vercel Production env points to `https://api.co2router.com` (or `https://ecobe-mvp.vercel.app` during transition) without trailing slashes or `\r\n`.
   - Redeploy `co2router-site` if `MCP_API_URL` changed.
3. **Step 3 — Cut Over Frontend Domains (`co2router.com` & `www.co2router.com`)**:
   - Update `co2router.com` `A` (or `ALIAS`/`ANAME`) record away from `<REDACTED_INFRA_HOST>` to Vercel's assigned target (`76.76.21.21` or project-specific IP).
   - Update `www.co2router.com` `CNAME` to Vercel's assigned `cname.vercel-dns.com` (or project-specific CNAME).
   - Confirm TLS certificates are active on both `https://co2router.com` and `https://www.co2router.com`.

---

## 5. Post-Cutover Verification

All four verification suites must pass with zero `<REDACTED_INFRA_HOST>` resolutions before declaring cutover complete:

1. **DNS Resolution Verification**:
   ```bash
   dig +short co2router.com @1.1.1.1
   dig +short www.co2router.com @1.1.1.1
   dig +short api.co2router.com @1.1.1.1
   ```
   Confirm `<REDACTED_INFRA_HOST>` is absent from all answers.

2. **Broker & Proxy HTTP Verification**:
   ```bash
   curl -fsSi https://api.co2router.com/api/v1/health
   curl -fsSi https://api.co2router.com/api/v1/water/provenance
   curl -fsSi https://co2router.com/api/health
   curl -fsSi https://co2router.com/api/ecobe/water/provenance
   curl -fsSi https://co2router.com/api/control-surface/overview
   ```
   - Confirm `x-ecobe-circuit-state: closed` and `x-co2router-circuit-state: closed`.
   - Confirm `/api/control-surface/overview` includes `x-co2router-cache-bucket` advancing every 60 seconds (no 1-year pinning).
   - Confirm `/api/v1/water/provenance` returns real `ecobe-engine` provenance (`x-ecobe-upstream: engine-internal`, zero `x-ecobe-degraded: water-provenance-fallback`).

3. **HaloGrid Release Audit (`co2router-site`)**:
   ```bash
   node scripts/halogrid-release-audit.mjs https://co2router.com
   ```
   Must exit `0` across all 6 gates (`dashboard-health`, `console-route`, `console-html`, `proxy-health`, `proxy-decisions`, `baseline`).

4. **GitHub Actions Live Smoke & Evidence Pack (`ecobe-mvp`)**:
   - Trigger `.github/workflows/live-smoke.yml` via `workflow_dispatch` and confirm green across `https://co2router.com` and `https://www.co2router.com`.
   - Run the live evidence generator in `ecobe-mvp`:
     ```bash
     npx tsx scripts/generate-evidence-pack.ts --live
     ```

---

## 6. Rollback Procedure

If post-cutover verification fails or upstream engine latency triggers sustained circuit opening (`x-ecobe-circuit-state: open`):

1. **Application / Env Rollback (Fastest, `< 2 minutes`)**:
   - Roll back the Vercel deployment (`vercel rollback`) or DigitalOcean App Platform deployment if a recent env/code push caused regression.
   - Note: R2 circuit-breaker + minute-bucket LKG caching in `ecobe-mvp` and `co2router-site` automatically short-circuits failing engine calls in `<5ms` (`503` degraded JSON, `200` water-provenance fallback with `x-ecobe-degraded: water-provenance-fallback`), preventing platform timeout cascades during incident triage.
2. **DNS Rollback (`<= 5 minutes` with `300s` TTL)**:
   - Only if the Vercel/DO custom domain binding or TLS handshake itself is broken, restore the prior registrar record at `300s` TTL. Do **not** restore `<REDACTED_INFRA_HOST>` (known offline host) unless the Hetzner instance has been intentionally restored and verified healthy first; prefer pointing `co2router.com` to the working Vercel deployment alias.
3. **Post-Soak Hardening**:
   - Once verified stable for 24 hours, raise registrar TTL from `300s` to `3600s` and commit sanitized configuration docs (never commit raw secrets).
