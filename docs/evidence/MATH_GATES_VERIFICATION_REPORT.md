# Quantum CO2 Router — Mathematical Verification Gates Report (MATH-01 .. MATH-04)

- **Receipt SHA-256**: `c9c881c3033748670096522e86f2a5fdda9e56b5131e784f0db63d815b8948c0`
- **Seed**: `20261228` (1000 property trials per gate)
- **Binding Actions Preserved**: `RUN · REROUTE · DELAY · THROTTLE · DENY` (no competing authority introduced)

| Gate | Adversarial & Property Tests | Matches Reference | Connected to Live Engine | p95 Latency (µs) | Throughput (ops/s) | Remains Unproven |
| :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| **MATH-01** | **PASS** (0 violations) | Yes | Pending live engine | 17.8 | 41,466 | Lean/SMT proof & live multi-region SLO diff |
| **MATH-02** | **PASS** (0 disagreements) | Yes | Pending live engine | 25.9 | 50,586 | Cross-runtime Rust/Postgres/JS serialization parity |
| **MATH-03** | **PASS** (0 silent auths) | Yes | Mirrors fail-closed broker | 24.8 | 46,748 | Formal TLA+/Lean proof under network partitions |
| **MATH-04** | **PASS** (0 failures) | Yes | Complements x402 ledger | 16.4 | 86,161 | General formal conservation theorem (tests are finite) |

Re-run anytime: `npx tsx scripts/verify-math-gates.ts`
