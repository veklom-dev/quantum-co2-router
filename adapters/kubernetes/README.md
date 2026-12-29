# CO2 Router Kubernetes ValidatingAdmissionWebhook (`ecobe.kubernetes.adapter.v1`)

Thin execution adapter integrating Kubernetes workload admission (`Pod`, `Deployment`, `Job`, `CronJob`) with the deterministic CO2 Router broker (`POST /api/v1/adapters/kubernetes/admission` -> engine `POST /api/v1/ci/route`).

## Contract Summary

- **Adapter ID**: `ecobe.kubernetes.adapter.v1`
- **Runtime**: `kubernetes`
- **Control Point**: `ValidatingAdmissionWebhook`
- **Webhook Endpoint**: `POST /api/v1/adapters/kubernetes/admission`
- **Upstream Timeout**: Bounded `<= 5000ms` (`4000ms` default, configurable via `CO2ROUTER_K8S_TIMEOUT_MS`), well within the Kubernetes `timeoutSeconds: 10` limit.
- **Failure Policy**: **Fail-closed by default** (`failurePolicy: Fail`, HTTP `503` with `AdmissionReview.response.allowed = false` and `status.code = 503`). Workloads only fail open if explicitly annotated with `co2router.com/fail-open: "true"`.

## Supported Workload Annotations

Annotations are extracted from:
- `metadata.annotations` (`Pod`, or top-level `Deployment` / `Job` / `CronJob`)
- `spec.template.metadata.annotations` (`Deployment` / `Job` PodSpec template)
- `spec.jobTemplate.spec.template.metadata.annotations` (`CronJob` PodSpec template)

| Annotation | Default | Description |
|---|---|---|
| `co2router.com/allowed-regions` | `us-east-1,eu-west-1` | Comma-separated candidate cloud/grid regions. |
| `co2router.com/estimated-kwh` | `1.0` | Positive numeric estimated workload energy in kWh. |
| `co2router.com/policy-profile` | *(optional)* | Policy profile identifier forwarded to the engine. |
| `co2router.com/max-carbon-g-per-kwh` | *(optional)* | Optional carbon intensity ceiling (`gCO2eq/kWh`). |
| `co2router.com/fail-open` | `"false"` | Set `"true"` to allow admission with a degraded warning when the engine is unreachable. |

## Decision Mapping

| Engine Decision | `allowed` | HTTP / Status | Notes |
|---|---|---|---|
| `run_now` | `true` | `200` | Records `decisionFrameId`, `selectedRegion`, `proofHash`, `decision` in `auditAnnotations`. |
| `reroute` | `true` | `200` | Includes Kubernetes `warnings` noting preferred region shift + `auditAnnotations`. |
| `delay` / `throttle` | `false` | `200` (`status.code: 429`) | Rejects creation with `TooManyRequests`. |
| `deny` | `false` | `200` (`status.code: 403`) | Rejects creation with `Forbidden`. |
| Engine unreachable / timeout / init error | `false` (or `true` if `fail-open: "true"`) | `503` (or `200` if fail-open) | Sets `co2router.com/degraded: "true"` in `auditAnnotations`. |

## Authentication

The webhook endpoint enforces fail-closed authentication:
1. **Bearer Webhook Token (`CO2ROUTER_K8S_WEBHOOK_TOKEN`)**: Constant-time (`timingSafeEqual`) comparison against `Authorization: Bearer <token>`.
2. **Broker API Key Fallback (`authenticateApiKey`)**: `X-API-Key: ecobe_...` or `Authorization: Bearer ecobe_...`.
3. **Production Safeguard**: If `NODE_ENV=production` and neither `CO2ROUTER_K8S_WEBHOOK_TOKEN` nor API-key auth is configured, requests fail closed with HTTP `503`. `CO2ROUTER_K8S_WEBHOOK_ALLOW_UNAUTH=true` is strictly a non-production development bypass and has no effect in production.

## Installation

1. Configure `CO2ROUTER_K8S_WEBHOOK_TOKEN` on the `ecobe-mvp` broker deployment.
2. Configure your `kube-apiserver` `AdmissionConfiguration` kubeconfig with the matching bearer token.
3. Update `clientConfig.url` (and `caBundle` if using a private CA) in `adapters/kubernetes/validating-webhook.yaml`.
4. Apply the manifest:

```bash
kubectl apply -f adapters/kubernetes/validating-webhook.yaml
```
