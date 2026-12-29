# CO2 Router GitLab CI Pipeline Adapter (`ecobe.gitlab-ci.adapter.v1`)

Thin execution adapter integrating GitLab CI/CD pipelines with the deterministic CO2 Router broker (`POST /api/v1/ci/route`).

## Contract Summary

- **Adapter ID**: `ecobe.gitlab-ci.adapter.v1`
- **Runtime**: `gitlab_ci`
- **Template File**: `adapters/gitlab-ci/co2router-gate.gitlab-ci.yml`
- **Hidden Job**: `.co2router_gate`
- **Runner Requirements**: POSIX `sh`, `curl`, and `jq`

## Inputs (`spec:inputs`)

| Input | Type | Default | Description |
|---|---|---|---|
| `broker_url` | `string` | `https://ecobe-mvp.vercel.app` | Base URL for the CO2 Router `ecobe-mvp` broker. |
| `allowed_regions` | `string` | `us-east-1,eu-west-1` | Comma-separated candidate regions. |
| `estimated_kwh` | `number` | `1.0` | Estimated job energy consumption in kWh. |
| `policy_profile` | `string` | `default` | Policy profile forwarded to the engine. |
| `fail_open` | `boolean` | `false` | Fail-closed by default; set `true` only to bypass outages/blocks. |
| `stage` | `string` | `.pre` | GitLab CI stage for the gate job. |

## Required CI/CD Variable

Configure `CO2ROUTER_API_KEY` as a **masked** (and protected, where appropriate) GitLab CI/CD variable. Never hardcode API keys inside `.gitlab-ci.yml`.

## Usage

Include the template with `inputs:` and extend `.co2router_gate`:

```yaml
include:
  - local: adapters/gitlab-ci/co2router-gate.gitlab-ci.yml
    inputs:
      broker_url: https://ecobe-mvp.vercel.app
      allowed_regions: ca-central-1,us-east-1,eu-west-1
      estimated_kwh: 2.5
      policy_profile: prod-strict
      fail_open: false
      stage: .pre

carbon_gate:
  extends: .co2router_gate
  image: alpine:3.20
  before_script:
    - apk add --no-cache curl jq

deploy_job:
  stage: deploy
  needs:
    - job: carbon_gate
      artifacts: true
  script:
    - echo "Decision=$CO2ROUTER_DECISION Region=$CO2ROUTER_SELECTED_REGION Proof=$CO2ROUTER_PROOF_HASH"
```

## Exported Dotenv Variables (`co2router.env`)

- `CO2ROUTER_DECISION`: Normalized engine decision (`run_now`, `reroute`, `delay`, `throttle`, `deny`, or `unavailable`).
- `CO2ROUTER_SELECTED_REGION`: Engine-selected region for downstream deployment jobs.
- `CO2ROUTER_PROOF_HASH`: Cryptographic decision proof hash for audit traceability.
