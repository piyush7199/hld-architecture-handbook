# Architecture — API Gateway

## Table of Contents

1. [Request path](#request-path)
2. [Control plane](#control-plane)
3. [Endpoint selection](#endpoint-selection)

[Full design](./README.md) · [Quick overview](./quick-overview.md)

---

## Request path

Resolve a route before consulting its policy. Authenticate and authorize before looking up any protected response.

```mermaid
flowchart TD
    N0["Client"] --> N1["TLS listener"] --> N2["Route selection"] --> N3["Identity and access"] --> N4["Quota"] --> N5["Upstream pool"] --> N6["Backend"]
```

---

## Control plane

Compile route and policy references together. Serve the last valid bundle until the replacement has passed validation.

```mermaid
flowchart LR
    N0["Reviewed routes"] --> N1["Validator"] --> N2["Immutable snapshot"] --> N3["Canary"] --> N4["Gateway fleet"]
    N3 --> N5["Rollback"]
```

---

## Endpoint selection

Readiness, outstanding work and failure history influence selection. Connection reuse can hide load imbalance.

```mermaid
flowchart LR
    N0["Service discovery"] --> N1["Eligible endpoints"] --> N2["Balancer"] --> N3["Connection pool"] --> N4["Backend"]
    N5["Health probes"] --> N1
    N6["Breaker state"] --> N2
```
