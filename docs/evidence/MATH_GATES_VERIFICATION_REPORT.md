# Quantum CO2 Router — Mathematical Verification Gates Report (MATH-01 .. MATH-04)

- **Receipt SHA-256**: `838a58a1da41970764bcf57b90de688119b6c8b38fe4fb46c68f32ce034409fb`
- **Seed**: `20261228` (1000 property trials per gate)
- **Binding Actions Preserved**: `RUN · REROUTE · DELAY · THROTTLE · DENY` (no competing authority introduced)

| Gate | Adversarial & Property Tests | Matches Reference | Connected to Live Engine | p95 Latency (µs) | Throughput (ops/s) | Remains Unproven |
| :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| **MATH-01** | **PASS** (0 violations) | Yes | Pending live engine | 24.8 | 48,037 | Lean/SMT proof & live multi-region SLO diff |
| **MATH-02** | **PASS** (0 disagreements) | Yes | Pending live engine | 24.2 | 72,435 | Cross-runtime Rust/Postgres/JS serialization parity |
| **MATH-03** | **PASS** (0 silent auths) | Yes | Mirrors fail-closed broker | 13.7 | 133,189 | Formal TLA+/Lean proof under network partitions |
| **MATH-04** | **PASS** (0 failures) | Yes | Complements x402 ledger | 9.8 | 179,772 | General formal conservation theorem (tests are finite) |

Re-run anytime: `npx tsx scripts/verify-math-gates.ts`
