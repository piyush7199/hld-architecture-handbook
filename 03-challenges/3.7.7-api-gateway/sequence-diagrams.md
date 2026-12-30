# Request and recovery sequences — API Gateway

## Table of Contents

1. [Invalid configuration](#invalid-configuration)
2. [Unknown write outcome](#unknown-write-outcome)
3. [Half open recovery](#half-open-recovery)

[Full design](./README.md) · [Quick overview](./quick-overview.md)

---

## Invalid configuration

Reject a broken bundle as a unit. Report desired and active versions for every node.

```mermaid
sequenceDiagram
    autonumber
    Control->>Node: Publish candidate revision
    Node->>Node: Resolve policies and upstreams
    Node->>Control: Reject missing auth policy
    Client->>Node: Request protected route
    Node->>Client: Apply previous valid revision
```

---

## Unknown write outcome

A lost response does not prove failure. Retry writes only when a stable application-level contract supports it.

```mermaid
sequenceDiagram
    autonumber
    Client->>Gateway: Submit order with attempt ID
    Gateway->>Orders: Forward once
    Orders->>Store: Commit order
    Gateway->>Client: Deadline exceeded with correlation ID
    Client->>Gateway: Query status of original attempt
    Gateway->>Orders: Read original outcome
    Orders->>Gateway: Confirmed
    Gateway->>Client: Return existing order
```

---

## Half open recovery

Probe only a small volume. A single healthy request cannot establish full operating capacity.

```mermaid
sequenceDiagram
    autonumber
    Gateway->>Breaker: Request probe permit
    Breaker->>Gateway: One probe granted
    Gateway->>Upstream: Bounded safe read
    Upstream->>Gateway: Success
    Gateway->>Breaker: Record result and gradually reopen
```
