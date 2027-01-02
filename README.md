<div align="center">

# Quantum CO2 Router

### Deterministic pre-execution environmental & quantum workload authorization control plane

A VEKLOM Technology Product

[Website](https://veklom.com/) |
[Live Broker](https://ecobe-mvp.vercel.app/) |
[HaloGrid Console](https://co2router-site-kt26q789n-dksummers-projects.vercel.app/live) |
[Evidence Pack](./docs/evidence/FIRST_EVIDENCE_PACK.md) |
[Manifest](./veklom.yaml)

</div>

---

# 01. Corporate & Product Identity

| Field | Value |
| :--- | :--- |
| Legal Entity | Veklom Inc. |
| Jurisdiction | Canada (Ontario) |
| Corporate Statute | Canada Business Corporations Act (CBCA) |
| Product | Quantum CO2 Router (`ecobe-mvp`) |
| Product ID | `VKLM-CO2R-001` |
| Division | Governed Compute & Environmental Control Plane |
| Repository Type | Source & Distribution |
| Product Version | `1.0.0` |
| Documentation Version | `VGS-004 / 1.0.0-draft` |
| Development Status | `IMPLEMENTED` |
| Verification Status | `VERIFIED` (59/59 automated tests; `MATH-01`..`MATH-04` + `MATH-03` Windows userspace verified; independent third-party audit `PENDING`) |
| Ownership Status | `PENDING_VERIFICATION` |
| License | See `LICENSE` (pending final counsel review) |
| Maintainer | Veklom Engineering (`veklom-dev`) |
| Last Reviewed | `2026-12-28` |

Corporate identity verification:
- Legal name: Veklom Inc.
- Incorporation number: `NOT DISCLOSED` (verification `PENDING`)
- Verification date: `2026-12-28`

*Corporate identity does not establish ownership of every asset contained in this repository.*

---

# 02. Executive Overview

## What is Quantum CO2 Router?
Quantum CO2 Router (`ecobe-mvp`) is the Model Context Protocol (MCP) broker, adapter plane, and mathematical assurance layer sitting between public frontends/orchestrators (`co2router-site`, Kubernetes, GitLab CI, Google Apps Script V8) and the protected `ecobe-engine` core. Before compute executes, it enforces a fixed five-action binding contract (`run_now`, `reroute`, `delay`, `throttle`, `deny`) under strict precedence (`Policy → Water → SLA → Carbon → Cost`) with fail-closed circuit breakers, offline portable MCP bundles, and reproducible mathematical verification gates.

## Who is it for?
- Platform & DevOps teams enforcing pre-execution carbon, water, latency, and cost guardrails in CI/CD and Kubernetes.
- Enterprise AI & quantum infrastructure operators requiring fail-closed admission control and tamper-evident decision replay.
- Technical evaluators and auditors verifying reproducible evidence receipts.

## Who is it not for?
- Workloads requiring Windows kernel-level enforcement (not implemented; `MATH-03` is userspace Node.js runtime verification only).
- Buyers expecting demonstrated live QPU production savings (optical/quantum bounds are simulated/analytical, not live QPU production telemetry).

---

# 03. Problem, Solution & Differentiation

| Capability | VEKLOM Approach | Evidence |
| :--- | :--- | :--- |
| **Pre-Execution Binding Authority** | Enforces `run_now · reroute · delay · throttle · deny` before compute runs, with fail-closed circuit breakers and UTC minute-bucket caching | [FIRST_EVIDENCE_PACK.md](./docs/evidence/FIRST_EVIDENCE_PACK.md) |
| **Portable Offline MCP Broker** | Self-contained `dist/co2router-mcp.mjs` stdio bundle operating with `0` hosted calls and Ed25519 signed license verification | `npm run verify:portable-offline` |
| **Three-State Authorization (`MATH-03`)** | Constructive `(A₁, A₀)` authorization where missing or contradictory evidence resolves to `OUTCOME_UNKNOWN` / `DENIED` (`0` unauthorized Windows executions + 4/4 ledger falsifiers caught) | [MATH03_WINDOWS_BOUNDARY_PROOF.json](./docs/evidence/MATH03_WINDOWS_BOUNDARY_PROOF.json) |
| **Quantum & Counterfactual Adapter** | Thin `POST /api/v1/adapters/quantum/authorize` gate enforcing Wildfeuer loss bounds, $D_{\text{vio}}^0 \le 1$, Gate 3 $D_f$ tamper fail-closed `deny`, and bounded hybrid-DAG critical-path scheduling | [QUANTUM_MATH_PROOF_RECEIPT.json](./docs/evidence/QUANTUM_MATH_PROOF_RECEIPT.json) |

The quantum adapter validates probe counts and telemetry before evaluation, keeps freshness and optical guardrail thresholds server-owned, and accepts hybrid schedules with at most 1,000 nodes and 20,000 edges. CPM processing is linear in graph size; malformed, cyclic, oversized, stale, or future-dated inputs fail closed before an upstream authorization request. This broker does not claim that ML-KEM/ML-DSA verification or hardware key destruction is implemented.

*No competitive superiority is implied without documented comparative testing.*

---

# 04. Capabilities & Maturity

| ID | Capability | Status | Evidence |
| :--- | :--- | :--- | :--- |
| `VKLM-CAP-001` | Portable Offline MCP Broker, Platinum Rollups, K8s/GitLab/Quantum Adapters & x402 Settlement | `VERIFIED` | [FIRST_EVIDENCE_PACK.md](./docs/evidence/FIRST_EVIDENCE_PACK.md) |
| `VKLM-CAP-002` | `MATH-03` Windows Userspace Execution Boundary & Adversarial Ledger Falsifiers (`MATH03_WINDOWS_USERSPACE_RUNTIME_VERIFIED`) | `VERIFIED` | [MATH03_WINDOWS_BOUNDARY_PROOF.json](./docs/evidence/MATH03_WINDOWS_BOUNDARY_PROOF.json) |
| `VKLM-CAP-003` | `MATH-01`..`MATH-04` TypeScript implementations inspired by published mathematical research (1,000 property trials/gate; formal verification pending) | `EXPERIMENTAL` | [MATH_GATES_VERIFICATION_REPORT.md](./docs/evidence/MATH_GATES_VERIFICATION_REPORT.md) |

*A `VERIFIED` designation reflects documented reproducible evidence within a specified test scope and does not imply independent certification or production readiness.*

---

# 05. System Architecture & Trust Boundaries

- **3-Tier Boundary**: `co2router-site` (Frontend & HaloGrid `/live`, `/classic`) → `ecobe-mvp` (MCP Broker, this repo) → `ecobe-engine` (Protected Core Engine).
- **Public Surfaces**: `/`, `/api/v1/health`, `/api/v1/water/provenance`, `/api/v1/adapters/{kubernetes/admission,quantum/authorize}`, `/mcp`, `/x402/v1/*`.
- **Blocked Internal Surfaces**: `internal/*`, `events/*`, `organizations/*`, `doctrine/*` are blocked from public proxy forwarding; private upstream base URLs are never leaked in response headers.
- **Zero Secrets in Public Artifacts**: All internal keys (`ECOBE_INTERNAL_API_KEY`, `DECISION_API_SIGNATURE_SECRET`) are injected strictly via environment variables.

---

# 06. Product Boundaries & Known Limitations

| ID | Limitation | Impact | Mitigation |
| :--- | :--- | :--- | :--- |
| `VKLM-LIM-001` | `MATH-03` Windows proof is userspace Node.js runtime verification only (not kernel enforcement or CapabilityOS daemon integration) | Does not prevent out-of-band OS processes from bypassing the gate | Integrate `MATH-03` into CapabilityOS daemon authorization path |
| `VKLM-LIM-002` | Live hosted `ecobe-engine` (Postgres + Redis) is not yet connected to `ecobe-mvp` on Vercel | Live multi-region production SLOs are not yet measured | Host `ecobe-engine` and set `ECOBE_ENGINE_URL` on Vercel |

---

# 07. System Requirements

| Requirement | Specification |
| :--- | :--- |
| Operating System | Linux, macOS, or Windows 11 x64 |
| Runtime | Node.js `>= 22.0.0` |
| Storage | PostgreSQL 16 (Prisma) for broker state; local filesystem for offline MCP bundle |

---

# 08. Installation & Verification

```bash
npm install
npm run prisma:generate
npm run type-check
npm test
npm run verify:portable-offline
```

---

# 09. Reproducibility & Evidence

```bash
# Re-run MATH-01..MATH-04 property & adversarial benchmark (1,000 trials/gate)
npx tsx scripts/verify-math-gates.ts

# Re-run MATH-03 Windows userspace execution boundary + 4 ledger falsifiers
npx tsx scripts/verify-math03-windows-boundary.ts

# Re-run Quantum CO2 Router math & falsification proof
npx tsx scripts/verify-quantum-math-proof.ts

# Re-run VGS-004 repository compliance gate
npx tsx scripts/validate-vgs004.ts
```

Independent third-party verification status: **`PENDING`**.

---

# 10. Security, Privacy & Regulatory Considerations

- **Dependency Hygiene**: `0` critical vulnerabilities (`Next.js 16.5.1`, `@modelcontextprotocol/sdk 1.32.2`).
- **Privacy & Regulatory**: PIPEDA and Quebec Law 25 are design considerations and do not constitute proof of regulatory compliance.

---

# 11. Machine & AI Discovery

- **Manifest**: [veklom.yaml](./veklom.yaml)
- **Compliance Gate**: [scripts/validate-vgs004.ts](./scripts/validate-vgs004.ts)
- **Discovery Boundary**: Public metadata does not grant execution authority, private source access, or permission to bypass authentication.

---

# 12. Federal Incorporation Disclaimer & Legal Notices

Veklom Inc. is identified as a Canadian corporation incorporated under the Canada Business Corporations Act. Federal incorporation does not constitute Government of Canada endorsement, regulatory certification, patent protection, trademark registration, automatic transfer of intellectual property, or a guarantee of commercial or technical performance.

Copyright © 2026 Veklom Inc. (ownership pending final verification). All rights reserved except as expressly permitted by applicable licenses.

---

<div align="center">

**VEKLOM**
*Where Cloud Meets Its Private Side.*
Canadian Technology · Governed Execution · Sovereign Infrastructure
[https://veklom.com](https://veklom.com) · Standard `VGS-004 / 1.0.0-draft` · Last Reviewed `2026-12-28`

</div>
